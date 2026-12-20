//go:build !onnx

package vad

import "errors"

// Built without ONNX Runtime: Silero is unavailable and production refuses to start.
type Silero struct{}

func NewSilero(libPath, modelPath string) (*Silero, error) {
	return nil, errors.New("silero VAD not compiled in: build with -tags onnx")
}
func (s *Silero) Name() string        { return "silero-v5" }
func (s *Silero) New() (Model, error) { return nil, errors.New("silero unavailable") }

const SileroAvailable = false
