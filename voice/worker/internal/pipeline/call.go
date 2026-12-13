// Package pipeline runs one live call: audio in -> VAD and turn detection -> ASR
// -> safety -> LLM -> safety -> TTS -> audio out, with barge-in, booking
// confirmation, cost metering, lease renewal and resume checkpoints.
//
// One goroutine (run) owns all call state. Audio, ASR, replies, the client and
// timers talk to it over bounded channels. Each reply has its own child context;
// barge-in cancels the reply, ending the call cancels everything.
package pipeline

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/audio"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/denoise"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/safety"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/session"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/tools"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
)

const PolicyVersion = "bloom-voice-policy-1"

// Transport is the call's link to the device (WebRTC in production, a fake in tests).
type Transport interface {
	SendEvent(ev map[string]any)
	WriteAudio(frame []int16) error // 20 ms, 48 kHz mono
}

type Providers struct {
	ASR map[string]asr.Provider
	LLM map[string]llm.Provider
	TTS map[string]tts.Provider
}

type Deps struct {
	Control   control.API
	Router    *router.Router
	Providers Providers
	VAD       vad.Factory
	Denoise   denoise.Factory     // optional; nil leaves caller audio as received
	Interrupt vad.InterruptConfig // zero value: any sustained voice over Bloom interrupts
	// Greetings caches greeting audio across calls (keyed by voice), so the first thing
	// a caller hears plays at once and costs nothing after the first call. Nil: no cache.
	Greetings *sync.Map
	Store     session.Store
	Metrics   *observability.Metrics
	Log       *slog.Logger
	// Transcripts, when set, receives caller and assistant text (opt-in, host file only).
	// Log must never carry text; see package observability.
	Transcripts *slog.Logger
	Turn        vad.TurnConfig
}

// Params come from ticket redemption.
type Params struct {
	SessionID     string
	Generation    int
	Grant         string
	Language      string
	DeadlineMs    int64
	LeaseExpires  int64
	CheckpointSeq int
	Limits        control.Limits
	Routes        *router.Config
}

const (
	maxTurnAudio    = 30 * time.Second
	maxPendingAudio = 10 * time.Second
	ackGrace        = 2 * time.Second
	finalizeAfter   = 250 * time.Millisecond
	finalWait       = 2500 * time.Millisecond // longest wait for the final after asking for it
)

// Silence handling: ask twice, then hang up. Vars so tests can shorten them.
var (
	idleCheckAfter  = 5 * time.Second // quiet before "are you still there?"
	idleCheckTimes  = 2
	idleHangupAfter = 6 * time.Second // quiet after the last check before the call ends
)

const (
	maxOutputTokens  = 220
	maxToolRounds    = 3
	ttsReserveChars  = 600
	resumeTTL        = 120 * time.Second
	prerollWindows   = 10 // ~320 ms of audio before speech onset
	sileroWindowTime = 32 * time.Millisecond
)

type segment struct {
	turn   int
	text   string
	played bool
	sent   bool
}

type asrMsg struct {
	stream asr.Stream
	res    asr.Result
	closed bool
}

type asrOpen struct {
	stream  asr.Stream
	entry   router.Entry
	attempt string
	err     error
}

type replyMsg struct {
	turn    int
	kind    string // "segment" | "tool" | "done" | "fail" | "budget" | "offer" | "navigate" | "sos" | "booking" | "language"
	seq     int
	text    string
	msgs    []llm.Message
	offer   *tools.Offer
	options []map[string]any
	route   string
	status  string
	opID    string
	err     error
	phrase  safety.Phrase
}

type Call struct {
	d Deps
	p Params
	// language is the current call language: starts as p.Language, changed by switch_language.
	// Atomic because the reply goroutine reads it while the call loop may change it.
	language atomic.Pointer[string]
	t        Transport
	ctx      context.Context
	cancel   context.CancelFunc
	done     chan struct{}
	once     sync.Once

	audioIn  chan []int16
	clientIn chan map[string]any
	asrIn    chan asrMsg
	asrOpenC chan asrOpen
	replyIn  chan replyMsg
	segEnd   chan [2]int
	firstOut chan firstAudio
	stopC    chan string

	out *pump

	// Owned by run().
	model        vad.Model
	bargePending bool      // caller is talking over Bloom; waiting for enough words to interrupt
	held         string    // short reply said over Bloom's last words ("yes"); answered once she finishes
	heldAt       time.Time // when that reply's speech ended
	ns           denoise.Model
	turn         *vad.Turn
	ds           *audio.Downsampler
	acc          audio.Accumulator
	preroll      [][]byte
	stream       asr.Stream
	streamEntry  router.Entry
	streamAtt    string
	opening      bool
	pending      [][]byte
	pendingMs    time.Duration
	turnAudio    time.Duration
	interim      string // latest partial transcript: kept if the final never arrives
	idleChecks   int    // "are you still there?" asked since the caller last spoke
	finals       []string
	lastFinal    bool
	finalizeAt   time.Time
	speechEnd    time.Time
	replyID      int // every reply (model or fixed phrase) gets a new id
	asrCount     int
	turnEnd      time.Time
	seq          atomic.Int64 // segment counter, shared with reply goroutines
	ttsHolds     sync.Map     // reply turn -> *ttsHold: one TTS reservation per provider per reply
	segs         map[int]*segment
	replyCancel  context.CancelFunc
	replyTurn    int
	replyDone    bool
	idleSince    time.Time // when Bloom's audio last finished sending; acks follow playout
	sealed       bool
	history      []llm.Message
	options      []map[string]any
	ops          []session.Operation
	booking      tools.Booking
	lastSpeech   time.Time
	muted        bool
	cpSeq        int
	ending       string // speak-then-end reason
	paidStopped  bool
	turnEndAt    map[int]time.Time
}

type firstAudio struct {
	turn int
	at   time.Time
}

// Start creates the call and begins its goroutines. The caller wires Transport
// audio to PushAudio and data-channel messages to ClientMessage.
func Start(parent context.Context, d Deps, p Params, t Transport) (*Call, error) {
	model, err := d.VAD.New()
	if err != nil {
		return nil, err
	}
	var ns denoise.Model
	if d.Denoise != nil {
		if ns, err = d.Denoise.New(); err != nil {
			return nil, err
		}
	}
	ctx, cancel := context.WithCancel(parent)
	deadline := time.UnixMilli(p.DeadlineMs)
	ctx, cancelDeadline := context.WithDeadline(ctx, deadline)
	c := &Call{
		d: d, p: p, t: t, ctx: ctx,
		cancel:     func() { cancelDeadline(); cancel() },
		done:       make(chan struct{}),
		audioIn:    make(chan []int16, 50),
		clientIn:   make(chan map[string]any, 32),
		asrIn:      make(chan asrMsg, 64),
		asrOpenC:   make(chan asrOpen, 4),
		replyIn:    make(chan replyMsg, 64),
		segEnd:     make(chan [2]int, 64),
		firstOut:   make(chan firstAudio, 8),
		stopC:      make(chan string, 2),
		model:      model,
		ns:         ns,
		turn:       vad.NewTurn(d.Turn),
		ds:         audio.NewDownsampler(),
		segs:       map[int]*segment{},
		turnEndAt:  map[int]time.Time{},
		lastSpeech: time.Now(),
		sealed:     true,
	}
	lang := p.Language
	c.language.Store(&lang)
	c.out = newPump(t.WriteAudio,
		func(turn, seq int) {
			select {
			case c.segEnd <- [2]int{turn, seq}:
			case <-c.ctx.Done():
			}
		},
		func(turn int, at time.Time) {
			select {
			case c.firstOut <- firstAudio{turn, at}:
			default:
			}
		})
	go c.out.run(ctx)
	go c.keepLease()
	go c.run()
	return c, nil
}

func (c *Call) Done() <-chan struct{} { return c.done }

func (c *Call) lang() string { return *c.language.Load() }

// PushAudio takes one decoded 20 ms frame at 48 kHz. Never blocks the RTC reader:
// a full queue drops the oldest audio and counts it as queue pressure.
func (c *Call) PushAudio(pcm []int16) {
	select {
	case c.audioIn <- pcm:
	default:
		select {
		case <-c.audioIn:
		default:
		}
		c.d.Metrics.Inc("audio_in_dropped_total")
		select {
		case c.audioIn <- pcm:
		default:
		}
	}
}

// QueuePressure is the fraction of the inbound queue in use, 0-100.
func (c *Call) QueuePressure() int { return len(c.audioIn) * 100 / cap(c.audioIn) }

// ClientMessage handles one JSON message from the app's data channel.
func (c *Call) ClientMessage(raw []byte) {
	if len(raw) > 4096 {
		return
	}
	var m map[string]any
	if json.Unmarshal(raw, &m) != nil {
		return
	}
	select {
	case c.clientIn <- m:
	default:
	}
}

// PeerLost releases the session so the app can resume on any worker.
func (c *Call) PeerLost() { c.stop("peer_lost") }

// End is a clean end requested by the app or the server.
func (c *Call) End(reason string) { c.stop(reason) }

func (c *Call) stop(reason string) {
	select {
	case c.stopC <- reason:
	default:
	}
}

func (c *Call) send(ev map[string]any) { c.t.SendEvent(ev) }

func (c *Call) transcript(msg string, args ...any) {
	if c.d.Transcripts != nil {
		c.d.Transcripts.Info(msg, append([]any{"session", c.p.SessionID, "lang", c.lang()}, args...)...)
	}
}

// trace logs one pipeline step; the log is how a call's timing and skipped work are read.
func (c *Call) trace(msg string, args ...any) {
	c.d.Log.Info(msg, append([]any{"session", c.p.SessionID}, args...)...)
}

func (c *Call) state(s string) { c.send(map[string]any{"type": "state", "state": s}) }

// ---------------------------------------------------------------------------
// Main loop

func (c *Call) run() {
	reason := "ended"
	defer func() { c.finish(reason) }()
	c.restore()
	c.logRouting()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-c.ctx.Done():
			if c.ctx.Err() == context.DeadlineExceeded {
				reason = "max_duration"
			} else if reason == "ended" {
				reason = "canceled"
			}
			return
		case r := <-c.stopC:
			reason = r
			return
		case pcm := <-c.audioIn:
			c.onAudio(pcm)
		case m := <-c.clientIn:
			if r := c.onClient(m); r != "" {
				reason = r
				return
			}
		case m := <-c.asrIn:
			c.onASR(m)
		case o := <-c.asrOpenC:
			c.onASROpen(o)
		case m := <-c.replyIn:
			if r := c.onReply(m); r != "" {
				reason = r
				return
			}
		case e := <-c.segEnd:
			if s := c.segs[e[1]]; s != nil {
				s.sent = true
			}
			c.send(map[string]any{"type": "segment_end", "turn": e[0], "seq": e[1]})
		case f := <-c.firstOut:
			if t0, ok := c.turnEndAt[f.turn]; ok {
				c.d.Metrics.Observe("first_audio", f.at.Sub(t0), "lang", c.lang())
				c.trace("first audio", "turn", f.turn, "ms_after_speech_end", f.at.Sub(t0).Milliseconds())
				delete(c.turnEndAt, f.turn)
			}
		case now := <-tick.C:
			if r := c.onTick(now); r != "" {
				reason = r
				return
			}
		}
	}
}

func (c *Call) finish(reason string) {
	c.once.Do(func() {
		c.cancelReply()
		c.closeStream("interrupted")
		c.cancel()
		bg, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		switch reason {
		case "peer_lost":
			// Keep the checkpoint for the resume window; free the lease now.
			_ = c.d.Control.Release(bg, c.p.SessionID, c.p.Generation)
		case "lease_lost", "revoked":
			// Another owner or a revocation: touch nothing shared.
		default:
			_ = c.d.Control.End(bg, c.p.SessionID, c.p.Generation, reason)
			_ = c.d.Store.Delete(bg, c.p.SessionID)
		}
		c.send(map[string]any{"type": "ended", "reason": reason})
		c.model.Close()
		if c.ns != nil {
			c.ns.Close()
		}
		c.d.Metrics.Inc("calls_ended_total", "reason", reason)
		c.d.Log.Info("call ended", "session", c.p.SessionID, "generation", c.p.Generation, "reason", reason)
		close(c.done)
	})
}

// ---------------------------------------------------------------------------
// Audio in, VAD and turns

func (c *Call) onAudio(pcm []int16) {
	if c.muted || c.paidStopped {
		return
	}
	in := c.ds.Process(pcm, nil)
	if c.ns != nil {
		in = c.ns.Process(in) // before VAD and ASR: noise must not start turns or reach the transcript
	}
	for _, w := range c.acc.Push(in) {
		now := time.Now()
		c.turn.AgentTalking = c.out.talking.Load()
		prob, err := c.model.Prob(w)
		if err != nil {
			c.d.Metrics.Inc("vad_errors_total")
			continue
		}
		bytes := audio.ToPCM16(w, make([]byte, 0, len(w)*2))
		switch c.turn.Observe(prob, rms16(w), now) {
		case vad.SpeechStarted:
			c.beginTurn(now)
		case vad.BargeIn:
			if c.d.Interrupt.Enabled() {
				// Keep talking while we listen: only enough words (or a hard word) interrupt.
				c.bargePending = true
				c.listen(now)
			} else {
				c.bargeIn(now)
				c.beginTurn(now)
			}
		}
		if prob >= c.d.Turn.SpeechThreshold {
			c.lastSpeech, c.idleChecks = now, 0
		}
		if c.turn.InTurn() {
			c.feed(bytes)
			c.turnAudio += sileroWindowTime
			if c.turnAudio >= maxTurnAudio {
				c.endTurn(now) // bound one utterance
			}
		} else {
			c.preroll = append(c.preroll, bytes)
			if len(c.preroll) > prerollWindows {
				c.preroll = c.preroll[1:]
			}
		}
		c.checkTurnEnd(now)
	}
}

func (c *Call) beginTurn(now time.Time) {
	c.state("listening")
	c.listen(now)
}

// listen starts sending the caller's audio to recognition without changing what Bloom does.
func (c *Call) listen(now time.Time) {
	c.lastSpeech = now
	if c.stream == nil && !c.opening {
		c.openStream()
	}
	for _, b := range c.preroll {
		c.feed(b)
	}
	c.preroll = nil
}

func (c *Call) feed(b []byte) {
	if c.stream != nil {
		if err := c.stream.Send(b); err != nil {
			c.asrFailed(err)
		}
		return
	}
	if c.pendingMs < maxPendingAudio {
		c.pending = append(c.pending, b)
		c.pendingMs += sileroWindowTime
	}
}

func (c *Call) checkTurnEnd(now time.Time) {
	if !c.turn.InTurn() {
		return
	}
	silence := c.turn.Silence(now)
	if silence == 0 {
		c.finalizeAt = time.Time{} // caller resumed after a pause: finalize again later
	}
	if silence >= finalizeAfter && c.finalizeAt.IsZero() && c.stream != nil {
		c.finalizeAt = now
		c.speechEnd = now.Add(-silence)
		_ = c.stream.Finalize()
	}
	if !c.lastFinal && !c.finalizeAt.IsZero() && now.Sub(c.finalizeAt) < finalWait {
		return // the recognizer still owes the final; ending now would lose the caller's words
	}
	if c.turn.ShouldEnd(now, c.lastFinal && len(c.finals) > 0, strings.Join(c.finals, " ")) {
		c.endTurn(now)
	}
}

func (c *Call) endTurn(now time.Time) {
	text := strings.TrimSpace(strings.Join(c.finals, " "))
	if text == "" && c.interim != "" {
		text = c.interim // the final never came: the partial beats losing the turn
		c.trace("final missing, used partial", "text", text)
	}
	heardFor := c.turnAudio
	c.interim = ""
	if !c.speechEnd.IsZero() {
		c.d.Metrics.Observe("end_of_turn", now.Sub(c.speechEnd), "lang", c.lang())
	}
	c.turn.EndTurn()
	c.closeStream("ok")
	c.finals, c.lastFinal, c.finalizeAt, c.turnAudio = nil, false, time.Time{}, 0
	speechEnd := c.speechEnd
	c.speechEnd = time.Time{}
	if c.bargePending {
		c.bargePending = false
		if c.agentBusy() {
			// Too few words to interrupt. Not lost: often it answers the question Bloom is
			// finishing ("yes"), so it becomes the next turn once her reply is done.
			if text != "" {
				c.trace("interruption held", "words", len(strings.Fields(text)), "text", text)
				c.held = strings.TrimSpace(c.held + " " + text)
				c.heldAt = speechEnd
			}
			return
		}
	}
	if text == "" {
		c.trace("turn skipped", "why", "no words recognized", "speech_ms", heardFor.Milliseconds())
		c.state("listening")
		if heardFor >= time.Second && !c.agentBusy() {
			// The caller clearly spoke: silence here feels like Bloom froze.
			c.speakAbout("The caller spoke, but you could not make out the words. In one short sentence, ask them to say it again.")
		}
		return
	}
	if scriptLang(text) == "" && strings.IndexFunc(text, unicode.IsLetter) >= 0 {
		// Multi-language recognition writes noise as some other script ("آه!").
		c.trace("turn skipped", "why", "unsupported script, likely noise", "text", text)
		c.state("listening")
		return
	}
	c.send(map[string]any{"type": "transcript", "final": true, "text": text})
	if speechEnd.IsZero() {
		speechEnd = now
	}
	c.processTurn(text, speechEnd)
}

// ---------------------------------------------------------------------------
// ASR

func (c *Call) openStream() {
	c.opening = true
	c.asrCount++
	turn := c.asrCount
	go func() {
		policy := c.p.Routes.Policy[router.ASR]
		st, a, err := router.Run(c.ctx, c.d.Router, c.p.Routes, c.lang(), router.ASR, func(ctx context.Context, a router.Attempt) (asr.Stream, error) {
			prov := c.d.Providers.ASR[a.Entry.Provider]
			id := c.attemptID(turn, "asr", a)
			if err := c.reserve(ctx, id, turn, "asr", a, int64(maxTurnAudio/time.Millisecond)); err != nil {
				return nil, err
			}
			octx, cancel := context.WithTimeout(ctx, time.Duration(policy.TimeoutMs)*time.Millisecond)
			defer cancel()
			// The call's language (English first). "multi" garbled mixed speech and wrote
			// noise in other scripts; the caller switches by asking ("talk in Telugu").
			s, err := prov.Open(c.ctx, c.lang(), a.Entry.Model) // stream outlives the dial timeout
			if err == nil && octx.Err() != nil {
				err = octx.Err()
			}
			if err != nil {
				c.settle(id, 0, "failed")
			}
			return s, err
		})
		id := ""
		if err == nil {
			id = c.attemptID(turn, "asr", a)
		}
		c.asrOpenC <- asrOpen{stream: st, entry: a.Entry, attempt: id, err: err}
	}()
}

func (c *Call) onASROpen(o asrOpen) {
	c.opening = false
	if o.err != nil {
		if c.budgetStop(o.err) {
			return
		}
		c.d.Log.Warn("asr unavailable", "session", c.p.SessionID, "kind", providers.KindOf(o.err).String())
		c.pending, c.pendingMs = nil, 0
		c.turn.EndTurn()
		c.speakPhrase(safety.Unavailable)
		c.send(map[string]any{"type": "fallback", "mode": "text", "reason": "asr_unavailable"})
		return
	}
	if c.paidStopped || c.ctx.Err() != nil {
		_, _ = o.stream.Close()
		return
	}
	c.stream, c.streamEntry, c.streamAtt = o.stream, o.entry, o.attempt
	for _, b := range c.pending {
		if err := c.stream.Send(b); err != nil {
			c.asrFailed(err)
			return
		}
	}
	c.pending, c.pendingMs = nil, 0
	go func(s asr.Stream) {
		for r := range s.Results() {
			c.asrIn <- asrMsg{stream: s, res: r}
		}
		c.asrIn <- asrMsg{stream: s, closed: true}
	}(c.stream)
}

func (c *Call) onASR(m asrMsg) {
	if m.stream != c.stream {
		return // late result from a superseded stream
	}
	if m.closed {
		if c.turn.InTurn() {
			c.asrFailed(fmt.Errorf("recognizer closed mid-utterance"))
		}
		return
	}
	if m.res.Final {
		if !c.finalizeAt.IsZero() {
			c.d.Metrics.Observe("asr_final", time.Since(c.finalizeAt), "provider", c.streamEntry.Provider)
		}
		if t := strings.TrimSpace(m.res.Text); t != "" {
			c.finals = append(c.finals, t)
			c.transcript("user chunk", "text", t)
		}
		c.checkInterrupt("")
		c.lastFinal, c.interim = true, ""
		c.checkTurnEnd(time.Now())
		return
	}
	c.lastFinal = false
	if t := strings.TrimSpace(m.res.Text); t != "" {
		c.interim = t
	}
	c.checkInterrupt(m.res.Text)
	c.send(map[string]any{"type": "transcript", "final": false, "text": strings.TrimSpace(strings.Join(append(append([]string{}, c.finals...), m.res.Text), " "))})
}

// asrFailed: discard the incomplete text, ask the caller to repeat. The next
// stream goes through the router, which now skips the failed provider.
func (c *Call) asrFailed(err error) {
	if c.stream == nil {
		return
	}
	c.d.Router.Report(router.ASR, c.streamEntry, c.p.Routes.Policy[router.ASR], err)
	c.d.Metrics.Inc("provider_errors_total", "stage", "asr", "provider", c.streamEntry.Provider)
	c.closeStream("failed")
	c.finals, c.lastFinal, c.finalizeAt = nil, false, time.Time{}
	c.turn.EndTurn()
	c.speakAbout("Speech recognition failed on the caller's last words. Ask them to say it again.")
}

func (c *Call) closeStream(outcome string) {
	if c.stream == nil {
		return
	}
	s, id := c.stream, c.streamAtt
	c.stream = nil
	go func() {
		billed, _ := s.Close()
		c.settle(id, billed, outcome)
	}()
}

// ---------------------------------------------------------------------------
// Turn handling: safety, booking confirmation, model

func (c *Call) processTurn(text string, speechEnd time.Time) {
	if c.held != "" { // the caller spoke again before Bloom finished: one turn, in order
		text, c.held = c.held+" "+text, ""
	}
	c.trace("turn end", "words", len(strings.Fields(text)), "ms_after_speech_end", time.Since(speechEnd).Milliseconds())
	c.seal()
	c.turnEnd = speechEnd
	verdict := safety.CheckInput(text)
	if verdict.Injection {
		c.d.Metrics.Inc("prompt_injection_flags_total")
	}
	// Reply in the caller's language: the model alone often answered English in Hindi.
	// A short Latin reply ("ok", "yes") in another language's call does not switch.
	if l := scriptLang(text); l != "" && l != c.lang() && c.p.Routes.Routes[l] != nil &&
		(l != "en-IN" || len(strings.Fields(text)) >= 3) {
		c.language.Store(&l)
		c.send(map[string]any{"type": "language", "language": l})
		c.d.Log.Info("language switched", "session", c.p.SessionID, "lang", l, "by", "caller")
	}
	c.history = append(c.history, llm.Message{Role: llm.User, Text: text})
	c.transcript("user turn", "text", text, "emergency", verdict.Emergency, "clinical", verdict.Clinical)

	if verdict.Emergency {
		c.booking.Clear()
		c.send(map[string]any{"type": "sos"})
		c.speakPhrase(safety.Emergency)
		return
	}
	hadOffer := c.booking.Offer != nil
	switch c.booking.Decide(text, time.Now().UnixMilli()) {
	case tools.SendBooking:
		c.startBooking()
		return
	case tools.AskAgain:
		seq := c.speakAbout("A booking request is on screen waiting for the caller's yes or no, but their answer was unclear. Ask them to say yes to send the request, or no to change it.")
		c.booking.Represented(seq)
		return
	case tools.Decline:
		c.send(map[string]any{"type": "offer_cleared"})
	default:
		if hadOffer && c.booking.Offer == nil {
			c.send(map[string]any{"type": "offer_cleared"})
		}
	}
	if verdict.Clinical {
		c.speakAbout("The caller asked for medical advice (a diagnosis, a medicine or a dose). You cannot give it. Say so kindly and offer to book a consultation with a doctor.")
		return
	}
	hist := append([]llm.Message(nil), c.history...)
	options := c.options
	c.startReply(func(ctx context.Context, turn int) { c.modelReply(ctx, turn, hist, options, nil) })
}

// seal commits the previous reply to history: only segments the app confirmed it played.
func (c *Call) seal() {
	if c.sealed {
		return
	}
	c.sealed = true
	keys := make([]int, 0, len(c.segs))
	for seq := range c.segs {
		keys = append(keys, seq)
	}
	sort.Ints(keys)
	var heard []string
	for _, seq := range keys {
		if s := c.segs[seq]; s.turn == c.replyTurn && s.played {
			heard = append(heard, s.text)
		}
	}
	if len(heard) > 0 {
		c.history = append(c.history, llm.Message{Role: llm.Assistant, Text: strings.Join(heard, " ")})
		c.transcript("assistant turn", "turn", c.replyTurn, "heard", strings.Join(heard, " "))
	}
	for seq, s := range c.segs {
		if s.turn <= c.replyTurn {
			delete(c.segs, seq)
		}
	}
	c.checkpoint()
}

func (c *Call) startReply(fn func(ctx context.Context, turn int)) {
	if c.replyCancel != nil && !c.replyDone {
		c.trace("reply superseded", "turn", c.replyTurn, "why", "caller spoke again before it finished")
	}
	c.cancelReply()
	ctx, cancel := context.WithCancel(c.ctx)
	c.replyCancel = cancel
	c.replyID++
	turn := c.replyID
	c.replyTurn = turn
	if !c.turnEnd.IsZero() {
		c.turnEndAt[turn] = c.turnEnd
		c.turnEnd = time.Time{}
	}
	c.replyDone = false
	c.sealed = false
	c.state("thinking")
	go func() {
		defer func() {
			select {
			case c.replyIn <- replyMsg{turn: turn, kind: "done"}:
			case <-c.ctx.Done():
			}
		}()
		fn(ctx, turn)
	}()
}

func (c *Call) cancelReply() {
	if c.replyCancel != nil {
		c.replyCancel()
		c.replyCancel = nil
	}
}

// bargeIn: the caller talked over Bloom for ~200 ms. Stop the model and synthesis,
// drop queued audio, tell the app to stop playback, keep only what was heard.
// checkInterrupt stops Bloom once speech over it has enough words or a hard word.
func (c *Call) checkInterrupt(interim string) {
	if !c.bargePending {
		return
	}
	text := strings.Join(append(append([]string{}, c.finals...), interim), " ")
	if !c.agentBusy() {
		c.bargePending = false // Bloom finished on its own: this is an ordinary turn
		c.state("listening")
		return
	}
	if c.d.Interrupt.Interrupts(text) {
		c.bargePending = false
		c.bargeIn(time.Now())
		c.state("listening")
	}
}

// agentBusy reports whether Bloom is still producing or playing a reply.
func (c *Call) agentBusy() bool {
	return !c.replyDone || c.out.talking.Load() || len(c.out.q) > 0
}

// rms16 is a window's RMS in 16-bit sample units, the scale the VAD gates use.
func rms16(w []float32) float32 {
	var sum float64
	for _, s := range w {
		sum += float64(s) * float64(s)
	}
	return float32(math.Sqrt(sum/float64(max(1, len(w))))) * 32768
}

func (c *Call) bargeIn(now time.Time) {
	c.trace("barge-in", "turn", c.replyTurn)
	c.cancelReply()
	c.out.flush()
	c.send(map[string]any{"type": "stop", "turn": c.replyTurn})
	c.d.Metrics.Inc("barge_in_total")
	c.d.Metrics.Observe("barge_in_detect", c.d.Turn.BargeIn, "lang", c.lang())
	if c.booking.State == tools.Offered {
		c.booking.Interrupted()
		c.send(map[string]any{"type": "offer_cleared"})
	}
	if c.ending != "" {
		c.ending = "" // the caller wants to keep talking
	}
	c.seal()
}

func (c *Call) onReply(m replyMsg) (end string) {
	if m.turn != c.replyTurn && m.kind != "booking" && m.kind != "tool" {
		return "" // superseded reply
	}
	switch m.kind {
	case "segment":
		c.segs[m.seq] = &segment{turn: m.turn, text: m.text}
		c.state("speaking")
	case "screen":
		c.segs[m.seq] = &segment{turn: m.turn, text: m.text, played: true} // shown, not spoken
	case "tool":
		c.history = append(c.history, m.msgs...)
	case "offer":
		c.booking.Offered(m.offer, m.seq) // m.seq is the readback segment
		c.send(map[string]any{"type": "offer", "offer": m.offer.Display, "offerId": m.offer.ID})
	case "options":
		c.options = m.options
	case "navigate":
		c.send(map[string]any{"type": "navigate", "destination": m.route})
	case "sos":
		c.send(map[string]any{"type": "sos"})
	case "end_call":
		c.ending = "caller_ended" // ends once the goodbye has played
		c.trace("end call requested", "turn", m.turn)
	case "language":
		// The next turn reopens recognition in the new language.
		c.closeStream("ok")
		c.send(map[string]any{"type": "language", "language": m.route})
		c.d.Log.Info("language switched", "session", c.p.SessionID, "lang", m.route)
	case "booking":
		c.booking.Clear()
		c.ops = upsertOp(c.ops, session.Operation{ID: m.opID, Status: m.status})
		c.send(map[string]any{"type": "booking", "status": m.status, "operationId": m.opID})
	case "budget":
		c.budgetStop(m.err)
	case "fail":
		c.d.Log.Warn("reply failed", "session", c.p.SessionID, "kind", providers.KindOf(m.err).String())
		c.send(map[string]any{"type": "fallback", "mode": "text", "reason": "unavailable"})
	case "done":
		c.replyDone = true
		if c.ending != "" && !c.out.talking.Load() && len(c.out.q) == 0 {
			return c.ending
		}
	}
	return ""
}

func upsertOp(ops []session.Operation, op session.Operation) []session.Operation {
	for i := range ops {
		if ops[i].ID == op.ID {
			ops[i] = op
			return ops
		}
	}
	return append(ops, op)
}

func (c *Call) onClient(m map[string]any) (end string) {
	switch m["type"] {
	case "played":
		seq := intOf(m["seq"])
		if s := c.segs[seq]; s != nil {
			s.played = true
		}
		c.booking.Ack(seq, "")
	case "offer_shown":
		id, _ := m["offerId"].(string)
		c.booking.Ack(0, id)
	case "mute":
		on, _ := m["on"].(bool)
		c.muted = on
		if on {
			c.turn.EndTurn()
			c.closeStream("interrupted")
			c.finals, c.lastFinal, c.finalizeAt = nil, false, time.Time{}
			c.state("muted")
		} else {
			c.lastSpeech = time.Now() // unmuting restarts the idle timer
			c.state("listening")
		}
	case "text":
		text, _ := m["text"].(string)
		text = strings.TrimSpace(text)
		if text == "" || len([]rune(text)) > 500 || c.paidStopped {
			return ""
		}
		c.lastSpeech = time.Now()
		c.cancelReply()
		c.out.flush()
		c.processTurn(text, time.Now())
	case "interrupt":
		c.bargeIn(time.Now())
		c.state("listening")
	case "end":
		return "user_end"
	}
	return ""
}

func (c *Call) onTick(now time.Time) (end string) {
	c.checkTurnEnd(now)
	// Commit the reply once every segment is acknowledged, or a grace period after the
	// audio finished sending. Timing it from "done" (text and synthesis finished) sealed
	// before the last sentence had played, so it never reached the model's history.
	if c.out.talking.Load() || len(c.out.q) > 0 {
		c.idleSince = time.Time{}
	} else if c.idleSince.IsZero() {
		c.idleSince = now
	}
	if !c.sealed && c.replyDone && !c.idleSince.IsZero() {
		all := true
		for _, s := range c.segs {
			if s.turn == c.replyTurn && !s.played {
				all = false
			}
		}
		if all || now.Sub(c.idleSince) >= ackGrace {
			c.seal()
			if c.ending != "" {
				return c.ending
			}
			c.state("listening")
			if held := c.held; held != "" && !c.turn.InTurn() {
				c.held = ""
				c.trace("held reply answered", "text", held)
				c.send(map[string]any{"type": "transcript", "final": true, "text": held})
				c.processTurn(held, c.heldAt)
			}
		}
	}
	// Silence: quiet counts from the later of the caller's last speech and the end of
	// Bloom's audio, so a long reply never counts against the caller.
	if c.ending == "" && c.sealed && !c.muted && !c.turn.InTurn() && !c.idleSince.IsZero() {
		quiet := now.Sub(c.lastSpeech)
		if q := now.Sub(c.idleSince); q < quiet {
			quiet = q
		}
		switch {
		case c.idleChecks < idleCheckTimes && quiet >= idleCheckAfter:
			c.idleChecks++
			c.trace("idle check", "n", c.idleChecks, "quiet_ms", quiet.Milliseconds())
			c.speakPhrase(safety.StillThere)
		case c.idleChecks >= idleCheckTimes && quiet >= idleHangupAfter:
			c.ending = "idle"
			c.trace("idle hang up", "quiet_ms", quiet.Milliseconds())
			c.speakPhrase(safety.IdleEnd)
		}
	}
	if c.ending == "" && time.UnixMilli(c.p.DeadlineMs).Sub(now) < 12*time.Second && !c.turn.InTurn() && !c.out.talking.Load() {
		c.ending = "max_duration"
		c.speakAbout("The call is reaching its time limit and ends now. Thank the caller and say goodbye.")
	}
	return ""
}

// ---------------------------------------------------------------------------
// Speech output

// speakPhrase starts a new reply that speaks one fixed phrase. Only for lines that must
// not depend on the model: greeting, emergency, and "voice unavailable". Returns its segment.
func (c *Call) speakPhrase(p safety.Phrase) int {
	seq := c.nextSeq()
	text := safety.Say(c.lang(), p)
	c.startReply(func(ctx context.Context, turn int) { c.say(ctx, turn, seq, text, sayFixed) })
	return seq
}

// speakAbout starts a reply in which the model tells the caller about what happened.
// Returns the segment its first sentence will use.
func (c *Call) speakAbout(what string) int {
	seq := c.nextSeq()
	hist := append([]llm.Message(nil), c.history...)
	c.startReply(func(ctx context.Context, turn int) {
		c.modelReply(ctx, turn, hist, nil, &directive{text: what, seq: seq})
	})
	return seq
}

type sayKind int

const (
	sayModel     sayKind = iota // model text: output checks apply
	sayConfirmed                // model text about an API-confirmed booking: may say "confirmed"
	sayFixed                    // fixed phrase: no output checks
)

// cachedLang is the language whose greeting audio Deps.Greetings caches.
// shortcut: only the primary language's greeting is cached; add languages when needed.
const cachedLang = "en-IN"

func phraseKey(parts ...string) string { return strings.Join(parts, "\x00") }

func (c *Call) nextSeq() int { return int(c.seq.Add(1)) }

// say synthesizes one segment and queues its frames. approved marks fixed phrases.
func (c *Call) say(ctx context.Context, turn, seq int, text string, kind sayKind) bool {
	if kind != sayFixed {
		verdict := safety.CheckOutput(text, nil)
		if kind == sayConfirmed {
			verdict = safety.CheckOutputConfirmed(text, nil)
		}
		switch verdict {
		case safety.Block:
			// Unsafe model text is dropped, never replaced by canned speech.
			c.d.Metrics.Inc("output_blocked_total")
			c.d.Log.Warn("output blocked", "session", c.p.SessionID, "turn", turn, "seq", seq, "text", text)
			return false
		case safety.ScreenOnly:
			c.emit(ctx, replyMsg{turn: turn, kind: "screen", seq: seq, text: text})
			c.send(map[string]any{"type": "segment", "turn": turn, "seq": seq, "text": text, "screenOnly": true})
			return false
		}
	}
	c.emit(ctx, replyMsg{turn: turn, kind: "segment", seq: seq, text: text})
	c.send(map[string]any{"type": "segment", "turn": turn, "seq": seq, "text": text})
	if c.paidStopped {
		return false
	}
	epoch := c.out.epoch.Load()
	var key string
	var frames [][]int16
	if c.d.Greetings != nil && kind == sayFixed && c.lang() == cachedLang && text == safety.Say(cachedLang, safety.Greeting) {
		if cands := c.d.Router.Candidates(c.p.Routes, c.lang(), router.TTS, nil); len(cands) > 0 {
			key = phraseKey(c.lang(), cands[0].Provider, cands[0].Model, cands[0].Voice, text)
			if v, ok := c.d.Greetings.Load(key); ok {
				for _, f := range v.([][]int16) {
					if c.out.enqueue(ctx, outFrame{epoch: epoch, turn: turn, seq: seq, pcm: f}) != nil {
						return false
					}
				}
				_ = c.out.enqueue(ctx, outFrame{epoch: epoch, turn: turn, seq: seq, end: true})
				c.trace("tts cache hit", "turn", turn, "seq", seq)
				return true
			}
		}
	}
	started := time.Now()
	first := true
	_, a, err := router.Run(ctx, c.d.Router, c.p.Routes, c.lang(), router.TTS, func(ctx context.Context, a router.Attempt) (int64, error) {
		prov := c.d.Providers.TTS[a.Entry.Provider]
		// Model replies share one prefetched reservation per provider (no round trip
		// per sentence); fixed phrases reserve per sentence.
		frames = frames[:0] // a retried attempt starts the phrase over
		var hold *holdEntry
		id := c.attemptID(turn, fmt.Sprintf("tts%d", seq), a)
		if h, ok := c.ttsHolds.Load(turn); ok {
			var err error
			if hold, err = h.(*ttsHold).get(ctx, c, turn, a); err != nil {
				return 0, err
			}
		} else if err := c.reserve(ctx, id, turn, "tts", a, int64(len([]rune(text)))); err != nil {
			return 0, err
		}
		c.out.dropSeq.Store(-1)
		chars, err := prov.Synthesize(ctx, tts.Request{Text: text, Language: c.lang(), Model: a.Entry.Model, Voice: a.Entry.Voice},
			func(frame []int16) error {
				if first {
					first = false
					c.d.Metrics.Observe("tts_first_audio", time.Since(started), "provider", a.Entry.Provider)
					c.trace("tts first audio", "turn", turn, "seq", seq, "ms", time.Since(started).Milliseconds())
				}
				if key != "" {
					frames = append(frames, append([]int16(nil), frame...))
				}
				return c.out.enqueue(ctx, outFrame{epoch: epoch, turn: turn, seq: seq, pcm: frame})
			})
		outcome := "ok"
		if err != nil {
			outcome = "failed"
			if providers.KindOf(err) == providers.Canceled {
				outcome = "interrupted"
			}
			if providers.IsPartial(err) {
				// Drop the half-sent sentence and resume it whole on the next provider.
				c.out.dropSeq.Store(int64(seq))
				err = &providers.Error{Provider: a.Entry.Provider, Kind: providers.Server, Err: err}
			}
		}
		if hold != nil {
			hold.add(chars, outcome)
		} else {
			c.settle(id, chars, outcome)
		}
		return chars, err
	})
	if err != nil {
		if c.budgetStopAsync(ctx, turn, err) {
			return false
		}
		if providers.KindOf(err) != providers.Canceled && ctx.Err() == nil {
			c.d.Metrics.Inc("provider_errors_total", "stage", "tts")
			c.send(map[string]any{"type": "fallback", "mode": "text", "reason": "tts_unavailable"})
		}
		return false
	}
	c.trace("tts done", "turn", turn, "seq", seq, "chars", len([]rune(text)), "ms", time.Since(started).Milliseconds(), "voice", a.Entry.Voice)
	if key != "" && key == phraseKey(c.lang(), a.Entry.Provider, a.Entry.Model, a.Entry.Voice, text) {
		c.d.Greetings.Store(key, frames) // only a complete synthesis from the keyed voice
	}
	_ = c.out.enqueue(ctx, outFrame{epoch: epoch, turn: turn, seq: seq, end: true})
	return true
}

// emit sends a reply message to the run loop unless the call ended.
func (c *Call) emit(ctx context.Context, m replyMsg) {
	select {
	case c.replyIn <- m:
	case <-c.ctx.Done():
	}
}

// ---------------------------------------------------------------------------
// Cost metering

func (c *Call) attemptID(turn int, stage string, a router.Attempt) string {
	return fmt.Sprintf("%s:%d:%d:%s:%s:%d", c.p.SessionID, c.p.Generation, turn, stage, a.Entry.Provider, a.N)
}

// logRouting records the providers this call starts on, read from the route
// config version pinned at ticket time, so a newly published config shows up here.
func (c *Call) logRouting() {
	if c.p.Routes == nil {
		return
	}
	stages := c.p.Routes.Routes[c.lang()]
	pick := func(stage string) string {
		for _, e := range stages[stage] {
			if e.Enabled {
				return e.Provider + "/" + e.Model
			}
		}
		return "none"
	}
	c.d.Log.Info("call started", "session", c.p.SessionID, "generation", c.p.Generation, "lang", c.lang(),
		"route_version", c.p.Routes.Version, "asr", pick(router.ASR), "llm", pick(router.LLM), "tts", pick(router.TTS))
}

func (c *Call) reserve(ctx context.Context, id string, turn int, stage string, a router.Attempt, units int64) error {
	if a.N > 0 || a.Fallback {
		c.d.Log.Warn("provider retry", "session", c.p.SessionID, "turn", turn, "stage", stage,
			"provider", a.Entry.Provider, "model", a.Entry.Model, "attempt", a.N, "fallback", a.Fallback)
	}
	r := control.Reservation{
		AttemptID: id, SessionID: c.p.SessionID, Generation: c.p.Generation, Turn: turn, Stage: stage,
		Provider: a.Entry.Provider, Model: a.Entry.Model, EstimateUnits: units, Retry: a.N > 0, Fallback: a.Fallback,
	}
	var err error
	for i := 0; ; i++ {
		// The same attempt ID makes a retried reservation idempotent on the server.
		if err = c.d.Control.Reserve(ctx, r); err == nil || !transient(err) || i == 2 {
			break
		}
		if sleep(ctx, router.Backoff(i)) != nil {
			break
		}
	}
	switch {
	case err == nil:
		return nil
	case control.IsBudget(err) || control.IsStop(err):
		// Budget and ownership errors are not provider failures: stop, do not fail over.
		return &providers.Error{Provider: a.Entry.Provider, Kind: providers.Canceled, Err: err}
	default:
		// Control-plane trouble, not the provider's: BadRequest keeps the circuit closed
		// and skips failover, and callers show the text fallback.
		c.d.Metrics.Inc("reserve_failed_total", "stage", stage)
		return &providers.Error{Provider: a.Entry.Provider, Kind: providers.BadRequest, Err: err}
	}
}

// transient is a network error or a 5xx from the control plane: worth a retry.
func transient(err error) bool {
	var ce *control.Error
	return !errors.As(err, &ce) || ce.Status >= 500
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-t.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// ttsHold keeps one TTS reservation per provider and model for a model reply.
// shortcut: reserves ttsReserveChars per reply and settles the actual count, so a
// reply longer than that is billed but not pre-reserved; fine at maxOutputTokens.
type ttsHold struct {
	mu sync.Mutex
	m  map[string]*holdEntry
}

type holdEntry struct {
	id      string
	ready   chan struct{}
	err     error
	mu      sync.Mutex
	chars   int64
	outcome string
}

func (h *ttsHold) get(ctx context.Context, c *Call, turn int, a router.Attempt) (*holdEntry, error) {
	k := a.Entry.Provider + "|" + a.Entry.Model
	h.mu.Lock()
	e := h.m[k]
	if e == nil {
		e = &holdEntry{id: c.attemptID(turn, "tts", a), ready: make(chan struct{}), outcome: "ok"}
		h.m[k] = e
		h.mu.Unlock()
		e.err = c.reserve(ctx, e.id, turn, "tts", a, ttsReserveChars)
		if e.err != nil {
			h.mu.Lock()
			delete(h.m, k) // the next sentence tries again
			h.mu.Unlock()
		}
		close(e.ready)
		return e, e.err
	}
	h.mu.Unlock()
	select {
	case <-e.ready:
		return e, e.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (e *holdEntry) add(chars int64, outcome string) {
	e.mu.Lock()
	e.chars += chars
	if outcome != "ok" {
		e.outcome = outcome
	}
	e.mu.Unlock()
}

// settleAll settles every reservation the reply made, exactly once.
func (h *ttsHold) settleAll(c *Call) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, e := range h.m {
		<-e.ready
		if e.err == nil {
			c.settle(e.id, e.chars, e.outcome)
		}
	}
}

func (c *Call) settle(id string, units int64, outcome string) {
	if id == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for i := 0; i < 3; i++ {
		err := c.d.Control.Settle(ctx, control.Settlement{AttemptID: id, SessionID: c.p.SessionID, Units: units, Outcome: outcome})
		if err == nil || ctx.Err() != nil {
			return
		}
		time.Sleep(router.Backoff(i))
	}
	// Unsettled reservations stay reserved and are reconciled by the control plane.
	c.d.Metrics.Inc("settle_failed_total")
}

func (c *Call) budgetStop(err error) bool {
	if !control.IsBudget(err) && !control.IsStop(err) {
		return false
	}
	c.paidStopped = true
	c.cancelReply()
	c.closeStream("interrupted")
	if control.IsStop(err) {
		c.stop("lease_lost")
		return true
	}
	c.send(map[string]any{"type": "fallback", "mode": "text", "reason": "budget"})
	c.stop("budget")
	return true
}

func (c *Call) budgetStopAsync(ctx context.Context, turn int, err error) bool {
	if !control.IsBudget(err) && !control.IsStop(err) {
		return false
	}
	c.emit(ctx, replyMsg{turn: turn, kind: "budget", err: err})
	return true
}

// ---------------------------------------------------------------------------
// Lease, checkpoints, resume

func (c *Call) keepLease() {
	ttl := time.Duration(c.p.Limits.LeaseTTLMs) * time.Millisecond
	if ttl <= 0 {
		ttl = 20 * time.Second
	}
	expires := time.UnixMilli(c.p.LeaseExpires)
	t := time.NewTicker(ttl / 4)
	defer t.Stop()
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-t.C:
		}
		ctx, cancel := context.WithTimeout(c.ctx, 3*time.Second)
		lease, err := c.d.Control.Renew(ctx, c.p.SessionID, c.p.Generation)
		cancel()
		if err == nil {
			expires = time.UnixMilli(lease.LeaseExpiresMs)
			continue
		}
		if control.IsStop(err) {
			c.stop("lease_lost")
			return
		}
		// Network trouble: stop media and tools before the lease can lapse.
		if time.Until(expires) < 3*time.Second {
			c.stop("lease_lost")
			return
		}
	}
}

func (c *Call) checkpoint() {
	c.cpSeq++
	st := &session.State{
		SessionID: c.p.SessionID, Generation: c.p.Generation, Seq: c.cpSeq, Language: c.lang(),
		PolicyVersion: PolicyVersion, RouteVersion: c.p.Routes.Version,
		History: append([]llm.Message(nil), c.history...), Operations: append([]session.Operation(nil), c.ops...),
		LastOptions: c.options,
	}
	go func() {
		ctx, cancel := context.WithTimeout(c.ctx, 3*time.Second)
		defer cancel()
		ok, err := c.d.Store.Save(ctx, st, resumeTTL)
		if err != nil || !ok {
			c.d.Metrics.Inc("checkpoint_skipped_total")
			return // Redis down: resume will start fresh, nothing else is affected
		}
		if err := c.d.Control.Checkpoint(ctx, c.p.SessionID, c.p.Generation, st.Seq); control.IsStop(err) {
			c.stop("lease_lost")
		}
	}()
}

// restore loads the last checkpoint the control plane points at. A missing or
// older checkpoint means a fresh conversation with no inherited confirmation.
func (c *Call) restore() {
	if c.p.Generation == 1 && c.p.CheckpointSeq == 0 {
		c.speakPhrase(safety.Greeting)
		return
	}
	ctx, cancel := context.WithTimeout(c.ctx, 2*time.Second)
	st, err := c.d.Store.Load(ctx, c.p.SessionID)
	cancel()
	if err != nil || st.Seq < c.p.CheckpointSeq || c.p.Routes.Routes[st.Language] == nil {
		c.send(map[string]any{"type": "resumed", "fresh": true})
		c.speakAbout("The call dropped and reconnected, but the earlier conversation was lost. Apologise briefly and ask what they would like to do.")
		return
	}
	c.language.Store(&st.Language) // the caller may have switched language before the reconnect
	c.history, c.options, c.ops, c.cpSeq = st.History, st.LastOptions, st.Operations, st.Seq
	unresolved := false
	for i, op := range c.ops {
		if op.Status == "Requested" || op.Status == "Confirmed" || op.Status == "unavailable" {
			continue
		}
		var res struct {
			Status string `json:"status"`
		}
		ctx, cancel := context.WithTimeout(c.ctx, 3*time.Second)
		if err := c.d.Control.Tool(ctx, c.p.Grant, "booking-status", c.p.SessionID, c.p.Generation, map[string]any{"operationId": op.ID}, &res); err == nil {
			c.ops[i].Status = res.Status
			c.send(map[string]any{"type": "booking", "status": res.Status, "operationId": op.ID})
		} else {
			unresolved = true
		}
		cancel()
	}
	c.send(map[string]any{"type": "resumed", "fresh": false})
	if unresolved {
		c.speakAbout("The call dropped and reconnected. The outcome of the earlier booking request is still unknown. Say you are still checking and its status will show on screen.")
		return
	}
	c.speakAbout("The call dropped and has reconnected with the conversation intact. Apologise briefly and carry on.")
}

func intOf(v any) int {
	f, _ := v.(float64)
	return int(f)
}
