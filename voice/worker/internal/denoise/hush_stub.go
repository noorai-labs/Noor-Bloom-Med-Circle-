//go:build !onnx

package denoise

import "errors"

type Hush struct{}

func NewHush(string, float32) (*Hush, error) { return nil, errors.New("built without onnx") }
func (*Hush) Name() string                   { return "hush" }
func (*Hush) New() (Model, error)            { return nil, errors.New("built without onnx") }

const HushAvailable = false
