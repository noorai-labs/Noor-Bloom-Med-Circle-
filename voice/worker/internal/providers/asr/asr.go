package asr

import "context"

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
