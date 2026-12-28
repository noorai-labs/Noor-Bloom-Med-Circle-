package pipeline

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
)

// stuckTTS hangs without an error on its second sentence, as Deepgram did on 28 December 2026.
type stuckTTS struct {
	tts.Mock
	calls  atomic.Int32
	frames int
}

func (s *stuckTTS) Synthesize(ctx context.Context, req tts.Request, emit func([]int16) error) (int64, error) {
	if s.calls.Add(1) != 2 {
		return s.Mock.Synthesize(ctx, req, emit)
	}
	for range s.frames {
		if err := emit(make([]int16, tts.FrameSamples)); err != nil {
			return 0, err
		}
	}
	<-ctx.Done()
	return 0, providers.Wrap("mock", ctx, ctx.Err())
}

func TestStalledSpeechIsRetried(t *testing.T) {
	for name, frames := range map[string]int{"before any audio": 0, "in the middle": 10} {
		t.Run(name, func(t *testing.T) {
			stuck := &stuckTTS{frames: frames}
			testSetup = func(d *Deps, p *Params) {
				d.Greetings = nil
				d.Providers.TTS = map[string]tts.Provider{"mock": stuck}
				policy := p.Routes.Policy[router.TTS]
				policy.TimeoutMs = 200
				policy.MaxRetries = 1
				p.Routes.Policy[router.TTS] = policy
			}
			defer func() { testSetup = nil }()
			e := newEnv(t, []string{"hello there"}, &fakeControl{}, 20_000)
			i := e.quiet(0)
			e.say(300 * time.Millisecond)
			e.wait(i, 4*time.Second, typ("segment_end"))
			if n := stuck.calls.Load(); n < 3 {
				t.Fatalf("the stalled sentence was not tried again: %d calls", n)
			}
		})
	}
}
