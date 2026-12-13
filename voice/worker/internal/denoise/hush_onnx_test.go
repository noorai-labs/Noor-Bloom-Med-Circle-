//go:build onnx

package denoise

import (
	"encoding/binary"
	"math"
	"os"
	"path/filepath"
	"testing"

	ort "github.com/yalue/onnxruntime_go"
)

func readF32(t *testing.T, p string) []float32 {
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	out := make([]float32, len(b)/4)
	for i := range out {
		out[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
	}
	return out
}

// TestParityWithReference compares against the Python reference (livekit-plugins-hush)
// on the same audio. Opt-in: HUSH_PARITY_DIR holds in.f32 and ref.f32 (16 kHz mono
// float32, strength 1), HUSH_MODEL_DIR the models, ONNXRUNTIME_LIB the runtime.
func TestParityWithReference(t *testing.T) {
	dir := os.Getenv("HUSH_PARITY_DIR")
	if dir == "" {
		t.Skip("HUSH_PARITY_DIR not set")
	}
	ort.SetSharedLibraryPath(os.Getenv("ONNXRUNTIME_LIB"))
	if err := ort.InitializeEnvironment(); err != nil {
		t.Fatal(err)
	}
	h, err := NewHush(os.Getenv("HUSH_MODEL_DIR"), 1)
	if err != nil {
		t.Fatal(err)
	}
	in, ref := readF32(t, filepath.Join(dir, "in.f32")), readF32(t, filepath.Join(dir, "ref.f32"))
	m, _ := h.New()
	got := m.Process(in)
	var sig, diff, inE, outE float64
	for i := range min(len(got), len(ref)) {
		d := float64(got[i] - ref[i])
		sig, diff = sig+float64(ref[i])*float64(ref[i]), diff+d*d
		inE, outE = inE+float64(in[i])*float64(in[i]), outE+float64(got[i])*float64(got[i])
	}
	snr := 10 * math.Log10(sig/max(diff, 1e-20))
	t.Logf("parity SNR %.1f dB; output/input energy %.1f dB", snr, 10*math.Log10(outE/inE))
	if snr < 40 {
		t.Fatalf("output differs from reference: SNR %.1f dB", snr)
	}
}
