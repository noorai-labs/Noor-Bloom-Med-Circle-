package asr

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

// Mock is a deterministic recognizer for tests and the pipeline load test. Each
// Finalize returns the next scripted phrase. It never claims to understand audio.
type Mock struct {
	mu       sync.Mutex
	Script   []string
	next     int
	Latency  time.Duration // delay before a final result
	FailOpen int           // fail the next N Open calls with a server error
	Kind     providers.Kind
	Opens    int
}

func (m *Mock) Name() string { return "mock" }

func (m *Mock) Open(ctx context.Context, language, model string) (Stream, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.Opens++
	if m.FailOpen > 0 {
		m.FailOpen--
		k := m.Kind
		if k == providers.Unknown {
			k = providers.Server
		}
		return nil, &providers.Error{Provider: "mock", Kind: k, Err: errors.New("injected failure")}
	}
	return &mockStream{m: m, ctx: ctx, results: make(chan Result, 8)}, nil
}

func (m *Mock) Probe(ctx context.Context, language, model string) error { return nil }

func (m *Mock) phrase() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.Script) == 0 {
		return "hello"
	}
	p := m.Script[m.next%len(m.Script)]
	m.next++
	return p
}

type mockStream struct {
	m       *Mock
	ctx     context.Context
	results chan Result
	mu      sync.Mutex
	sentMs  int64
	pending bool // audio since last Finalize
	closed  bool
}

func (s *mockStream) Send(pcm []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return errors.New("closed")
	}
	s.sentMs += int64(len(pcm)) / 32
	s.pending = true
	return nil
}

func (s *mockStream) Finalize() error {
	s.mu.Lock()
	if !s.pending || s.closed {
		s.mu.Unlock()
		return nil
	}
	s.pending = false
	s.mu.Unlock()
	text := s.m.phrase()
	go func() {
		select {
		case <-time.After(s.m.Latency):
		case <-s.ctx.Done():
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if !s.closed {
			s.results <- Result{Text: text, Final: true}
		}
	}()
	return nil
}

func (s *mockStream) Results() <-chan Result { return s.results }

func (s *mockStream) Close() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.closed {
		s.closed = true
		close(s.results)
	}
	return s.sentMs, nil
}
