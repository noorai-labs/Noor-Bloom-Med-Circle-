package audio

import "testing"

func TestDownsampleFrameLength(t *testing.T) {
	d := NewDownsampler()
	for i := 0; i < 5; i++ {
		if n := len(d.Process(make([]int16, InFrame), nil)); n != PipelineFrame {
			t.Fatalf("frame %d: got %d samples, want %d", i, n, PipelineFrame)
		}
	}
}

func TestAccumulatorWindows(t *testing.T) {
	var a Accumulator
	total := 0
	for i := 0; i < 8; i++ { // 8*320 = 2560 = 5*512
		for _, w := range a.Push(make([]float32, PipelineFrame)) {
			if len(w) != SileroWindow {
				t.Fatalf("window len %d", len(w))
			}
			total++
		}
	}
	if total != 5 {
		t.Fatalf("got %d windows, want 5", total)
	}
}
