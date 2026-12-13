//go:build onnx

package denoise

import (
	"path/filepath"

	ort "github.com/yalue/onnxruntime_go"
)

// Hush runs the three networks through ONNX Runtime. The ORT environment is the one
// the Silero VAD already initialized; create the VAD first.
type Hush struct {
	enc, erbDec, dfDec *ort.DynamicAdvancedSession
	strength           float32
}

func NewHush(dir string, strength float32) (*Hush, error) {
	opts, err := ort.NewSessionOptions()
	if err != nil {
		return nil, err
	}
	defer opts.Destroy()
	_ = opts.SetIntraOpNumThreads(1) // one tiny run per 10 ms per call: avoid thread pools
	_ = opts.SetInterOpNumThreads(1)
	open := func(name string, in, out []string) (*ort.DynamicAdvancedSession, error) {
		return ort.NewDynamicAdvancedSession(filepath.Join(dir, name), in, out, opts)
	}
	h := &Hush{strength: strength}
	if h.enc, err = open("enc.onnx", []string{"feat_erb", "feat_spec", "h_enc_in"}, []string{"e0", "e1", "e2", "e3", "emb", "c0", "lsnr", "h_enc_out"}); err != nil {
		return nil, err
	}
	if h.erbDec, err = open("erb_dec.onnx", []string{"emb", "e3", "e2", "e1", "e0", "h_erb_dec_in"}, []string{"m", "h_erb_dec_out"}); err != nil {
		return nil, err
	}
	if h.dfDec, err = open("df_dec.onnx", []string{"emb", "c0", "h_df_dec_in"}, []string{"coefs", "h_df_dec_out"}); err != nil {
		return nil, err
	}
	return h, nil
}

func (h *Hush) Name() string { return "hush" }

func (h *Hush) New() (Model, error) { return newSession(h, h.strength), nil }

func (h *Hush) run(featErb, featSpec []float32, st *netState) ([]float32, []float32, error) {
	var vals []ort.Value
	defer func() {
		for _, v := range vals {
			if v != nil {
				v.Destroy()
			}
		}
	}()
	tensor := func(data []float32, shape ...int64) (ort.Value, error) {
		t, err := ort.NewTensor(ort.NewShape(shape...), data)
		if err == nil {
			vals = append(vals, t)
		}
		return t, err
	}
	fe, err := tensor(featErb, 1, 1, 1, nbErb)
	if err != nil {
		return nil, nil, err
	}
	fs, err := tensor(featSpec, 1, 2, 1, nbDf)
	if err != nil {
		return nil, nil, err
	}
	he, err := tensor(st.enc, 1, 1, hidden)
	if err != nil {
		return nil, nil, err
	}
	enc := make([]ort.Value, 8) // e0 e1 e2 e3 emb c0 lsnr h
	err = h.enc.Run([]ort.Value{fe, fs, he}, enc)
	vals = append(vals, enc...)
	if err != nil {
		return nil, nil, err
	}
	hr, err := tensor(st.erbDec, 1, 1, hidden)
	if err != nil {
		return nil, nil, err
	}
	erb := make([]ort.Value, 2)
	err = h.erbDec.Run([]ort.Value{enc[4], enc[3], enc[2], enc[1], enc[0], hr}, erb)
	vals = append(vals, erb...)
	if err != nil {
		return nil, nil, err
	}
	hd, err := tensor(st.dfDec, 3, 1, hidden)
	if err != nil {
		return nil, nil, err
	}
	df := make([]ort.Value, 2)
	err = h.dfDec.Run([]ort.Value{enc[4], enc[5], hd}, df)
	vals = append(vals, df...)
	if err != nil {
		return nil, nil, err
	}
	data := func(v ort.Value) []float32 { return v.(*ort.Tensor[float32]).GetData() }
	copy(st.enc, data(enc[7]))
	copy(st.erbDec, data(erb[1]))
	copy(st.dfDec, data(df[1]))
	// Copy out: the tensors are destroyed on return.
	return append([]float32(nil), data(erb[0])...), append([]float32(nil), data(df[0])...), nil
}

const HushAvailable = true
