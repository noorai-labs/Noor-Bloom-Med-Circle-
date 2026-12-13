package tts

import (
	"context"
	"errors"
	"math"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

// Mock synthesizes a quiet tone, 40 ms per character, in real time. Deterministic.
type Mock struct {
	mu         sync.Mutex
	FirstAudio time.Duration
	Realtime   bool // pace frames at 20 ms like a real stream
	FailNext   int
	Texts      []string
}

func (m *Mock) Name() string { return "mock" }

func (m *Mock) Probe(ctx context.Context, model, voice, language string) error { return nil }

func (m *Mock) Synthesize(ctx context.Context, req Request, emit func([]int16) error) (int64, error) {
	m.mu.Lock()
	m.Texts = append(m.Texts, req.Text)
	fail := m.FailNext > 0
	if fail {
		m.FailNext--
	}
	m.mu.Unlock()
	chars := int64(utf8.RuneCountInString(req.Text))
	if fail {
		return 0, &providers.Error{Provider: "mock", Kind: providers.Server, Err: errors.New("injected failure")}
	}
	select {
	case <-time.After(m.FirstAudio):
	case <-ctx.Done():
		return 0, providers.Wrap("mock", ctx, ctx.Err())
	}
	frames := int(chars) * 2
	for f := 0; f < frames; f++ {
		frame := make([]int16, FrameSamples)
		for i := range frame {
			frame[i] = int16(1000 * math.Sin(2*math.Pi*220*float64(f*FrameSamples+i)/48000))
		}
		if err := emit(frame); err != nil {
			return chars, err
		}
		if m.Realtime {
			select {
			case <-time.After(20 * time.Millisecond):
			case <-ctx.Done():
				return chars, providers.Wrap("mock", ctx, ctx.Err())
			}
		}
	}
	return chars, nil
}
