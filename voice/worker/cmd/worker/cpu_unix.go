//go:build unix

package main

import (
	"sync"
	"syscall"
	"time"
)

var cpuMu sync.Mutex
var cpuLast struct {
	used time.Duration
	at   time.Time
}

// cpuPercent is process CPU since the last heartbeat, as percent of one core.
func cpuPercent() *int {
	var ru syscall.Rusage
	if syscall.Getrusage(syscall.RUSAGE_SELF, &ru) != nil {
		return nil
	}
	used := time.Duration(ru.Utime.Nano() + ru.Stime.Nano())
	now := time.Now()
	cpuMu.Lock()
	defer cpuMu.Unlock()
	prev := cpuLast
	cpuLast.used, cpuLast.at = used, now
	if prev.at.IsZero() {
		return nil
	}
	v := int(100 * float64(used-prev.used) / float64(now.Sub(prev.at)))
	return &v
}
