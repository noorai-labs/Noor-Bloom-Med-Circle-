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

type Transport interface {
	SendEvent(ev map[string]any)
	WriteAudio(frame []int16) error
}

type Providers struct {
	ASR map[string]asr.Provider
	LLM map[string]llm.Provider
	TTS map[string]tts.Provider
}

type Deps struct {
	Control     control.API
	Router      *router.Router
	Providers   Providers
	VAD         vad.Factory
	Denoise     denoise.Factory
	Interrupt   vad.InterruptConfig
	Greetings   *sync.Map
	Store       session.Store
	Metrics     *observability.Metrics
	Log         *slog.Logger
	Transcripts *slog.Logger
	Turn        vad.TurnConfig
}

type Params struct {
	SessionID     string
	Generation    int
	Grant         string
	Language      string
	Role          string
	DeadlineMs    int64
	LeaseExpires  int64
	CheckpointSeq int
	Limits        control.Limits
	Routes        *router.Config
	SaveText      bool
	Turns         []control.Turn
}

const (
	maxTurnAudio    = 30 * time.Second
	maxPendingAudio = 10 * time.Second
	ackGrace        = 2 * time.Second
	finalizeAfter   = 250 * time.Millisecond
	finalWait       = 2500 * time.Millisecond
)

var (
	idleCheckAfter  = 5 * time.Second
	idleCheckTimes  = 2
	idleHangupAfter = 6 * time.Second
)

const (
	maxOutputTokens  = 220
	maxToolRounds    = 4
	ttsReserveChars  = 600
	resumeTTL        = 120 * time.Second
	prerollWindows   = 10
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
	generation int
	stream     asr.Stream
	entry      router.Entry
	attempt    string
	err        error
}

type replyMsg struct {
	turn    int
	kind    string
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
	d                Deps
	p                Params
	language         atomic.Pointer[string]
	explicitLanguage atomic.Bool
	t                Transport
	ctx              context.Context
	cancel           context.CancelFunc
	done             chan struct{}
	once             sync.Once

	audioIn  chan []int16
	clientIn chan map[string]any
	asrIn    chan asrMsg
	asrOpenC chan asrOpen
	replyIn  chan replyMsg
	segEnd   chan [2]int
	firstOut chan firstAudio
	stopC    chan string

	out *pump

	model         vad.Model
	bargePending  bool
	held          string
	heldAt        time.Time
	heldSpeechEnd time.Time
	ns            denoise.Model
	turn          *vad.Turn
	ds            *audio.Downsampler
	acc           audio.Accumulator
	preroll       [][]byte
	stream        asr.Stream
	streamEntry   router.Entry
	streamAtt     string
	opening       bool
	pending       [][]byte
	pendingMs     time.Duration
	turnAudio     time.Duration
	interim       string
	idleChecks    int
	finals        []string
	lastFinal     bool
	finalizeAt    time.Time
	speechEnd     time.Time
	replyID       int
	asrCount      int
	turnEnd       time.Time
	seq           atomic.Int64
	ttsHolds      sync.Map
	segs          map[int]*segment
	replyCancel   context.CancelFunc
	replyTurn     int
	replyDone     bool
	idleSince     time.Time
	sealed        bool
	history       []llm.Message
	options       []map[string]any
	ops           []session.Operation
	booking       tools.Booking
	lastSpeech    time.Time
	muted         bool
	cpSeq         int
	ending        string
	paidStopped   bool
	turnEndAt     map[int]time.Time
	saver         *turnSaver
}

type firstAudio struct {
	turn int
	at   time.Time
}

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
		audioIn:    make(chan []int16, 250),
		clientIn:   make(chan map[string]any, 32),
		asrIn:      make(chan asrMsg, 64),
		asrOpenC:   make(chan asrOpen),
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
	if p.SaveText {
		c.saver = c.startSaver()
	}
	go c.out.run(ctx)
	go c.keepLease()
	go c.run()
	return c, nil
}

func (c *Call) Done() <-chan struct{} { return c.done }

func (c *Call) lang() string { return *c.language.Load() }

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

func (c *Call) QueuePressure() int { return len(c.audioIn) * 100 / cap(c.audioIn) }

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

func (c *Call) PeerLost() { c.stop("peer_lost") }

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

func (c *Call) trace(msg string, args ...any) {
	c.d.Log.Info(msg, append([]any{"session", c.p.SessionID}, args...)...)
}

func (c *Call) state(s string) { c.send(map[string]any{"type": "state", "state": s}) }

func (c *Call) run() {
	reason := "ended"
	defer func() { c.finish(reason) }()
	c.restore()
	c.logRouting()
	c.send(map[string]any{"type": "capabilities", "languageSwitch": true})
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
		c.flushTurns(reason != "lease_lost" && reason != "revoked")
		bg, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		switch reason {
		case "peer_lost":
			_ = c.d.Control.Release(bg, c.p.SessionID, c.p.Generation)
		case "lease_lost", "revoked":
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

func (c *Call) onAudio(pcm []int16) {
	if c.muted || c.paidStopped {
		return
	}
	in := c.ds.Process(pcm, nil)
	if c.ns != nil {
		in = c.ns.Process(in)
	}
	for _, w := range c.acc.Push(in) {
		// Audio that was resent or late comes in a burst. Count it from when it was spoken, or a short word in it is missed.
		now := time.Now().Add(-time.Duration(len(c.audioIn)) * 20 * time.Millisecond)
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
				c.endTurn(now, "audio_limit")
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
	if !c.turn.InTurn() || c.opening {
		return
	}
	silence := c.turn.Silence(now)
	if silence == 0 {
		c.finalizeAt = time.Time{}
		c.speechEnd = time.Time{}
	}
	if silence >= finalizeAfter && c.finalizeAt.IsZero() && c.stream != nil {
		c.finalizeAt = now
		c.speechEnd = now.Add(-silence)
		c.lastFinal = false
		if err := c.stream.Finalize(); err != nil {
			c.asrFailed(err)
			return
		}
	}
	if !c.lastFinal && !c.finalizeAt.IsZero() {
		if now.Sub(c.finalizeAt) >= finalWait {
			c.endTurn(now, "flush_timeout")
		}
		return
	}
	text := strings.Join(c.finals, " ")
	if c.turn.ShouldEnd(now, c.lastFinal && len(c.finals) > 0, text) {
		c.endTurn(now, "silence")
		return
	}
	if c.lastFinal && !c.finalizeAt.IsZero() && silence >= c.d.Turn.EndSilence {
		if lang := requestedLanguage(text); lang != "" && c.p.Routes.Routes[lang] != nil {
			c.endTurn(now, "silence")
		}
	}
}

func (c *Call) endTurn(now time.Time, reason string) {
	text := strings.TrimSpace(strings.Join(c.finals, " "))
	final := c.lastFinal
	confirmed := final && reason == "silence" && !c.finalizeAt.IsZero()
	if text == "" && c.interim != "" {
		text = c.interim
		c.trace("final missing, used partial", "words", len(strings.Fields(text)))
	}
	heardFor := c.turnAudio
	c.interim = ""
	if !c.speechEnd.IsZero() {
		elapsed := now.Sub(c.speechEnd)
		c.d.Metrics.Observe("end_of_turn", elapsed, "lang", c.lang())
		c.trace("turn end", "words", len(strings.Fields(text)), "ms_after_speech_end", elapsed.Milliseconds())
		if elapsed >= time.Second {
			var flushWait time.Duration
			if !c.finalizeAt.IsZero() {
				flushWait = now.Sub(c.finalizeAt)
			}
			c.trace("slow endpoint", "reason", reason, "endpoint_ms", elapsed.Milliseconds(), "flush_ms", flushWait.Milliseconds(), "asr_final", final)
		}
	}
	c.turn.EndTurn()
	c.closeStream("ok")
	c.finals, c.lastFinal, c.finalizeAt, c.turnAudio = nil, false, time.Time{}, 0
	speechEnd := c.speechEnd
	c.speechEnd = time.Time{}
	if speechEnd.IsZero() {
		speechEnd = now
	}
	if c.bargePending {
		c.bargePending = false
		if c.agentBusy() {
			lang := requestedLanguage(text)
			if confirmed && (lang != "" && c.p.Routes.Routes[lang] != nil || c.interrupts(text, true)) {
				c.bargeIn(now)
			} else {
				if vad.Echo(text, c.replyText()) {
					c.trace("echo ignored")
					return
				}
				if text != "" {
					if c.held == "" {
						c.heldAt = now
						c.heldSpeechEnd = speechEnd
					}
					c.held = strings.TrimSpace(c.held + " " + text)
					c.trace("interruption held")
				}
				return
			}
		}
	}
	if text == "" {
		c.trace("turn skipped", "why", "no words recognized", "speech_ms", heardFor.Milliseconds())
		c.state("listening")
		if heardFor >= time.Second && !c.agentBusy() {
			c.speakAbout("The caller spoke, but you could not make out the words. In one short sentence, ask them to say it again.")
		}
		return
	}
	if scriptLang(text) == "" && strings.IndexFunc(text, unicode.IsLetter) >= 0 {
		c.trace("turn skipped", "why", "unsupported script, likely noise", "chars", len([]rune(text)))
		c.transcript("turn skipped", "text", text)
		c.state("listening")
		return
	}
	c.send(map[string]any{"type": "transcript", "final": true, "text": text})
	c.processTurn(text, speechEnd)
}

func (c *Call) openStream() {
	c.opening = true
	c.asrCount++
	turn := c.asrCount
	lang := c.lang()
	go func() {
		policy := c.p.Routes.Policy[router.ASR]
		st, a, err := router.Run(c.ctx, c.d.Router, c.p.Routes, lang, router.ASR, func(ctx context.Context, a router.Attempt) (asr.Stream, error) {
			prov := c.d.Providers.ASR[a.Entry.Provider]
			id := c.attemptID(turn, "asr", a)
			if err := c.reserve(ctx, id, turn, "asr", a, int64(maxTurnAudio/time.Millisecond)); err != nil {
				return nil, err
			}
			s, err := asr.OpenWithTimeout(ctx, prov, lang, a.Entry.Model, time.Duration(policy.TimeoutMs)*time.Millisecond)
			if err != nil {
				c.settle(id, 0, "failed")
			}
			return s, err
		})
		id := ""
		if err == nil {
			id = c.attemptID(turn, "asr", a)
		}
		select {
		case c.asrOpenC <- asrOpen{generation: turn, stream: st, entry: a.Entry, attempt: id, err: err}:
		case <-c.ctx.Done():
			if st != nil {
				billed, _ := st.Close()
				c.settle(id, billed, "interrupted")
			}
		}
	}()
}

func (c *Call) onASROpen(o asrOpen) {
	if !c.opening || o.generation != c.asrCount || c.paidStopped || c.ctx.Err() != nil {
		if o.stream != nil {
			go func() {
				billed, _ := o.stream.Close()
				c.settle(o.attempt, billed, "interrupted")
			}()
		}
		return
	}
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
			select {
			case c.asrIn <- asrMsg{stream: s, res: r}:
			case <-c.ctx.Done():
				return
			}
		}
		select {
		case c.asrIn <- asrMsg{stream: s, closed: true}:
		case <-c.ctx.Done():
		}
	}(c.stream)
}

func (c *Call) onASR(m asrMsg) {
	if m.stream != c.stream {
		return
	}
	if m.closed {
		if c.turn.InTurn() {
			c.asrFailed(fmt.Errorf("recognizer closed mid-utterance"))
		}
		return
	}
	if m.res.Final {
		t := strings.TrimSpace(m.res.Text)
		if t == "" && (c.finalizeAt.IsZero() || c.interim != "") {
			return
		}
		if !c.finalizeAt.IsZero() {
			c.d.Metrics.Observe("asr_final", time.Since(c.finalizeAt), "provider", c.streamEntry.Provider)
		}
		if t != "" {
			c.finals = append(c.finals, t)
			c.transcript("user chunk", "text", t)
			c.checkInterrupt("")
		}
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

func (c *Call) asrFailed(err error) {
	if c.stream == nil {
		return
	}
	c.d.Router.Report(router.ASR, c.streamEntry, c.p.Routes.Policy[router.ASR], err)
	c.d.Metrics.Inc("provider_errors_total", "stage", "asr", "provider", c.streamEntry.Provider)
	c.closeStream("failed")
	c.finals, c.lastFinal, c.finalizeAt, c.speechEnd, c.interim = nil, false, time.Time{}, time.Time{}, ""
	c.turn.EndTurn()
	c.speakAbout("Speech recognition failed on the caller's last words. Ask them to say it again.")
}

func (c *Call) closeStream(outcome string) {
	c.opening = false
	c.pending, c.pendingMs = nil, 0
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

func languageAck(lang string) string {
	return map[string]string{
		"te-IN": "సరే, ఇకపై తెలుగులో మాట్లాడతాను.",
		"hi-IN": "ठीक है, अब मैं हिंदी में बात करूँगी।",
		"kn-IN": "ಸರಿ, ಇನ್ನು ಮುಂದೆ ಕನ್ನಡದಲ್ಲಿ ಮಾತನಾಡುತ್ತೇನೆ.",
		"ta-IN": "சரி, இனி தமிழில் பேசுகிறேன்.",
		"en-IN": "Sure, I’ll speak in English.",
	}[lang]
}

func (c *Call) processTurn(text string, speechEnd time.Time) {
	requested := requestedLanguage(text)
	if c.held != "" && (requested == "" || c.p.Routes.Routes[requested] == nil) {
		c.trace("held interruption merged", "held_ms", time.Since(c.heldAt).Milliseconds())
		text, c.held = c.held+" "+text, ""
		if c.heldSpeechEnd.Before(speechEnd) {
			speechEnd = c.heldSpeechEnd
		}
		c.heldAt, c.heldSpeechEnd = time.Time{}, time.Time{}
		requested = requestedLanguage(text)
	}
	c.seal()
	c.turnEnd = speechEnd
	verdict := safety.CheckInput(text)
	if verdict.Injection {
		c.d.Metrics.Inc("prompt_injection_flags_total")
	}
	l := requested
	if l == "" && !c.explicitLanguage.Load() {
		l = scriptLang(text)
		if l == "en-IN" && len(strings.Fields(text)) < 3 {
			l = ""
		}
	}
	if requested != "" && c.p.Routes.Routes[requested] != nil {
		c.explicitLanguage.Store(true)
	}
	if l != "" && l != c.lang() && c.p.Routes.Routes[l] != nil {
		c.language.Store(&l)
		c.send(map[string]any{"type": "language", "language": l})
		c.d.Log.Info("language switched", "session", c.p.SessionID, "lang", l, "by", "caller")
	}
	c.history = append(c.history, llm.Message{Role: llm.User, Text: text})
	c.saveTurn(llm.User, text, false)
	c.transcript("user turn", "text", text, "emergency", verdict.Emergency, "clinical", verdict.Clinical)

	if verdict.Emergency {
		c.booking.Clear()
		c.send(map[string]any{"type": "offer_cleared"})
		c.send(map[string]any{"type": "sos"})
		c.speakPhrase(safety.Emergency)
		return
	}
	if requested != "" {
		if c.p.Routes.Routes[requested] == nil {
			c.speakAbout("The requested language is not available on this call. Explain that briefly in the current language.")
			return
		}
		ack := languageAck(requested)
		seq := c.nextSeq()
		c.startReply(func(ctx context.Context, turn int) { c.say(ctx, turn, seq, ack, sayFixed) })
		return
	}
	hadOffer := c.booking.Offer != nil
	switch c.booking.Decide(text, time.Now().UnixMilli()) {
	case tools.SendBooking:
		c.startBooking()
		return
	case tools.AskAgain:
		if tools.Classify(text) == tools.Yes {
			c.booking.Represented(c.speakPhrase(safety.NotSentYet))
			return
		}
		c.booking.Represented(c.speakAbout("A booking request is on screen. It has NOT been sent. The caller's answer was not a clear yes or no. Ask them to say yes to send it, or no to change it."))
		return
	case tools.Decline:
		c.send(map[string]any{"type": "offer_cleared"})
	default:
		if hadOffer && c.booking.Offer == nil {
			c.send(map[string]any{"type": "offer_cleared"})
		}
	}
	if verdict.Clinical {
		c.speakAbout(healthTurn)
		return
	}
	hist := append([]llm.Message(nil), c.history...)
	options := c.options
	c.startReply(func(ctx context.Context, turn int) { c.modelReply(ctx, turn, hist, options, nil) })
}

func (c *Call) seal() {
	if c.sealed {
		return
	}
	c.sealReply()
	c.checkpoint()
}

func (c *Call) sealReply() {
	c.sealed = true
	interrupted := !c.replyDone
	var heard []string
	for _, seq := range c.replySeqs() {
		if s := c.segs[seq]; s.played {
			heard = append(heard, s.text)
		} else {
			interrupted = true
		}
	}
	if len(heard) > 0 {
		c.history = append(c.history, llm.Message{Role: llm.Assistant, Text: strings.Join(heard, " ")})
		c.saveTurn(llm.Assistant, strings.Join(heard, " "), interrupted)
		c.transcript("assistant turn", "turn", c.replyTurn, "heard", strings.Join(heard, " "))
	}
	for seq, s := range c.segs {
		if s.turn <= c.replyTurn {
			delete(c.segs, seq)
		}
	}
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

func (c *Call) checkInterrupt(interim string) {
	if !c.bargePending {
		return
	}
	text := strings.Join(append(append([]string{}, c.finals...), interim), " ")
	if !c.agentBusy() {
		c.bargePending = false
		c.state("listening")
		return
	}
	if c.interrupts(text, false) {
		c.bargePending = false
		c.bargeIn(time.Now())
		c.state("listening")
	}
}

func (c *Call) interrupts(text string, finished bool) bool {
	if scriptLang(text) == "" || (c.booking.State == tools.Offered && tools.Classify(text) == tools.Yes) {
		return false
	}
	return c.d.Interrupt.Interrupts(text, c.replyText(), finished)
}

func (c *Call) replyText() string {
	var said []string
	for _, seq := range c.replySeqs() {
		said = append(said, c.segs[seq].text)
	}
	return strings.Join(said, " ")
}

func (c *Call) replySeqs() []int {
	var seqs []int
	for seq, s := range c.segs {
		if s.turn == c.replyTurn {
			seqs = append(seqs, seq)
		}
	}
	sort.Ints(seqs)
	return seqs
}

func (c *Call) agentBusy() bool {
	return !c.replyDone || c.out.talking.Load() || len(c.out.q) > 0
}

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
		c.ending = ""
	}
	c.seal()
}

func (c *Call) onReply(m replyMsg) (end string) {
	if m.turn != c.replyTurn && m.kind != "booking" && m.kind != "tool" {
		return ""
	}
	switch m.kind {
	case "segment":
		c.segs[m.seq] = &segment{turn: m.turn, text: m.text}
		c.state("speaking")
	case "screen":
		c.segs[m.seq] = &segment{turn: m.turn, text: m.text, played: true}
	case "tool":
		c.history = append(c.history, m.msgs...)
	case "offer":
		c.booking.Offered(m.offer, m.seq)
		c.send(map[string]any{"type": "offer", "offer": m.offer.Display, "offerId": m.offer.ID})
	case "options":
		c.options = m.options
		c.send(map[string]any{"type": "slots", "options": slotView(m.options)})
	case "offer_failed":
		c.send(map[string]any{"type": "offer_cleared"})
	case "navigate":
		c.send(map[string]any{"type": "navigate", "destination": m.route})
	case "sos":
		c.send(map[string]any{"type": "sos"})
	case "end_call":
		c.ending = "caller_ended"
		c.trace("end call requested", "turn", m.turn)
	case "language":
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
	case "language":
		lang, _ := m["language"].(string)
		if c.p.Routes.Routes[lang] == nil || c.paidStopped {
			c.send(map[string]any{"type": "language_unavailable", "language": c.lang()})
			return ""
		}
		c.explicitLanguage.Store(true)
		c.language.Store(&lang)
		c.send(map[string]any{"type": "language", "language": lang})
		c.trace("language switched", "lang", lang, "by", "menu")
		c.checkpoint()
	case "mute":
		on, _ := m["on"].(bool)
		c.muted = on
		if on {
			c.turn.EndTurn()
			c.closeStream("interrupted")
			c.finals, c.lastFinal, c.finalizeAt, c.speechEnd, c.interim = nil, false, time.Time{}, time.Time{}, ""
			c.state("muted")
		} else {
			c.lastSpeech = time.Now()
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
		c.booking.Tapped()
		c.processTurn(text, time.Now())
	case "pick":
		c.pick(intOf(m["option"]), m["time"], m["service"])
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
		}
	}
	if held := c.held; held != "" && c.ending == "" && c.sealed && !c.muted && !c.paidStopped && !c.agentBusy() && !c.turn.InTurn() {
		speechEnd := c.heldSpeechEnd
		c.held = ""
		c.trace("held reply answered", "held_ms", now.Sub(c.heldAt).Milliseconds())
		c.heldAt, c.heldSpeechEnd = time.Time{}, time.Time{}
		c.send(map[string]any{"type": "transcript", "final": true, "text": held})
		c.processTurn(held, speechEnd)
	}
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

func (c *Call) speakPhrase(p safety.Phrase) int {
	seq := c.nextSeq()
	text := safety.Say(c.lang(), p)
	c.startReply(func(ctx context.Context, turn int) { c.say(ctx, turn, seq, text, sayFixed) })
	return seq
}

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
	sayModel sayKind = iota
	sayFixed
)

const cachedLang = "en-IN"

func phraseKey(parts ...string) string { return strings.Join(parts, "\x00") }

func (c *Call) nextSeq() int { return int(c.seq.Add(1)) }

// speech is one sentence. Its audio is made while the sentence before it still plays, so there is no pause between them.
type speech struct {
	turn, seq int
	text      string
	verdict   safety.Verdict
	fixed     bool
	silent    bool
	frames    chan outFrame
	err       error // read it only after frames is closed
}

const speechBuffer = 1500 // 30 seconds of 20 ms frames

func (c *Call) say(ctx context.Context, turn, seq int, text string, kind sayKind) bool {
	return c.play(ctx, c.prepare(ctx, turn, seq, text, kind))
}

func (c *Call) prepare(ctx context.Context, turn, seq int, text string, kind sayKind) *speech {
	s := &speech{turn: turn, seq: seq, text: text, fixed: kind == sayFixed, frames: make(chan outFrame, speechBuffer)}
	if kind != sayFixed {
		s.verdict, _ = safety.CheckOutput(text, nil)
	}
	s.silent = c.paidStopped
	if s.silent || s.verdict == safety.Block || s.verdict == safety.ScreenOnly {
		close(s.frames)
		return s
	}
	go func() {
		defer close(s.frames)
		s.err = c.synthesize(ctx, s, kind)
	}()
	return s
}

func (c *Call) play(ctx context.Context, s *speech) bool {
	switch s.verdict {
	case safety.Block:
		c.d.Metrics.Inc("output_blocked_total")
		c.d.Log.Warn("output blocked", "session", c.p.SessionID, "turn", s.turn, "seq", s.seq, "chars", len([]rune(s.text)))
		c.transcript("output blocked", "turn", s.turn, "text", s.text)
		return false
	case safety.ScreenOnly:
		c.emit(ctx, replyMsg{turn: s.turn, kind: "screen", seq: s.seq, text: s.text})
		c.send(map[string]any{"type": "segment", "turn": s.turn, "seq": s.seq, "text": s.text, "screenOnly": true})
		return false
	}
	if ctx.Err() == nil {
		c.emit(ctx, replyMsg{turn: s.turn, kind: "segment", seq: s.seq, text: s.text})
		c.send(map[string]any{"type": "segment", "turn": s.turn, "seq": s.seq, "text": s.text})
	}
	// Read to the end even after a cancel: the turn's cost is settled once every sentence has stopped.
	for f := range s.frames {
		_ = c.out.enqueue(ctx, f)
	}
	if s.silent {
		return false
	}
	if s.err != nil {
		if c.budgetStopAsync(ctx, s.turn, s.err) {
			return false
		}
		if providers.KindOf(s.err) != providers.Canceled && ctx.Err() == nil {
			c.d.Metrics.Inc("provider_errors_total", "stage", "tts")
			c.send(map[string]any{"type": "fallback", "mode": "text", "reason": "tts_unavailable"})
		}
		return false
	}
	return ctx.Err() == nil
}

func (c *Call) synthesize(ctx context.Context, s *speech, kind sayKind) error {
	lang, turn, seq, text := c.lang(), s.turn, s.seq, s.text
	epoch := c.out.epoch.Load()
	put := func(f outFrame) error {
		f.epoch, f.turn, f.seq = epoch, turn, seq
		select {
		case s.frames <- f:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	var key string
	var frames [][]int16
	if c.d.Greetings != nil && kind == sayFixed && lang == cachedLang && text == safety.Say(cachedLang, safety.Greeting) {
		if cands := c.d.Router.Candidates(c.p.Routes, lang, router.TTS, nil); len(cands) > 0 {
			key = phraseKey(lang, cands[0].Provider, cands[0].Model, cands[0].Voice, text)
			if v, ok := c.d.Greetings.Load(key); ok {
				for _, f := range v.([][]int16) {
					if err := put(outFrame{pcm: f}); err != nil {
						return err
					}
				}
				c.trace("tts cache hit", "turn", turn, "seq", seq)
				return put(outFrame{end: true})
			}
		}
	}
	started := time.Now()
	first := true
	_, a, err := router.Run(ctx, c.d.Router, c.p.Routes, lang, router.TTS, func(ctx context.Context, a router.Attempt) (int64, error) {
		prov := c.d.Providers.TTS[a.Entry.Provider]
		frames = frames[:0]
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
		dead := new(atomic.Bool) // set when this attempt breaks off, so that its audio is not heard twice
		// The limit covers connecting and then the first audio, so twice the policy. Without it a hung provider left Bloom silent.
		limit := 2 * time.Duration(c.p.Routes.Policy[router.TTS].TimeoutMs) * time.Millisecond
		sctx, cancel := context.WithCancel(ctx)
		defer cancel()
		stall := time.AfterFunc(limit, cancel)
		defer stall.Stop()
		heard := false
		chars, err := prov.Synthesize(sctx, tts.Request{Text: text, Language: lang, Model: a.Entry.Model, Voice: a.Entry.Voice},
			func(frame []int16) error {
				stall.Stop() // a full queue makes enqueue wait, which is not a stall
				defer stall.Reset(limit)
				heard = true
				if first {
					first = false
					c.d.Metrics.Observe("tts_first_audio", time.Since(started), "provider", a.Entry.Provider)
					c.trace("tts first audio", "turn", turn, "seq", seq, "ms", time.Since(started).Milliseconds())
				}
				if key != "" {
					frames = append(frames, append([]int16(nil), frame...))
				}
				return put(outFrame{pcm: frame, dead: dead})
			})
		if err != nil && sctx.Err() != nil && ctx.Err() == nil {
			err = &providers.Error{Provider: a.Entry.Provider, Kind: providers.Timeout, Partial: heard, Err: errors.New("speech stalled")}
		}
		outcome := "ok"
		if err != nil {
			if ctx.Err() == nil {
				c.d.Log.Warn("tts failed", "session", c.p.SessionID, "turn", turn, "seq", seq, "provider", a.Entry.Provider, "attempt", a.N, "partial", providers.IsPartial(err), "err", err.Error())
			}
			outcome = "failed"
			if providers.KindOf(err) == providers.Canceled {
				outcome = "interrupted"
			}
			if providers.IsPartial(err) {
				dead.Store(true)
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
		return err
	}
	c.trace("tts done", "turn", turn, "seq", seq, "chars", len([]rune(text)), "ms", time.Since(started).Milliseconds(), "voice", a.Entry.Voice)
	if key != "" && key == phraseKey(lang, a.Entry.Provider, a.Entry.Model, a.Entry.Voice, text) {
		c.d.Greetings.Store(key, frames)
	}
	return put(outFrame{end: true})
}

func (c *Call) emit(ctx context.Context, m replyMsg) {
	select {
	case c.replyIn <- m:
	case <-c.ctx.Done():
	}
}

func (c *Call) attemptID(turn int, stage string, a router.Attempt) string {
	return fmt.Sprintf("%s:%d:%d:%s:%s:%d", c.p.SessionID, c.p.Generation, turn, stage, a.Entry.Provider, a.N)
}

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
		return &providers.Error{Provider: a.Entry.Provider, Kind: providers.Canceled, Err: err}
	default:
		c.d.Metrics.Inc("reserve_failed_total", "stage", stage)
		return &providers.Error{Provider: a.Entry.Provider, Kind: providers.BadRequest, Err: err}
	}
}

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
			delete(h.m, k)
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
		ExplicitLanguage: c.explicitLanguage.Load(),
		PolicyVersion:    PolicyVersion, RouteVersion: c.p.Routes.Version,
		History: append([]llm.Message(nil), c.history...), Operations: append([]session.Operation(nil), c.ops...),
		LastOptions: c.options,
	}
	go func() {
		ctx, cancel := context.WithTimeout(c.ctx, 3*time.Second)
		defer cancel()
		ok, err := c.d.Store.Save(ctx, st, resumeTTL)
		if err != nil || !ok {
			c.d.Metrics.Inc("checkpoint_skipped_total")
			return
		}
		// A refusal can just mean a newer checkpoint arrived first; keepLease and every reserve and tool call detect a lost lease.
		if c.d.Control.Checkpoint(ctx, c.p.SessionID, c.p.Generation, st.Seq) != nil {
			c.d.Metrics.Inc("checkpoint_skipped_total")
		}
	}()
}

func (c *Call) restore() {
	if c.p.Generation == 1 && c.p.CheckpointSeq == 0 {
		c.history = earlierHistory(c.p.Turns)
		c.speakPhrase(safety.Greeting)
		return
	}
	ctx, cancel := context.WithTimeout(c.ctx, 2*time.Second)
	st, err := c.d.Store.Load(ctx, c.p.SessionID)
	cancel()
	if err != nil || st.Seq < c.p.CheckpointSeq || c.p.Routes.Routes[st.Language] == nil {
		c.cpSeq = c.p.CheckpointSeq
		if c.history = earlierHistory(c.p.Turns); len(c.history) > 0 {
			c.send(map[string]any{"type": "resumed", "fresh": false})
			c.speakAbout("The call dropped and has reconnected. The recent conversation was kept, but any booking offer in it has expired. Apologise briefly and carry on.")
			return
		}
		c.send(map[string]any{"type": "resumed", "fresh": true})
		c.speakAbout("The call dropped and reconnected, but the earlier conversation was lost. Apologise briefly and ask what they would like to do.")
		return
	}
	c.language.Store(&st.Language)
	c.explicitLanguage.Store(st.ExplicitLanguage)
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
