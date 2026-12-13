package pipeline

import (
	"context"
	"sync/atomic"
	"time"
)

// outFrame is 20 ms of 48 kHz audio, or an end-of-segment marker.
type outFrame struct {
	epoch int64
	turn  int
	seq   int
	pcm   []int16
	end   bool
}

// pump sends queued frames at real-time pace. Pacing matters: audio already
// handed to WebRTC cannot be recalled, so barge-in can only drop what is queued.
type pump struct {
	q        chan outFrame
	epoch    atomic.Int64 // frames from older epochs are dropped (barge-in flush)
	dropSeq  atomic.Int64 // frames of a failed TTS sentence are dropped
	talking  atomic.Bool  // audio left the worker in the last ~100 ms
	write    func([]int16) error
	onEnd    func(turn, seq int)         // segment fully sent
	onFirst  func(turn int, t time.Time) // first frame of a turn sent
	lastTurn int
}

func newPump(write func([]int16) error, onEnd func(int, int), onFirst func(int, time.Time)) *pump {
	p := &pump{q: make(chan outFrame, 250), write: write, onEnd: onEnd, onFirst: onFirst} // 5 s of audio
	p.dropSeq.Store(-1)
	return p
}

// enqueue blocks while the queue is full (backpressure on synthesis), or until ctx ends.
func (p *pump) enqueue(ctx context.Context, f outFrame) error {
	select {
	case p.q <- f:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// flush drops everything queued now. Returns the new epoch for later frames.
func (p *pump) flush() int64 { return p.epoch.Add(1) }

func (p *pump) run(ctx context.Context) {
	tick := time.NewTicker(20 * time.Millisecond)
	defer tick.Stop()
	idle := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		sent := false
		for !sent {
			var f outFrame
			select {
			case f = <-p.q:
			default:
				idle++
				if idle > 5 {
					p.talking.Store(false)
				}
				sent = true // nothing queued this tick
				continue
			}
			if f.epoch < p.epoch.Load() || int64(f.seq) == p.dropSeq.Load() {
				continue // stale: drop without spending a tick
			}
			if f.end {
				p.onEnd(f.turn, f.seq)
				continue
			}
			if f.turn != p.lastTurn {
				p.lastTurn = f.turn
				p.onFirst(f.turn, time.Now())
			}
			_ = p.write(f.pcm)
			p.talking.Store(true)
			idle = 0
			sent = true
		}
	}
}
