// Package tts defines streaming speech synthesis and its adapters. Output is
// 48 kHz mono 16-bit PCM in 20 ms frames, ready for the Opus encoder.
package tts

import "context"

const FrameSamples = 960 // 20 ms at 48 kHz

type Request struct {
	Text     string
	Language string
	Model    string
	Voice    string
}

type Provider interface {
	Name() string
	// Synthesize calls emit with whole 20 ms frames. emit returning an error stops it.
	// It returns billable characters.
	Synthesize(ctx context.Context, req Request, emit func(frame []int16) error) (int64, error)
	Probe(ctx context.Context, model, voice, language string) error
}
