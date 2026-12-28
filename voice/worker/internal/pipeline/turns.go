package pipeline

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf16"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
)

const (
	saveQueue       = 32
	saveBatch       = 20
	saveTries       = 8
	saveTimeout     = 3 * time.Second
	saveFlush       = 1500 * time.Millisecond
	maxSavedChars   = 4000
	maxEarlierTurns = 20
	maxEarlierChars = 8000
)

const earlierNote = "[Note from the app, not the caller: everything above is from earlier and the live call continues from here. Any booking offer, option or question above has expired.]"

const earlierRules = `

EARLIER CONVERSATION
- Messages above the app's note are from an earlier chat or an earlier part of the conversation. Use them only as background.
- Every booking offer, option and question in them has expired. A "yes" from the caller now never confirms one: use find_slots and propose_offer again.
- Do not choose your reply language from them.`

func earlierHistory(turns []control.Turn) []llm.Message {
	var out []llm.Message
	chars := 0
	for _, t := range slices.Backward(turns) {
		role, text := llm.Role(t.Role), strings.TrimSpace(t.Text)
		if text == "" || (role != llm.User && role != llm.Assistant) {
			continue
		}
		chars += len([]rune(text))
		if len(out) == maxEarlierTurns || chars > maxEarlierChars {
			break
		}
		out = append(out, llm.Message{Role: role, Text: text})
	}
	if len(out) == 0 {
		return nil
	}
	slices.Reverse(out)
	return append(out, llm.Message{Role: llm.User, Text: earlierNote})
}

func hasEarlier(msgs []llm.Message) bool {
	return slices.ContainsFunc(msgs, func(m llm.Message) bool { return m.Text == earlierNote })
}

type turnSaver struct {
	q      chan control.Turn
	off    atomic.Bool
	n      int
	cancel context.CancelFunc
	done   chan struct{}
}

func (c *Call) startSaver() *turnSaver {
	ctx, cancel := context.WithCancel(context.Background())
	s := &turnSaver{q: make(chan control.Turn, saveQueue), cancel: cancel, done: make(chan struct{})}
	go func() {
		defer close(s.done)
		for t := range s.q {
			batch := []control.Turn{t}
			for len(batch) < saveBatch && len(s.q) > 0 {
				batch = append(batch, <-s.q)
			}
			c.sendTurns(ctx, s, batch)
		}
	}()
	return s
}

func (c *Call) sendTurns(ctx context.Context, s *turnSaver, batch []control.Turn) {
	for i := 0; !s.off.Load(); i++ {
		tctx, cancel := context.WithTimeout(ctx, saveTimeout)
		off, err := c.d.Control.SaveTurns(tctx, c.p.SessionID, c.p.Generation, batch)
		cancel()
		if off || control.IsStop(err) {
			s.off.Store(true)
			return
		}
		if err == nil {
			return
		}
		if !transient(err) || i == saveTries-1 || sleep(ctx, router.Backoff(i)) != nil {
			c.d.Metrics.Add("turn_save_failed_total", float64(len(batch)))
			return
		}
	}
}

func (c *Call) saveTurn(role llm.Role, text string, interrupted bool) {
	s := c.saver
	if s == nil || s.off.Load() {
		return
	}
	if u := utf16.Encode([]rune(text)); len(u) > maxSavedChars {
		text = string(utf16.Decode(u[:maxSavedChars]))
	}
	s.n++
	t := control.Turn{Key: fmt.Sprintf("g%d-%d", c.p.Generation, s.n), Role: string(role), Text: text, Interrupted: interrupted}
	select {
	case s.q <- t:
	default:
		c.d.Metrics.Inc("turn_save_dropped_total")
	}
}

func (c *Call) flushTurns(send bool) {
	s := c.saver
	if s == nil {
		return
	}
	defer s.cancel()
	if !send {
		s.off.Store(true)
		close(s.q)
		return
	}
	if !c.sealed {
		c.sealReply()
	}
	close(s.q)
	select {
	case <-s.done:
	case <-time.After(saveFlush):
	}
}
