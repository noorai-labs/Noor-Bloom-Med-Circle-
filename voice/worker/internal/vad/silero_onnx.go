//go:build onnx

package vad

import (
	"errors"
	"sync"

	ort "github.com/yalue/onnxruntime_go"
)

// Silero v5 via ONNX Runtime. The network is shared by every call in the process;
// recurrent state and the 64-sample context are per call, as in the reference wrapper.
type Silero struct {
	session *ort.DynamicAdvancedSession
}

const contextSize = 64

var initOnce sync.Once
var initErr error

func NewSilero(libPath, modelPath string) (*Silero, error) {
	initOnce.Do(func() {
		ort.SetSharedLibraryPath(libPath)
		initErr = ort.InitializeEnvironment()
	})
	if initErr != nil {
		return nil, initErr
	}
	opts, err := ort.NewSessionOptions()
	if err != nil {
		return nil, err
	}
	defer opts.Destroy()
	_ = opts.SetIntraOpNumThreads(1) // many small calls: avoid thread oversubscription
	_ = opts.SetInterOpNumThreads(1)
	s, err := ort.NewDynamicAdvancedSession(modelPath, []string{"input", "state", "sr"}, []string{"output", "stateN"}, opts)
	if err != nil {
		return nil, err
	}
	return &Silero{session: s}, nil
}

func (s *Silero) Name() string { return "silero-v5" }

func (s *Silero) New() (Model, error) {
	return &sileroModel{s: s, state: make([]float32, 2*1*128), ctx: make([]float32, contextSize)}, nil
}

type sileroModel struct {
	s     *Silero
	state []float32
	ctx   []float32
}

func (m *sileroModel) Prob(window []float32) (float32, error) {
	if len(window) != 512 {
		return 0, errors.New("silero needs 512 samples at 16 kHz")
	}
	x := make([]float32, 0, contextSize+512)
	x = append(append(x, m.ctx...), window...)
	in, err := ort.NewTensor(ort.NewShape(1, int64(len(x))), x)
	if err != nil {
		return 0, err
	}
	defer in.Destroy()
	st, err := ort.NewTensor(ort.NewShape(2, 1, 128), m.state)
	if err != nil {
		return 0, err
	}
	defer st.Destroy()
	sr, err := ort.NewScalar(int64(16000))
	if err != nil {
		return 0, err
	}
	defer sr.Destroy()
	outputs := []ort.Value{nil, nil}
	if err := m.s.session.Run([]ort.Value{in, st, sr}, outputs); err != nil {
		return 0, err
	}
	defer outputs[0].Destroy()
	defer outputs[1].Destroy()
	prob := outputs[0].(*ort.Tensor[float32]).GetData()[0]
	copy(m.state, outputs[1].(*ort.Tensor[float32]).GetData())
	copy(m.ctx, window[512-contextSize:])
	return prob, nil
}

func (m *sileroModel) Reset() {
	clear(m.state)
	clear(m.ctx)
}

func (m *sileroModel) Close() {}

const SileroAvailable = true
