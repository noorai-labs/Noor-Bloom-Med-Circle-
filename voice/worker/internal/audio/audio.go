package audio

import (
	"errors"
	"math"
)

const (
	InRate        = 48000
	PipelineRate  = 16000
	FrameMs       = 20
	InFrame       = InRate * FrameMs / 1000
	PipelineFrame = PipelineRate * FrameMs / 1000
	SileroWindow  = 512
)

var ErrNoCodec = errors.New("opus codec not compiled in: build with -tags opus")

type Decoder interface {
	Decode(packet []byte, pcm []int16) (int, error)
}

type Encoder interface {
	Encode(pcm []int16, out []byte) (int, error)
}

type Downsampler struct {
	taps    []float32
	history []float32
}

func NewDownsampler() *Downsampler {
	const n = 31
	taps := make([]float32, n)
	cutoff := 7200.0 / InRate
	var sum float64
	for i := range taps {
		m := float64(i - n/2)
		sinc := 2 * cutoff
		if m != 0 {
			sinc = math.Sin(2*math.Pi*cutoff*m) / (math.Pi * m)
		}
		w := 0.54 - 0.46*math.Cos(2*math.Pi*float64(i)/float64(n-1))
		taps[i] = float32(sinc * w)
		sum += sinc * w
	}
	for i := range taps {
		taps[i] /= float32(sum)
	}
	return &Downsampler{taps: taps, history: make([]float32, n-1)}
}

func (d *Downsampler) Process(in []int16, out []float32) []float32 {
	n := len(d.taps)
	buf := make([]float32, len(d.history)+len(in))
	copy(buf, d.history)
	for i, s := range in {
		buf[len(d.history)+i] = float32(s) / 32768
	}
	for i := 0; i+n <= len(buf); i += 3 {
		var acc float32
		for j, t := range d.taps {
			acc += buf[i+j] * t
		}
		out = append(out, acc)
	}
	consumed := ((len(buf) - n + 1 + 2) / 3) * 3
	if consumed < 0 {
		consumed = 0
	}
	d.history = append(d.history[:0], buf[consumed:]...)
	return out
}

type Accumulator struct {
	buf []float32
}

func (a *Accumulator) Push(samples []float32) [][]float32 {
	a.buf = append(a.buf, samples...)
	var out [][]float32
	for len(a.buf) >= SileroWindow {
		w := make([]float32, SileroWindow)
		copy(w, a.buf[:SileroWindow])
		out = append(out, w)
		a.buf = a.buf[SileroWindow:]
	}
	if cap(a.buf) > 4*SileroWindow {
		a.buf = append([]float32(nil), a.buf...)
	}
	return out
}

func (a *Accumulator) Reset() { a.buf = a.buf[:0] }

func ToPCM16(samples []float32, out []byte) []byte {
	for _, s := range samples {
		if s > 1 {
			s = 1
		} else if s < -1 {
			s = -1
		}
		v := int16(s * 32767)
		out = append(out, byte(v), byte(v>>8))
	}
	return out
}

func RMS(samples []float32) float64 {
	if len(samples) == 0 {
		return 0
	}
	var sum float64
	for _, s := range samples {
		sum += float64(s) * float64(s)
	}
	return math.Sqrt(sum / float64(len(samples)))
}
