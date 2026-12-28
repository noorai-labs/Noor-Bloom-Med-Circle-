package pipeline

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/safety"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/tools"
)

type speakItem struct {
	text     string
	approved bool
	seq      int
}

type directive struct {
	text string
	seq  int
}

func (c *Call) modelReply(ctx context.Context, turn int, hist []llm.Message, options []map[string]any, dir *directive) {
	hold := &ttsHold{m: map[string]*holdEntry{}}
	c.ttsHolds.Store(turn, hold)
	var prefetch sync.WaitGroup
	if cands := c.d.Router.Candidates(c.p.Routes, c.lang(), router.TTS, nil); len(cands) > 0 && !c.paidStopped {
		prefetch.Go(func() {
			start := time.Now()
			_, _ = hold.get(ctx, c, turn, router.Attempt{Entry: cands[0]})
			c.d.Metrics.Observe("tts_prefetch", time.Since(start))
		})
	}
	speak := make(chan speakItem, 16)
	spoken := make(chan struct{})
	ready := make(chan *speech) // no buffer: one sentence plays and one is made ready
	go func() {
		defer close(ready)
		for it := range speak {
			if ctx.Err() != nil {
				c.trace("sentence skipped", "turn", turn, "why", "reply canceled", "chars", len([]rune(it.text)))
				continue
			}
			seq := it.seq
			if seq == 0 {
				seq = c.nextSeq()
			}
			kind := sayModel
			if l := scriptLang(it.text); !c.explicitLanguage.Load() && !it.approved && l != "" && l != c.lang() && c.p.Routes.Routes[l] != nil &&
				(l != "en-IN" || len(strings.Fields(it.text)) >= 4) {
				c.language.Store(&l)
				c.emit(ctx, replyMsg{turn: turn, kind: "language", route: l})
			}
			if it.approved {
				kind = sayFixed
			}
			ready <- c.prepare(ctx, turn, seq, it.text, kind)
		}
	}()
	go func() {
		defer close(spoken)
		var instead safety.Phrase
		for s := range ready {
			if c.play(ctx, s) || s.fixed {
				instead = ""
			} else if s.verdict == safety.Block {
				_, instead = safety.CheckOutput(s.text, nil)
			}
		}
		if instead == "" || ctx.Err() != nil {
			return
		}
		if instead == safety.Emergency {
			c.emit(ctx, replyMsg{turn: turn, kind: "sos"})
		}
		// A new seq, so hearing this never counts as hearing a booking readback.
		c.say(ctx, turn, c.nextSeq(), safety.Say(c.lang(), instead), sayFixed)
	}()
	defer func() {
		close(speak)
		<-spoken
		c.ttsHolds.Delete(turn)
		prefetch.Wait()
		hold.settleAll(c)
	}()

	msgs := hist
	pendingSeq, noTools := 0, false
	if dir != nil {
		pendingSeq, noTools = dir.seq, true
	}
	item := func(text string) speakItem {
		it := speakItem{text: text}
		if pendingSeq > 0 {
			it.seq, pendingSeq = pendingSeq, 0
		}
		return it
	}
	for round := 0; round < maxToolRounds; round++ {
		var calls []*llm.ToolCall
		firstSentenceMS := int64(-1)
		_, _, err := router.Run(ctx, c.d.Router, c.p.Routes, c.lang(), router.LLM, func(ctx context.Context, a router.Attempt) (llm.Usage, error) {
			calls = nil
			var split sentences
			prov := c.d.Providers.LLM[a.Entry.Provider]
			system, specs := SystemPrompt(c.p.Role, c.lang(), time.Now()), tools.Specs
			if c.explicitLanguage.Load() {
				system += "\nThe caller explicitly selected " + languageNames[c.lang()] + ". Keep replying in that language even if the transcript is in English, unless explicitly asked to change languages."
			}
			if dir == nil && len(options) > 0 {
				latest, _ := json.Marshal(slotView(options))
				system += "\n\nLatest find_slots result in this call (data): " + string(latest)
			}
			if hasEarlier(msgs) {
				system += earlierRules
			}
			if dir != nil {
				system += "\n\nWhat is happening now (from the app, not the caller): " + dir.text + "\nTell the caller in a few short sentences."
			}
			if noTools {
				specs = nil
			}
			req := llm.Request{Model: a.Entry.Model, System: system, Messages: msgs, Tools: specs, MaxOutputTokens: maxOutputTokens}
			inID := c.attemptID(turn, fmt.Sprintf("llm%d_in", round), a)
			outID := c.attemptID(turn, fmt.Sprintf("llm%d_out", round), a)
			reserveStart := time.Now()
			err := c.reserveLLM(ctx, turn, a, inID, outID, llm.EstimateTokens(req))
			reserveTime := time.Since(reserveStart)
			c.d.Metrics.Observe("llm_reserve", reserveTime)
			if err != nil {
				return llm.Usage{}, err
			}
			actx, cancel := context.WithCancel(ctx)
			defer cancel()
			timeout := time.Duration(c.p.Routes.Policy[router.LLM].TimeoutMs) * time.Millisecond
			var got atomic.Bool
			timer := time.AfterFunc(timeout, func() {
				if !got.Load() {
					cancel()
				}
			})
			started := time.Now()
			dispatch := func(text string) error {
				select {
				case speak <- item(text):
					if firstSentenceMS < 0 {
						firstSentenceMS = time.Since(started).Milliseconds()
					}
					return nil
				case <-ctx.Done():
					return ctx.Err()
				}
			}
			usage, err := prov.Stream(actx, req, func(ev llm.Event) error {
				if got.CompareAndSwap(false, true) {
					timer.Stop()
					c.d.Metrics.Observe("llm_first_token", time.Since(started), "provider", a.Entry.Provider)
					c.trace("llm first token", "turn", turn, "round", round, "ms", time.Since(started).Milliseconds(), "model", a.Entry.Model)
				}
				if ev.ToolCall != nil {
					calls = append(calls, ev.ToolCall)
					return nil
				}
				if !strings.ContainsAny(ev.Text, ".!?।,\n") {
					split.buf.WriteString(ev.Text)
					return nil
				}
				for _, s := range split.push(ev.Text) {
					if err := dispatch(s); err != nil {
						return err
					}
				}
				return nil
			})
			timer.Stop()
			if err == nil {
				if rest := split.flush(); rest != "" {
					_ = dispatch(rest)
				}
			}
			if err != nil && !got.Load() && actx.Err() != nil && ctx.Err() == nil {
				err = &providers.Error{Provider: a.Entry.Provider, Kind: providers.Timeout, Err: errors.New("no first token in time")}
			}
			outcome := "ok"
			if err != nil {
				outcome = "failed"
				if ctx.Err() != nil {
					outcome = "interrupted"
				}
				if firstSentenceMS >= 0 {
					var pe *providers.Error
					if errors.As(err, &pe) {
						pe.Partial = true
					} else {
						err = &providers.Error{Provider: a.Entry.Provider, Kind: providers.Server, Partial: true, Err: err}
					}
				}
			}
			names := make([]string, 0, len(calls))
			for _, tc := range calls {
				names = append(names, tc.Name)
			}
			c.trace("llm done", "turn", turn, "round", round, "ms", time.Since(started).Milliseconds(), "outcome", outcome,
				"reserve_ms", reserveTime.Milliseconds(), "first_sentence_ms", firstSentenceMS,
				"tokens_in", usage.InputTokens, "tokens_out", usage.OutputTokens, "tools", strings.Join(names, ","))
			go c.settle(inID, usage.InputTokens, outcome)
			go c.settle(outID, usage.OutputTokens, outcome)
			return usage, err
		})
		if err != nil {
			if c.budgetStopAsync(ctx, turn, err) || ctx.Err() != nil {
				return
			}
			c.d.Metrics.Inc("provider_errors_total", "stage", "llm")
			if !providers.IsPartial(err) {
				speak <- speakItem{text: safety.Say(c.lang(), safety.Unavailable), approved: true}
				c.emit(ctx, replyMsg{turn: turn, kind: "fail", err: err})
			}
			return
		}
		if len(calls) == 0 || ctx.Err() != nil {
			return
		}
		followUp := firstSentenceMS < 0
		for _, tc := range calls {
			if !actionOnly[tc.Name] {
				followUp = true
			}
		}
		var stop bool
		var offerSeq int
		msgs, options, offerSeq, stop = c.runTools(ctx, turn, msgs, options, calls)
		if stop || ctx.Err() != nil {
			return
		}
		if !followUp && offerSeq == 0 {
			c.trace("llm follow-up skipped", "turn", turn, "round", round, "why", "already spoke; action tools only")
			return
		}
		if offerSeq > 0 {
			pendingSeq, noTools = offerSeq, true
		}
	}
}

var actionOnly = map[string]bool{"end_call": true, "switch_language": true, "navigate": true, "open_sos": true}

func (c *Call) reserveLLM(ctx context.Context, turn int, a router.Attempt, inID, outID string, inTokens int64) error {
	outErr := make(chan error, 1)
	go func() { outErr <- c.reserve(ctx, outID, turn, "llm_output", a, maxOutputTokens) }()
	inErr := c.reserve(ctx, inID, turn, "llm_input", a, inTokens)
	oErr := <-outErr
	if inErr == nil && oErr == nil {
		return nil
	}
	if inErr == nil {
		c.settle(inID, 0, "failed")
		return oErr
	}
	if oErr == nil {
		c.settle(outID, 0, "failed")
	}
	return inErr
}

func slotView(options []map[string]any) []map[string]any {
	view := make([]map[string]any, 0, len(options))
	for i, o := range options {
		view = append(view, map[string]any{"option": i + 1, "name": o["name"], "kind": o["kind"], "specialty": o["specialty"], "date": o["date"], "day": dayName(o["date"]), "times": openTimes(o), "services": o["services"]})
	}
	return view
}

func openTimes(o map[string]any) []any {
	if times, _ := o["times"].([]any); len(times) > 0 {
		return times
	}
	return []any{o["time"]} // a call resumed from a checkpoint saved before times existed
}

func dayName(date any) string {
	s, _ := date.(string)
	d, err := time.Parse(time.DateOnly, s)
	if err != nil {
		return s
	}
	return d.Format("Monday, 2 January")
}

func (c *Call) runTools(ctx context.Context, turn int, msgs []llm.Message, options []map[string]any, calls []*llm.ToolCall) ([]llm.Message, []map[string]any, int, bool) {
	offerSeq := 0
	for _, call := range calls {
		started := time.Now()
		result := map[string]any{}
		switch call.Name {
		case "find_slots":
			body := map[string]any{}
			if k, _ := call.Args["provider_kind"].(string); k == "Doctor" || k == "Nurse" {
				body["providerKind"] = k
			}
			if d, _ := call.Args["date"].(string); len(d) == 10 {
				if d > time.Now().In(ist).Format(time.DateOnly) {
					body["date"] = d
				} else {
					result["note"] = "Same-day visits cannot be booked. These are the soonest times."
				}
			}
			var res struct {
				Options []map[string]any `json:"options"`
			}
			if err := c.tool(ctx, "slots", body, &res); err != nil {
				if control.IsStop(err) {
					c.emit(ctx, replyMsg{turn: turn, kind: "budget", err: err})
					return msgs, options, 0, true
				}
				result["error"] = "unavailable"
				break
			}
			options = res.Options
			c.emit(ctx, replyMsg{turn: turn, kind: "options", options: options})
			result["options"] = slotView(options)
		case "propose_offer":
			idx := intOf(call.Args["option"])
			service, _ := call.Args["service"].(string)
			if idx < 1 || idx > len(options) {
				result["error"] = "no such option; call find_slots first"
				break
			}
			at, _ := call.Args["time"].(string)
			var err error
			if offerSeq, err = c.propose(ctx, turn, options[idx-1], at, service, result); err != nil {
				c.emit(ctx, replyMsg{turn: turn, kind: "budget", err: err})
				return msgs, options, 0, true
			}
		case "navigate":
			dest, _ := call.Args["destination"].(string)
			if !tools.Destinations[dest] {
				result["error"] = "unsupported destination"
				break
			}
			c.emit(ctx, replyMsg{turn: turn, kind: "navigate", route: dest})
			result["status"] = "opened"
		case "switch_language":
			lang, _ := call.Args["language"].(string)
			if c.p.Routes.Routes[lang] == nil {
				result["error"] = "language not available"
				break
			}
			if lang != c.lang() {
				c.explicitLanguage.Store(true)
				c.language.Store(&lang)
				c.emit(ctx, replyMsg{turn: turn, kind: "language", route: lang})
			}
			result["status"] = "switched to " + lang
		case "end_call":
			c.emit(ctx, replyMsg{turn: turn, kind: "end_call"})
			result["status"] = "the call ends after your goodbye. Say one short goodbye now."
		case "open_sos":
			c.emit(ctx, replyMsg{turn: turn, kind: "sos"})
			result["status"] = "emergency screen opened"
		default:
			c.d.Metrics.Inc("tool_rejected_total")
			result["error"] = "unsupported tool"
		}
		c.trace("tool call", "turn", turn, "name", call.Name, "ms", time.Since(started).Milliseconds(), "ok", result["error"] == nil)
		c.transcript("tool call", "turn", turn, "name", call.Name, "args", call.Args, "result", result)
		toolMsgs := []llm.Message{
			{Role: llm.Assistant, ToolCall: call},
			{Role: llm.Tool, ToolResult: &llm.ToolResult{CallID: call.ID, Name: call.Name, Content: result}},
		}
		msgs = append(append([]llm.Message(nil), msgs...), toolMsgs...)
		c.emit(ctx, replyMsg{turn: turn, kind: "tool", msgs: toolMsgs})
	}
	return msgs, options, offerSeq, false
}

// propose puts one open time on screen and fills result for the model. It fails only when the call must stop.
func (c *Call) propose(ctx context.Context, turn int, o map[string]any, at, service string, result map[string]any) (int, error) {
	if times := openTimes(o); !slices.Contains(times, any(at)) {
		result["error"], result["times"] = "that option is not open at that time; pick one of its times", times
		return 0, nil
	}
	var res struct {
		Offer       map[string]any `json:"offer"`
		PayloadHash string         `json:"payloadHash"`
		OperationID string         `json:"operationId"`
	}
	if err := c.tool(ctx, "offer", map[string]any{"providerId": o["providerId"], "date": o["date"], "time": at, "service": service}, &res); err != nil {
		if control.IsStop(err) {
			return 0, err
		}
		var ce *control.Error
		status := "unavailable"
		if errors.As(err, &ce) {
			if s, _ := ce.Body["status"].(string); s != "" {
				status = s
			}
		}
		result["status"] = status
		return 0, nil
	}
	id, _ := res.Offer["id"].(string)
	expires, _ := res.Offer["expiresMs"].(float64)
	if tools.OperationID(c.p.SessionID, id) != res.OperationID {
		result["error"] = "offer rejected"
		return 0, nil
	}
	seq := c.nextSeq()
	c.emit(ctx, replyMsg{turn: turn, kind: "offer", seq: seq, offer: &tools.Offer{
		ID: id, PayloadHash: res.PayloadHash, OperationID: res.OperationID, ExpiresMs: int64(expires), Display: res.Offer,
	}})
	result["status"] = fmt.Sprintf(`shown on screen, NOT sent yet. Say only this, in one sentence in the caller's language, keeping the name, day and time exact: "%s, %s at %s. Shall I send the request?"`, o["name"], dayName(o["date"]), strings.TrimPrefix(at, "0"))
	return seq, nil
}

// pick handles a time tapped on screen the way propose_offer handles a spoken one.
func (c *Call) pick(option int, at, service any) {
	if option < 1 || option > len(c.options) || c.paidStopped {
		return
	}
	o := c.options[option-1]
	when, _ := at.(string)
	kind, _ := service.(string)
	if !slices.Contains(openTimes(o), any(when)) {
		return
	}
	c.lastSpeech = time.Now()
	c.cancelReply()
	c.out.flush()
	c.seal()
	c.booking.Clear()
	c.history = append(c.history, llm.Message{Role: llm.User, Text: fmt.Sprintf("%s, %s, %s, %s.", o["name"], dayName(o["date"]), strings.TrimPrefix(when, "0"), kind)})
	hist, options := append([]llm.Message(nil), c.history...), c.options
	c.startReply(func(ctx context.Context, turn int) {
		result := map[string]any{}
		seq, err := c.propose(ctx, turn, o, when, kind, result)
		if err != nil {
			c.emit(ctx, replyMsg{turn: turn, kind: "budget", err: err})
			return
		}
		if seq == 0 {
			c.emit(ctx, replyMsg{turn: turn, kind: "offer_failed"})
		}
		what, _ := json.Marshal(result)
		c.modelReply(ctx, turn, hist, options, &directive{seq: seq, text: "The caller tapped a time on screen. Result: " + string(what)})
	})
}

func (c *Call) tool(ctx context.Context, name string, body map[string]any, out any) error {
	tctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	return c.d.Control.Tool(tctx, c.p.Grant, name, c.p.SessionID, c.p.Generation, body, out)
}

func (c *Call) startBooking() {
	offer := *c.booking.Offer
	c.startReply(func(ctx context.Context, turn int) {
		var res struct {
			Status  string `json:"status"`
			VisitID string `json:"visitId"`
		}
		status := "unknown"
		for attempt := 0; attempt < 2 && status == "unknown"; attempt++ {
			bctx, cancel := context.WithTimeout(c.ctx, 8*time.Second)
			err := c.d.Control.Tool(bctx, c.p.Grant, "book", c.p.SessionID, c.p.Generation, map[string]any{
				"offerId": offer.ID, "payloadHash": offer.PayloadHash,
				"confirmation": map[string]any{"presented": true, "explicit": true},
			}, &res)
			cancel()
			var ce *control.Error
			switch {
			case err == nil:
				status = res.Status
			case control.IsStop(err):
				c.emit(ctx, replyMsg{turn: turn, kind: "budget", err: err})
				return
			case errors.As(err, &ce) && ce.Status < 500:
				status = "unavailable"
				if s, _ := ce.Body["status"].(string); s == "forbidden" {
					status = s
				}
			default:
				var st struct {
					Status string `json:"status"`
				}
				sctx, cancel := context.WithTimeout(c.ctx, 4*time.Second)
				if c.d.Control.Tool(sctx, c.p.Grant, "booking-status", c.p.SessionID, c.p.Generation, map[string]any{"operationId": offer.OperationID}, &st) == nil && st.Status != "none" {
					status = st.Status
				}
				cancel()
			}
		}
		c.emit(ctx, replyMsg{turn: turn, kind: "booking", status: status, opID: offer.OperationID})
		c.say(ctx, turn, c.nextSeq(), safety.Say(c.lang(), bookingOutcome(status)), sayFixed)
	})
}

// bookingOutcome is a fixed sentence: the model once told a caller that a refused request had been sent.
func bookingOutcome(status string) safety.Phrase {
	switch status {
	case "Requested":
		return safety.BookRequested
	case "Confirmed":
		return safety.BookConfirmed
	case "unavailable", "stale_offer":
		return safety.BookTaken
	case "unknown", "pending":
		return safety.BookChecking
	}
	return safety.BookFailed
}
