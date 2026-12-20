// Package denoise removes background noise from caller audio before VAD and ASR.
//
// Hush (weya-ai/hush, Apache-2.0) is DeepFilterNet3 trained for voice agents: 16 kHz,
// 10 ms hops, causal, no lookahead. This file is the model-agnostic DSP around its
// three ONNX networks, ported from the numpy reference in arpesenti/livekit-plugins-hush
// (src/livekit/plugins/hush/_hush_model.py and _libdf), which matches libdf 0.5.6.
package denoise

import (
	"math"
)

const (
	Hop     = 160 // samples per 10 ms frame at 16 kHz
	fftSize = 320
	bins    = fftSize/2 + 1
	nbErb   = 32
	nbDf    = 64
	dfOrder = 5
	hidden  = 256
)

// Factory creates per-call models; the networks are shared, the state is not.
type Factory interface {
	New() (Model, error)
	Name() string
}

// Model denoises 16 kHz float audio. Input length must be a multiple of Hop.
type Model interface {
	Process(in []float32) []float32
	Close()
}

// nets runs the three networks for one frame, updating the recurrent state in place.
type nets interface {
	run(featErb []float32, featSpec []float32, st *netState) (mask []float32, coefs []float32, err error)
}

type netState struct {
	enc, erbDec []float32 // [1,1,256]
	dfDec       []float32 // [3,1,256]
}

var (
	window    [fftSize]float32
	cosT      [fftSize]float64
	sinT      [fftSize]float64
	erbWidths = erbBandWidths(16000, fftSize, nbErb, 2)
	binBand   [bins]int // ERB band of each frequency bin
	alpha     = float32(math.Exp(-float64(Hop) / 16000.0))
)

func init() {
	for n := range fftSize {
		s := math.Sin(0.5 * math.Pi * (float64(n) + 0.5) / float64(fftSize/2))
		window[n] = float32(math.Sin(0.5 * math.Pi * s * s))
		cosT[n] = math.Cos(2 * math.Pi * float64(n) / fftSize)
		sinT[n] = math.Sin(2 * math.Pi * float64(n) / fftSize)
	}
	b := 0
	for band, w := range erbWidths {
		for range w {
			binBand[b] = band
			b++
		}
	}
}

// erbBandWidths is libdf's ERB allocation (Glasberg & Moore rate scale).
func erbBandWidths(sr, fft, nb, minFreqs int) []int {
	f2e := func(f float64) float64 { return 9.265 * math.Log(1+f/(24.7*9.265)) }
	e2f := func(n float64) float64 { return 24.7 * 9.265 * (math.Exp(n/9.265) - 1) }
	lo, hi := f2e(0), f2e(float64(sr)/2)
	step := (hi - lo) / float64(nb)
	fw := float64(sr) / float64(fft)
	w := make([]int, nb)
	prev, over, sum := 0, 0, 0
	for i := 1; i <= nb; i++ {
		fb := int(e2f(lo+float64(i)*step)/fw + 0.5)
		n := fb - prev - over
		if n < minFreqs {
			over, n = minFreqs-n, minFreqs
		} else {
			over = 0
		}
		w[i-1], prev = n, fb
	}
	w[nb-1]++
	for _, x := range w {
		sum += x
	}
	if extra := sum - (fft/2 + 1); extra > 0 {
		w[nb-1] -= extra
	}
	return w
}

// session is one call's streaming state.
type session struct {
	n                 nets
	st                netState
	anaMem, synMem    [fftSize - Hop]float32
	erbState, unitSt  []float32
	prev              [dfOrder - 1][nbDf]complex64 // DF history of input spectra, oldest first
	dry               [Hop]float32                 // previous input hop, aligned with the wet output
	strength          float32
	failed            bool
	featErb, featSpec []float32
}

func newSession(n nets, strength float32) *session {
	s := &session{n: n, strength: strength,
		st:       netState{enc: make([]float32, hidden), erbDec: make([]float32, hidden), dfDec: make([]float32, 3*hidden)},
		erbState: make([]float32, nbErb), unitSt: make([]float32, nbDf),
		featErb: make([]float32, nbErb), featSpec: make([]float32, 2*nbDf)}
	for i := range nbErb {
		s.erbState[i] = -60 + float32(i)*(-30)/float32(nbErb-1)
	}
	for i := range nbDf {
		s.unitSt[i] = 0.001 + float32(i)*(0.0001-0.001)/float32(nbDf-1)
	}
	return s
}

func (s *session) Close() {}

// Process denoises whole 10 ms hops. Output lags input by one hop (the STFT delay).
// If the networks fail, audio passes through unchanged rather than dropping the caller.
func (s *session) Process(in []float32) []float32 {
	out := make([]float32, 0, len(in))
	for len(in) >= Hop {
		out = append(out, s.frame(in[:Hop])...)
		in = in[Hop:]
	}
	return out
}

func (s *session) frame(x []float32) []float32 {
	var dry [Hop]float32
	dry, s.dry = s.dry, [Hop]float32(x)
	if s.failed {
		return dry[:]
	}
	// Analysis: window [previous hop | this hop], real DFT scaled by 1/N (libdf wnorm).
	var buf [fftSize]float64
	for i := range fftSize - Hop {
		buf[i] = float64(s.anaMem[i] * window[i])
	}
	for i := range Hop {
		buf[fftSize-Hop+i] = float64(x[i] * window[fftSize-Hop+i])
	}
	copy(s.anaMem[:], x)
	var spec [bins]complex64
	for k := range bins {
		var re, im float64
		for n := range fftSize {
			j := (k * n) % fftSize
			re += buf[n] * cosT[j]
			im -= buf[n] * sinT[j]
		}
		spec[k] = complex(float32(re/fftSize), float32(im/fftSize))
	}

	// Features: ERB band power in dB with running-mean norm; DF bins with running unit norm.
	var power [nbErb]float32
	for k := range bins {
		r, i := real(spec[k]), imag(spec[k])
		power[binBand[k]] += r*r + i*i
	}
	a1 := 1 - alpha
	for b := range nbErb {
		db := 10 * float32(math.Log10(float64(power[b]/float32(erbWidths[b])+1e-10)))
		s.erbState[b] = s.erbState[b]*alpha + db*a1
		s.featErb[b] = (db - s.erbState[b]) / 40
	}
	for k := range nbDf {
		mag := float32(math.Hypot(float64(real(spec[k])), float64(imag(spec[k]))))
		s.unitSt[k] = s.unitSt[k]*alpha + mag*a1
		d := float32(math.Sqrt(float64(s.unitSt[k])))
		s.featSpec[k] = real(spec[k]) / d
		s.featSpec[nbDf+k] = imag(spec[k]) / d
	}

	mask, coefs, err := s.n.run(s.featErb, s.featSpec, &s.st)
	if err != nil {
		s.failed = true
		return dry[:]
	}

	// ERB gains on every bin, then the 5-tap complex deep filter on the low 64 bins.
	var enh [bins]complex64
	for k := range bins {
		enh[k] = spec[k] * complex(mask[binBand[k]], 0)
	}
	for f := range nbDf {
		var y complex64
		for t := range dfOrder {
			xin := spec[f]
			if t < dfOrder-1 {
				xin = s.prev[t][f]
			}
			y += complex(coefs[f*2*dfOrder+2*t], coefs[f*2*dfOrder+2*t+1]) * xin
		}
		enh[f] = y
	}
	copy(s.prev[:], s.prev[1:])
	for f := range nbDf {
		s.prev[dfOrder-2][f] = spec[f]
	}

	// Synthesis: unnormalized inverse real DFT, window, overlap-add.
	var td [fftSize]float32
	for n := range fftSize {
		v := float64(real(enh[0]))
		if n%2 == 0 {
			v += float64(real(enh[bins-1]))
		} else {
			v -= float64(real(enh[bins-1]))
		}
		for k := 1; k < bins-1; k++ {
			j := (k * n) % fftSize
			v += 2 * (float64(real(enh[k]))*cosT[j] - float64(imag(enh[k]))*sinT[j])
		}
		td[n] = float32(v) * window[n]
	}
	wet := make([]float32, Hop)
	for i := range Hop {
		w := td[i] + s.synMem[i]
		wet[i] = s.strength*w + (1-s.strength)*dry[i]
	}
	copy(s.synMem[:], td[Hop:])
	return wet
}
