package pipeline

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
)

type localeSwitchControl struct {
	fakeControl
	switchLocale func()
}

func (f *localeSwitchControl) Reserve(context.Context, control.Reservation) error {
	f.switchLocale()
	return nil
}

type requestRecorder struct {
	tts.Mock
	request tts.Request
}

func (r *requestRecorder) Synthesize(_ context.Context, req tts.Request, _ func([]int16) error) (int64, error) {
	r.request = req
	return 1, nil
}

func TestSayKeepsLocaleSelectedBeforeReservation(t *testing.T) {
	ctx := context.Background()
	config := routes(t, 0)
	config.Routes["hi-IN"][router.TTS][0].Voice = "flux-shreya-hi"
	recorder := &requestRecorder{}
	c := &Call{
		ctx:     ctx,
		p:       Params{Routes: config},
		t:       &fakeTransport{},
		out:     newPump(nil, nil, nil),
		replyIn: make(chan replyMsg, 1),
		d: Deps{
			Router:    router.New(),
			Providers: Providers{TTS: map[string]tts.Provider{"mock": recorder}},
			Log:       slog.New(slog.NewTextHandler(io.Discard, nil)),
		},
	}
	hindi, english := "hi-IN", "en-IN"
	c.language.Store(&hindi)
	c.d.Control = &localeSwitchControl{switchLocale: func() { c.language.Store(&english) }}

	if !c.say(ctx, 1, 1, "नमस्ते।", sayFixed) {
		t.Fatal("synthesis failed")
	}
	if req := recorder.request; req.Language != hindi || req.Voice != "flux-shreya-hi" {
		t.Fatalf("synthesized with language %q and voice %q", req.Language, req.Voice)
	}
	if c.lang() != english {
		t.Fatalf("language switch did not take effect: %s", c.lang())
	}
}

type flushRecorder struct {
	asr.Stream
	flushes int
}

func (s *flushRecorder) Finalize() error {
	s.flushes++
	return nil
}

func (*flushRecorder) Close() (int64, error) { return 0, nil }

func TestASRWaitsForTailAfterAnEarlierFinal(t *testing.T) {
	for _, tc := range []struct {
		name string
		tail string
		want string
	}{
		{"delayed final", "It started yesterday.", "I have a fever. It started yesterday."},
		{"flush deadline", "", "I have a fever."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			turnConfig := vad.DefaultTurnConfig()
			turnConfig.MaxSilence = 10 * time.Second
			stream := &flushRecorder{}
			c := &Call{
				turn:         vad.NewTurn(turnConfig),
				stream:       stream,
				bargePending: true,
				d: Deps{
					Interrupt: vad.InterruptConfig{MinWords: 10},
					Metrics:   observability.NewMetrics(),
					Log:       slog.New(slog.NewTextHandler(io.Discard, nil)),
				},
			}
			lang := "en-IN"
			c.language.Store(&lang)
			now := time.Now()
			lastVoice := now.Add(-turnConfig.EndSilence - time.Millisecond)
			c.turn.Observe(1, 1, lastVoice.Add(-turnConfig.MinSpeech))
			c.turn.Observe(1, 1, lastVoice)
			c.onASR(asrMsg{stream: stream, res: asr.Result{Text: "I have a fever.", Final: true}})
			c.turn.Observe(0, 0, lastVoice.Add(time.Millisecond))

			c.checkTurnEnd(now)
			c.checkTurnEnd(now.Add(50 * time.Millisecond))
			if stream.flushes != 1 || !c.turn.InTurn() {
				t.Fatalf("after flush: flushes=%d, in turn=%v", stream.flushes, c.turn.InTurn())
			}
			if tc.tail != "" {
				c.onASR(asrMsg{stream: stream, res: asr.Result{Text: tc.tail, Final: true}})
			} else {
				c.checkTurnEnd(now.Add(finalWait - time.Millisecond))
				if !c.turn.InTurn() {
					t.Fatal("turn ended before the flush deadline")
				}
				c.checkTurnEnd(now.Add(finalWait))
			}
			if c.turn.InTurn() || c.held != tc.want {
				t.Fatalf("after flush completion: in turn=%v, transcript=%q, want %q", c.turn.InTurn(), c.held, tc.want)
			}
		})
	}
}
