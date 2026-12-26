package asr

import (
	"context"
	"time"
)

type Result struct {
	Text  string
	Final bool
}

type Stream interface {
	Send(pcm []byte) error
	Finalize() error
	Results() <-chan Result
	Close() (billedMs int64, err error)
}

type Provider interface {
	Name() string
	Open(ctx context.Context, language, model string) (Stream, error)
	Probe(ctx context.Context, language, model string) error
}

type timedStream struct {
	Stream
	cancel context.CancelFunc
}

func (s *timedStream) Close() (int64, error) {
	defer s.cancel()
	return s.Stream.Close()
}

func OpenWithTimeout(ctx context.Context, provider Provider, language, model string, timeout time.Duration) (Stream, error) {
	streamCtx, cancel := context.WithCancel(ctx)
	timer := time.AfterFunc(timeout, cancel)
	stream, err := provider.Open(streamCtx, language, model)
	if !timer.Stop() {
		cancel()
		if stream != nil {
			_, _ = stream.Close()
		}
		return nil, context.DeadlineExceeded
	}
	if err != nil {
		cancel()
		return nil, err
	}
	return &timedStream{Stream: stream, cancel: cancel}, nil
}
