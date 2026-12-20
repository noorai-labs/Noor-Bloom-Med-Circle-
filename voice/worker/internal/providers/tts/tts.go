package tts

import "context"

const FrameSamples = 960

type Request struct {
	Text     string
	Language string
	Model    string
	Voice    string
}

type Provider interface {
	Name() string
	Synthesize(ctx context.Context, req Request, emit func(frame []int16) error) (int64, error)
	Probe(ctx context.Context, model, voice, language string) error
}
