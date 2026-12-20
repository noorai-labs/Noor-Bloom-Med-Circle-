package denoise

import (
	"math"
	"slices"
	"testing"
)

func TestErbWidthsMatchLibdf(t *testing.T) {
	want := []int{2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 6, 7, 7, 8, 8, 10, 12, 12, 14, 16, 18}
	if !slices.Equal(erbWidths, want) {
		t.Fatal(erbWidths)
	}
}

// passNets keeps every bin: unit ERB gains and a deep filter that selects the current frame.
type passNets struct{}

func (passNets) run(_, _ []float32, _ *netState) ([]float32, []float32, error) {
	m := make([]float32, nbErb)
	for i := range m {
		m[i] = 1
	}
	c := make([]float32, nbDf*2*dfOrder)
	for f := range nbDf {
		c[f*2*dfOrder+2*(dfOrder-1)] = 1
	}
	return m, c, nil
}

// With pass-through networks the STFT round trip must rebuild the input, one hop late.
func TestRoundTripIsOneHopDelay(t *testing.T) {
	in := make([]float32, 20*Hop)
	for i := range in {
		in[i] = float32(0.3*math.Sin(float64(i)*0.07) + 0.1*math.Sin(float64(i)*1.3))
	}
	out := newSession(passNets{}, 1).Process(in)
	for i := 2 * Hop; i < len(in); i++ {
		if d := math.Abs(float64(out[i] - in[i-Hop])); d > 1e-4 {
			t.Fatalf("sample %d: got %f want %f", i, out[i], in[i-Hop])
		}
	}
}
