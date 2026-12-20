// Package asr defines streaming speech recognition and its adapters.
package asr

import "context"

// Result is one recognition update. Final text never changes; interim text may.
type Result struct {
	Text  string
	Final bool
}

// Stream receives 16 kHz mono little-endian PCM for one caller turn.
type Stream interface {
	Send(pcm []byte) error
	// Finalize asks the recognizer to flush a final result for audio sent so far.
	Finalize() error
	Results() <-chan Result
	// Close ends the stream and returns billable audio milliseconds.
	Close() (billedMs int64, err error)
}

type Provider interface {
	Name() string
	Open(ctx context.Context, language, model string) (Stream, error)
	// Probe runs a tiny synthetic request for half-open circuit checks.
	Probe(ctx context.Context, language, model string) error
}
