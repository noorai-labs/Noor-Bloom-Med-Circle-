package pipeline

import (
	"context"
	"errors"
	"fmt"
	"strings"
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
	text      string
	approved  bool
	confirmed bool // the booking API reported Confirmed: the model may say so
	seq       int  // preassigned for prompts the booking FSM tracks
}

// directive asks the model to tell the caller about something the app did or saw
// (booking result, unclear answer, reconnect...). The model writes the words; only
// the facts come from here. It is system text, never caller text.
type directive struct {
	text      string
	seq       int  // segment the first sentence must use, when the booking FSM tracks it
	confirmed bool // the booking API reported Confirmed
}

// modelReply runs up to maxToolRounds model calls. Sentences go to synthesis as
// soon as they are complete, on a separate goroutine so token reading never waits.
func (c *Call) modelReply(ctx context.Context, turn int, hist []llm.Message, options []map[string]any, dir *directive) {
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
				c.trace("sentence skipped", "turn", turn, "why", "reply canceled", "text", it.text)
				continue // drain after barge-in
			}
			seq := it.seq
			if seq == 0 {
				seq = c.nextSeq()
			}
			kind := sayModel
			// The model picks the reply language; the call (voice, fixed phrases) follows
			// the script it wrote. A short Latin aside ("Okay.") does not switch away.
			if l := scriptLang(it.text); !it.approved && l != "" && l != c.lang() && c.p.Routes.Routes[l] != nil &&
				(l != "en-IN" || len(strings.Fields(it.text)) >= 4) {
				c.language.Store(&l)
				c.emit(ctx, replyMsg{turn: turn, kind: "language", route: l})
			}
			if it.approved {
				kind = sayFixed
			} else if it.confirmed {
				kind = sayConfirmed
			}
			c.say(ctx, turn, seq, it.text, kind)
		}
	}()
	defer func() {
		close(speak)
		<-spoken
		c.ttsHolds.Delete(turn)
		hold.settleAll(c)
	}()

	msgs := hist
	pendingSeq, confirmed, noTools := 0, false, false
	if dir != nil {
		pendingSeq, confirmed, noTools = dir.seq, dir.confirmed, true
	}
	item := func(text string) speakItem {
		it := speakItem{text: text, confirmed: confirmed}
		if pendingSeq > 0 {
			it.seq, pendingSeq = pendingSeq, 0
		}
		return it
	}
	for round := 0; round < maxToolRounds; round++ {
		var calls []*llm.ToolCall
		var dispatched atomic.Bool
		var split sentences
		usage, _, err := router.Run(ctx, c.d.Router, c.p.Routes, c.lang(), router.LLM, func(ctx context.Context, a router.Attempt) (llm.Usage, error) {
			calls, split = nil, sentences{} // a retry starts clean: nothing reached the caller
			prov := c.d.Providers.LLM[a.Entry.Provider]
			system, specs := SystemPrompt(c.lang(), time.Now()), tools.Specs
			if dir != nil {
				system += "\n\nWhat is happening now (from the app, not the caller): " + dir.text + "\nTell the caller in one or two short sentences."
			}
			if noTools {
				specs = nil
			}
			req := llm.Request{Model: a.Entry.Model, System: system, Messages: msgs, Tools: specs, MaxOutputTokens: maxOutputTokens}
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
					c.trace("llm first token", "turn", turn, "round", round, "ms", time.Since(started).Milliseconds(), "model", a.Entry.Model)
				}
				if ev.ToolCall != nil {
					calls = append(calls, ev.ToolCall)
					return nil
				}
				for _, s := range split.push(ev.Text) {
					dispatched.Store(true)
					select {
					case speak <- item(s):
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
			names := make([]string, 0, len(calls))
			for _, tc := range calls {
				names = append(names, tc.Name)
			}
			c.trace("llm done", "turn", turn, "round", round, "ms", time.Since(started).Milliseconds(), "outcome", outcome,
				"tokens_in", usage.InputTokens, "tokens_out", usage.OutputTokens, "tools", strings.Join(names, ","))
			// Settle off the hot path: two control-plane round trips (~0.5 s) delayed every
			// tool call and retry. Settlement is idempotent per attempt ID.
			go c.settle(inID, usage.InputTokens, outcome)
			go c.settle(outID, usage.OutputTokens, outcome)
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
			dispatched.Store(true)
			speak <- item(rest)
		}
		if len(calls) == 0 {
			return
		}
		// The model already spoke and only asked for actions: asking it again after the
		// tool results makes it repeat the whole reply (seen live with end_call).
		followUp := !dispatched.Load()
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
			// The offer is on screen: the next round only speaks, and its first sentence is
			// the segment the booking FSM waits on before a "yes" counts.
			pendingSeq, noTools = offerSeq, true
		}
	}
}

// actionOnly tools return nothing the caller needs to hear about, so a reply already
// spoken alongside them is complete. Data tools (find_slots, propose_offer) need a follow-up.
var actionOnly = map[string]bool{"end_call": true, "switch_language": true, "navigate": true, "open_sos": true}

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
func (c *Call) runTools(ctx context.Context, turn int, msgs []llm.Message, options []map[string]any, calls []*llm.ToolCall) ([]llm.Message, []map[string]any, int, bool) {
	offerSeq := 0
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
					return msgs, options, 0, true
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
					return msgs, options, 0, true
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
			offerSeq = seq
			result["status"] = "shown on screen. In one short sentence say the doctor's or nurse's name, the day and the time of this option, then ask the caller to say yes to send the request or no to change it."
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
		c.trace("tool call", "turn", turn, "name", call.Name, "args", call.Args, "result", result)
		toolMsgs := []llm.Message{
			{Role: llm.Assistant, ToolCall: call},
			{Role: llm.Tool, ToolResult: &llm.ToolResult{CallID: call.ID, Name: call.Name, Content: result}},
		}
		msgs = append(append([]llm.Message(nil), msgs...), toolMsgs...)
		c.emit(ctx, replyMsg{turn: turn, kind: "tool", msgs: toolMsgs})
	}
	return msgs, options, offerSeq, false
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
	hist := append([]llm.Message(nil), c.history...)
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
		// The model words the result; the facts come only from the booking API.
		what := "The booking request was sent but its outcome is not known yet. Say you are still checking and its status will show on screen. Do not say it is booked or confirmed."
		switch status {
		case "Requested":
			what = "The booking request was sent and is waiting for the provider's answer. Say the request for the chosen doctor or nurse, day and time was sent, and the status will show on the appointments screen. It is not confirmed yet: do not say booked or confirmed."
		case "Confirmed":
			what = "The booking API reports the appointment as Confirmed. Tell the caller it is confirmed, with the doctor's or nurse's name, the day and the time."
		case "unavailable", "stale_offer":
			what = "That time was just taken, so nothing was booked. Apologise and offer to find other options."
		case "forbidden":
			what = "The booking could not be sent from this account. Apologise and suggest continuing in the app by typing or contacting support. Do not say it is booked."
		}
		c.modelReply(ctx, turn, hist, nil, &directive{text: what, confirmed: status == "Confirmed"})
	})
}
