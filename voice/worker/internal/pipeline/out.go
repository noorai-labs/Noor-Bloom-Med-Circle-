package pipeline

import (
	"context"
	"sync/atomic"
	"time"
)

type outFrame struct {
	epoch int64
	turn  int
	seq   int
	pcm   []int16
	end   bool
}

type pump struct {
	q        chan outFrame
	epoch    atomic.Int64
	dropSeq  atomic.Int64
	talking  atomic.Bool
	write    func([]int16) error
	onEnd    func(turn, seq int)
	onFirst  func(turn int, t time.Time)
	lastTurn int
}

func newPump(write func([]int16) error, onEnd func(int, int), onFirst func(int, time.Time)) *pump {
	p := &pump{q: make(chan outFrame, 250), write: write, onEnd: onEnd, onFirst: onFirst}
	p.dropSeq.Store(-1)
	return p
}

func (p *pump) enqueue(ctx context.Context, f outFrame) error {
	select {
	case p.q <- f:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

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
				sent = true
				continue
			}
			if f.epoch < p.epoch.Load() || int64(f.seq) == p.dropSeq.Load() {
				continue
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
