package rtc

import (
	"time"

	"github.com/pion/rtp"
)

const (
	resendWait  = 300 * time.Millisecond // a resend takes one NACK interval and one round trip
	reorderWait = 40 * time.Millisecond  // for apps that cannot resend
)

// reorder puts late and resent packets back in their place, and gives up on a missing one after wait.
type reorder struct {
	wait            time.Duration
	started         bool
	next, top       uint16
	held            map[uint16]*rtp.Packet
	since           time.Time
	lost, recovered int
}

func (r *reorder) push(p *rtp.Packet, now time.Time) (out []*rtp.Packet) {
	seq := p.SequenceNumber
	if !r.started {
		r.started, r.next, r.top, r.held = true, seq, seq, map[uint16]*rtp.Packet{}
	}
	if int16(seq-r.next) < 0 || r.held[seq] != nil {
		return nil
	}
	if int16(seq-r.top) < 0 {
		r.recovered++
	} else {
		r.top = seq
	}
	r.held[seq] = p
	for {
		for q := r.held[r.next]; q != nil; q = r.held[r.next] {
			out = append(out, q)
			delete(r.held, r.next)
			r.next++
			r.since = time.Time{}
		}
		if len(r.held) == 0 {
			return out
		}
		if r.since.IsZero() {
			r.since = now
		}
		if now.Sub(r.since) < r.wait {
			return out
		}
		for r.held[r.next] == nil {
			r.next++
			r.lost++
		}
	}
}
