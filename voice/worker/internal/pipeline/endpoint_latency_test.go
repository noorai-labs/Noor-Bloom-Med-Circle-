package pipeline

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
)

func TestEndpointInterruptionTiming(t *testing.T) {
	for _, confirmed := range []bool{false, true} {
		name := "unconfirmed command waits for playback"
		if confirmed {
			name = "confirmed command interrupts playback"
		}
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			now := time.Now()
			tr := &fakeTransport{}
			c := &Call{
				ctx: ctx, p: Params{Routes: routes(t, 0), DeadlineMs: now.Add(time.Minute).UnixMilli()}, t: tr,
				d: Deps{
					Control: &fakeControl{}, Router: router.New(), Metrics: observability.NewMetrics(),
					Log:       slog.New(slog.NewTextHandler(io.Discard, nil)),
					Providers: Providers{TTS: map[string]tts.Provider{"mock": &tts.Mock{}}},
				},
				turn: vad.NewTurn(vad.DefaultTurnConfig()), out: newPump(nil, nil, nil),
				replyIn: make(chan replyMsg, 8), turnEndAt: make(map[int]time.Time),
				sealed: true, bargePending: true, lastFinal: confirmed,
				speechEnd: now.Add(-470 * time.Millisecond), finals: []string{"Please talk in Telugu"},
				finalizeAt: now.Add(-220 * time.Millisecond),
			}
			english := "en-IN"
			c.language.Store(&english)
			c.out.talking.Store(true)
			c.endTurn(now, "silence")

			if confirmed {
				if c.lang() != "te-IN" || c.held != "" || c.out.epoch.Load() != 1 {
					t.Fatal("confirmed command did not take priority over playback")
				}
				return
			}
			if c.lang() != "en-IN" || !c.heldAt.Equal(now) || !c.heldSpeechEnd.Equal(now.Add(-470*time.Millisecond)) ||
				c.held == "" || c.out.epoch.Load() != 0 {
				t.Fatal("unconfirmed command interrupted playback or used speech end as its hold start")
			}
			c.replyDone = true
			c.out.talking.Store(false)
			c.onTick(now.Add(2208 * time.Millisecond))
			if c.lang() != "te-IN" || c.held != "" || !c.turnEndAt[c.replyTurn].Equal(now.Add(-470*time.Millisecond)) {
				t.Fatal("held command was lost or first-audio timing did not retain the original speech end")
			}
			if got := c.d.Metrics.Quantile("end_of_turn", 0.5, "lang", "en-IN"); got != 470 {
				t.Fatalf("endpoint was %.1f ms, want 470 ms independently of the 2208 ms hold", got)
			}
		})
	}
}

func TestEndpointLanguageSwitchEndSilence(t *testing.T) {
	for _, tc := range []struct {
		text       string
		wantSwitch bool
	}{
		{"Speak Tamil from now on", true},
		{"Speak Kannada from now on", false}, // No Kannada route.
		{"My appointment is on", false},
		{"Speak Tamil and book an appointment on", false},
	} {
		t.Run(tc.text, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			cfg := vad.DefaultTurnConfig()
			r := routes(t, 0)
			r.Routes["ta-IN"] = r.Routes["te-IN"]
			lastVoice := time.Now()
			c := &Call{
				ctx: ctx, p: Params{Routes: r, DeadlineMs: lastVoice.Add(time.Minute).UnixMilli()}, t: &fakeTransport{},
				d: Deps{
					Turn: cfg, Control: &fakeControl{}, Router: router.New(), Metrics: observability.NewMetrics(),
					Log:       slog.New(slog.NewTextHandler(io.Discard, nil)),
					Providers: Providers{TTS: map[string]tts.Provider{"mock": &tts.Mock{}}},
				},
				turn: vad.NewTurn(cfg), out: newPump(nil, nil, nil), sealed: true,
				replyIn: make(chan replyMsg, 8), turnEndAt: make(map[int]time.Time),
				stream: &flushRecorder{}, finals: []string{tc.text}, lastFinal: true,
			}
			english := "en-IN"
			c.language.Store(&english)
			c.turn.Observe(1, 1, lastVoice.Add(-cfg.MinSpeech))
			c.turn.Observe(1, 1, lastVoice)
			c.turn.Observe(0, 0, lastVoice.Add(time.Millisecond))
			c.checkTurnEnd(lastVoice.Add(finalizeAfter))
			end := lastVoice.Add(cfg.EndSilence)
			if c.lastFinal || !c.turn.InTurn() {
				t.Fatal("pre-flush final ended the turn")
			}
			c.lastFinal = true
			c.checkTurnEnd(end.Add(-time.Millisecond))
			if !c.turn.InTurn() {
				t.Fatal("ended before EndSilence")
			}
			c.lastFinal = false
			c.checkTurnEnd(end)
			if !c.turn.InTurn() {
				t.Fatal("ended without a confirmed final")
			}
			c.lastFinal = true
			c.checkTurnEnd(end)
			if c.turn.InTurn() == tc.wantSwitch || (c.lang() == "ta-IN") != tc.wantSwitch {
				t.Fatalf("at EndSilence: inTurn=%v language=%s", c.turn.InTurn(), c.lang())
			}
		})
	}
}

func TestEndpointRepeatedHeldInterruptions(t *testing.T) {
	now := time.Now()
	c := &Call{
		turn: vad.NewTurn(vad.DefaultTurnConfig()),
		d:    Deps{Metrics: observability.NewMetrics(), Log: slog.New(slog.NewTextHandler(io.Discard, nil))},
	}
	english := "en-IN"
	c.language.Store(&english)
	for i, text := range []string{"First thought.", "Second thought."} {
		accepted := now.Add(time.Duration(i) * time.Second)
		c.bargePending, c.lastFinal = true, true
		c.speechEnd, c.finals = accepted.Add(-470*time.Millisecond), []string{text}
		c.endTurn(accepted, "silence")
	}
	if c.held != "First thought. Second thought." || !c.heldAt.Equal(now) ||
		!c.heldSpeechEnd.Equal(now.Add(-470*time.Millisecond)) {
		t.Fatal("repeated interruption lost earlier words or timing")
	}
}

func TestEndpointEmptyFinalAndResumedSpeech(t *testing.T) {
	for _, partial := range []string{"", "unfinished words"} {
		t.Run("partial="+partial, func(t *testing.T) {
			cfg := vad.DefaultTurnConfig()
			now := time.Now()
			lastVoice := now.Add(-500 * time.Millisecond)
			stream := &flushRecorder{}
			c := &Call{
				turn: vad.NewTurn(cfg), stream: stream, bargePending: true,
				d: Deps{
					Interrupt: vad.InterruptConfig{MinWords: 10},
					Metrics:   observability.NewMetrics(), Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
				},
				finals: []string{"I have a fever."}, lastFinal: true, interim: partial,
			}
			english := "en-IN"
			c.language.Store(&english)
			c.turn.Observe(1, 1, lastVoice.Add(-cfg.MinSpeech))
			c.turn.Observe(1, 1, lastVoice)
			c.turn.Observe(0, 0, lastVoice.Add(time.Millisecond))
			c.checkTurnEnd(now)
			c.onASR(asrMsg{stream: stream, res: asr.Result{Final: true}})
			if partial == "" {
				if c.turn.InTurn() || c.held != "I have a fever." {
					t.Fatal("empty flush result did not release the already-final words")
				}
				return
			}
			if !c.turn.InTurn() || c.interim != partial {
				t.Fatal("empty final consumed the pending partial")
			}
			c.turn.Observe(1, 1, now.Add(time.Millisecond))
			c.checkTurnEnd(now.Add(time.Millisecond))
			if !c.finalizeAt.IsZero() || !c.speechEnd.IsZero() || !c.turn.InTurn() {
				t.Fatal("resumed speech retained the earlier endpoint")
			}
		})
	}
}
