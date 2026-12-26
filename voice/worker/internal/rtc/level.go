package rtc

import (
	"math"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/audio"
)

type outboundLevel struct {
	pcm  [audio.InFrame]int16
	lift float64
}

func (l *outboundLevel) apply(frame []int16) []int16 {
	var energy, peak float64
	for _, sample := range frame {
		s := float64(sample)
		energy += s * s
		peak = max(peak, math.Abs(s))
	}
	rms := math.Sqrt(energy / audio.InFrame)
	// Fade the lift in above -40 dBFS and back to unity by -22 dBFS.
	weight := min(1, (rms-328)/328, (2600-rms)/1000)
	if weight <= 0 || peak >= 23000 {
		l.lift = 0
		return frame
	}
	// Cap boosted peaks at -3 dBFS. Never attenuate healthy source peaks.
	limit := min((math.Sqrt2-1)*weight, 23000/peak-1)
	start := min(l.lift, 23000/peak-1)
	l.lift = start + (limit-start)*0.5
	for i, s := range frame {
		gain := 1 + start + (l.lift-start)*float64(i)/(audio.InFrame-1)
		l.pcm[i] = int16(math.Round(float64(s) * gain))
	}
	return l.pcm[:]
}
