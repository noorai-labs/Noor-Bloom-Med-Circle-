package pipeline

import (
	"context"
	"errors"
	"fmt"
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
	seq      int // preassigned for approved prompts the booking FSM tracks
}

// modelReply runs up to maxToolRounds model calls. Sentences go to synthesis as
// soon as they are complete, on a separate goroutine so token reading never waits.
func (c *Call) modelReply(ctx context.Context, turn int, hist []llm.Message, options []map[string]any) {
	hold := &ttsHold{m: map[string]*holdEntry{}}
	c.ttsHolds.Store(turn, hold)
	// Reserve speech for the first sentence while the model is still thinking.
	if cands := c.d.Router.Candidates(c.p.Routes, c.lang(), router.TTS, nil); len(cands) > 0 && !c.paidStopped {
		go func() { _, _ = hold.get(ctx, c, turn, router.Attempt{Entry: cands[0]}) }()
	}
	speak := make(chan speakItem, 16)
	spoken := make(chan struct{})
	go func() {
		defer close(spoken)
		for it := range speak {
			if ctx.Err() != nil {
				continue // drain after barge-in
			}
			seq := it.seq
			if seq == 0 {
				seq = c.nextSeq()
			}
			c.say(ctx, turn, seq, it.text, it.approved)
		}
	}()
	defer func() {
		close(speak)
		<-spoken
		c.ttsHolds.Delete(turn)
		hold.settleAll(c)
	}()

	msgs := hist
	for round := 0; round < maxToolRounds; round++ {
		var calls []*llm.ToolCall
		var dispatched atomic.Bool
		var split sentences
		usage, _, err := router.Run(ctx, c.d.Router, c.p.Routes, c.lang(), router.LLM, func(ctx context.Context, a router.Attempt) (llm.Usage, error) {
			calls, split = nil, sentences{} // a retry starts clean: nothing reached the caller
			prov := c.d.Providers.LLM[a.Entry.Provider]
			req := llm.Request{Model: a.Entry.Model, System: SystemPrompt(c.lang(), time.Now()), Messages: msgs, Tools: tools.Specs, MaxOutputTokens: maxOutputTokens}
			inID := c.attemptID(turn, fmt.Sprintf("llm%d_in", round), a)
			outID := c.attemptID(turn, fmt.Sprintf("llm%d_out", round), a)
			if err := c.reserveLLM(ctx, turn, a, inID, outID, llm.EstimateTokens(req)); err != nil {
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
			usage, err := prov.Stream(actx, req, func(ev llm.Event) error {
				if got.CompareAndSwap(false, true) {
					timer.Stop()
					c.d.Metrics.Observe("llm_first_token", time.Since(started), "provider", a.Entry.Provider)
				}
				if ev.ToolCall != nil {
					calls = append(calls, ev.ToolCall)
					return nil
				}
				for _, s := range split.push(ev.Text) {
					dispatched.Store(true)
					select {
					case speak <- speakItem{text: s}:
					case <-ctx.Done():
						return ctx.Err()
					}
				}
				return nil
			})
			timer.Stop()
			if err != nil && !got.Load() && actx.Err() != nil && ctx.Err() == nil {
				err = &providers.Error{Provider: a.Entry.Provider, Kind: providers.Timeout, Err: errors.New("no first token in time")}
			}
			outcome := "ok"
			if err != nil {
				outcome = "failed"
				if ctx.Err() != nil {
					outcome = "interrupted"
				}
				if dispatched.Load() {
					var pe *providers.Error
					if errors.As(err, &pe) {
						pe.Partial = true
					} else {
						err = &providers.Error{Provider: a.Entry.Provider, Kind: providers.Server, Partial: true, Err: err}
					}
				}
			}
			c.settle(inID, usage.InputTokens, outcome)
			c.settle(outID, usage.OutputTokens, outcome)
			return usage, err
		})
		_ = usage
		if err != nil {
			if c.budgetStopAsync(ctx, turn, err) || ctx.Err() != nil {
				return
			}
			c.d.Metrics.Inc("provider_errors_total", "stage", "llm")
			if !providers.IsPartial(err) {
				// Nothing was said: explain and offer text. A partial reply simply ends at
				// its last complete sentence, which was already spoken.
				speak <- speakItem{text: safety.Say(c.lang(), safety.Unavailable), approved: true}
				c.emit(ctx, replyMsg{turn: turn, kind: "fail", err: err})
			}
			return
		}
		if rest := split.flush(); rest != "" {
			speak <- speakItem{text: rest}
		}
		if len(calls) == 0 {
			return
		}
		var stop bool
		msgs, options, stop = c.runTools(ctx, turn, msgs, options, calls, speak)
		if stop || ctx.Err() != nil {
			return
		}
	}
}

// reserveLLM reserves input and output tokens in parallel: one round trip, not two.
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

// runTools executes the model's tool calls through the control plane. Only
// allowlisted tools run; anything else gets an "unsupported" result.
func (c *Call) runTools(ctx context.Context, turn int, msgs []llm.Message, options []map[string]any, calls []*llm.ToolCall, speak chan<- speakItem) ([]llm.Message, []map[string]any, bool) {
	stop := false
	for _, call := range calls {
		result := map[string]any{}
		switch call.Name {
		case "find_slots":
			body := map[string]any{}
			if k, _ := call.Args["provider_kind"].(string); k == "Doctor" || k == "Nurse" {
				body["providerKind"] = k
			}
			if d, _ := call.Args["date"].(string); len(d) == 10 {
				body["date"] = d
			}
			var res struct {
				Options []map[string]any `json:"options"`
			}
			if err := c.tool(ctx, "slots", body, &res); err != nil {
				if control.IsStop(err) {
					c.emit(ctx, replyMsg{turn: turn, kind: "budget", err: err})
					return msgs, options, true
				}
				result["error"] = "unavailable"
				break
			}
			options = res.Options
			c.emit(ctx, replyMsg{turn: turn, kind: "options", options: options})
			// The model sees numbered options without internal identifiers.
			view := make([]map[string]any, 0, len(options))
			for i, o := range options {
				view = append(view, map[string]any{"option": i + 1, "name": o["name"], "kind": o["kind"], "specialty": o["specialty"], "date": o["date"], "time": o["time"], "services": o["services"]})
			}
			result["options"] = view
		case "propose_offer":
			idx := intOf(call.Args["option"])
			service, _ := call.Args["service"].(string)
			if idx < 1 || idx > len(options) {
				result["error"] = "no such option; call find_slots first"
				break
			}
			o := options[idx-1]
			var res struct {
				Offer       map[string]any `json:"offer"`
				PayloadHash string         `json:"payloadHash"`
				OperationID string         `json:"operationId"`
			}
			err := c.tool(ctx, "offer", map[string]any{"providerId": o["providerId"], "date": o["date"], "time": o["time"], "service": service}, &res)
			if err != nil {
				if control.IsStop(err) {
					c.emit(ctx, replyMsg{turn: turn, kind: "budget", err: err})
					return msgs, options, true
				}
				var ce *control.Error
				status := "unavailable"
				if errors.As(err, &ce) {
					if s, _ := ce.Body["status"].(string); s != "" {
						status = s
					}
				}
				result["status"] = status
				break
			}
			id, _ := res.Offer["id"].(string)
			expires, _ := res.Offer["expiresMs"].(float64)
			if tools.OperationID(c.p.SessionID, id) != res.OperationID {
				result["error"] = "offer rejected" // never book under a mismatched key
				break
			}
			seq := c.nextSeq()
			c.emit(ctx, replyMsg{turn: turn, kind: "offer", seq: seq, offer: &tools.Offer{
				ID: id, PayloadHash: res.PayloadHash, OperationID: res.OperationID, ExpiresMs: int64(expires), Display: res.Offer,
			}})
			speak <- speakItem{text: safety.Say(c.lang(), safety.OfferOnScreen), approved: true, seq: seq}
			result["status"] = "shown on screen; waiting for the caller to say yes or no"
			stop = true // the fixed prompt asks for confirmation; no more model output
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
				c.language.Store(&lang) // later model rounds and speech use it at once
				c.emit(ctx, replyMsg{turn: turn, kind: "language", route: lang})
			}
			result["status"] = "switched to " + lang
		case "open_sos":
			c.emit(ctx, replyMsg{turn: turn, kind: "sos"})
			result["status"] = "emergency screen opened"
		default:
			c.d.Metrics.Inc("tool_rejected_total")
			result["error"] = "unsupported tool"
		}
		toolMsgs := []llm.Message{
			{Role: llm.Assistant, ToolCall: call},
			{Role: llm.Tool, ToolResult: &llm.ToolResult{CallID: call.ID, Name: call.Name, Content: result}},
		}
		msgs = append(append([]llm.Message(nil), msgs...), toolMsgs...)
		c.emit(ctx, replyMsg{turn: turn, kind: "tool", msgs: toolMsgs})
	}
	return msgs, options, stop
}

func (c *Call) tool(ctx context.Context, name string, body map[string]any, out any) error {
	tctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	return c.d.Control.Tool(tctx, c.p.Grant, name, c.p.SessionID, c.p.Generation, body, out)
}

// startBooking sends the confirmed offer. The request is idempotent (one UUIDv5
// per session and offer), so a timeout is resolved by asking for its status and
// retrying with the same key. Barge-in does not cancel an in-flight booking.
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
				// Outcome unknown: look it up before any retry.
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
		phrase := safety.BookingPending
		switch status {
		case "Requested":
			phrase = safety.RequestSent
		case "Confirmed":
			phrase = safety.Confirmed // only ever when the API reports Confirmed
		case "unavailable", "stale_offer":
			phrase = safety.SlotTaken
		case "forbidden":
			phrase = safety.Unavailable
		}
		c.say(ctx, turn, c.nextSeq(), safety.Say(c.lang(), phrase), true)
	})
}
