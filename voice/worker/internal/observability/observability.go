// Package observability provides privacy-safe logs and metrics. Callers must never
// pass transcripts, audio, tokens or tool payloads; only ids, stages and numbers.
package observability

import (
	"fmt"
	"io"
	"log/slog"
	"math"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

// NewLogger returns a JSON logger. Session ids are opaque and safe to log.
func NewLogger(w io.Writer) *slog.Logger {
	if w == nil {
		w = os.Stdout
	}
	return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{Level: slog.LevelInfo}))
}

// Metrics is a small Prometheus-text registry: counters, gauges and latency windows.
type Metrics struct {
	mu       sync.Mutex
	counters map[string]float64
	gauges   map[string]float64
	windows  map[string]*Window
}

func NewMetrics() *Metrics {
	return &Metrics{counters: map[string]float64{}, gauges: map[string]float64{}, windows: map[string]*Window{}}
}

func key(name string, labels ...string) string {
	if len(labels) == 0 {
		return name
	}
	parts := make([]string, 0, len(labels)/2)
	for i := 0; i+1 < len(labels); i += 2 {
		parts = append(parts, fmt.Sprintf("%s=%q", labels[i], labels[i+1]))
	}
	return name + "{" + strings.Join(parts, ",") + "}"
}

func (m *Metrics) Inc(name string, labels ...string) { m.Add(name, 1, labels...) }

func (m *Metrics) Add(name string, v float64, labels ...string) {
	m.mu.Lock()
	m.counters[key(name, labels...)] += v
	m.mu.Unlock()
}

func (m *Metrics) Set(name string, v float64, labels ...string) {
	m.mu.Lock()
	m.gauges[key(name, labels...)] = v
	m.mu.Unlock()
}

// Observe records a latency sample in milliseconds.
func (m *Metrics) Observe(name string, d time.Duration, labels ...string) {
	k := key(name, labels...)
	m.mu.Lock()
	w := m.windows[k]
	if w == nil {
		w = NewWindow(512)
		m.windows[k] = w
	}
	m.mu.Unlock()
	w.Add(float64(d.Microseconds()) / 1000)
}

// Quantile returns the q-quantile of a latency series, or NaN when empty.
func (m *Metrics) Quantile(name string, q float64, labels ...string) float64 {
	m.mu.Lock()
	w := m.windows[key(name, labels...)]
	m.mu.Unlock()
	if w == nil {
		return math.NaN()
	}
	return w.Quantile(q)
}

func (m *Metrics) Counter(name string, labels ...string) float64 {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.counters[key(name, labels...)]
}

// WriteText renders the registry in Prometheus exposition format.
func (m *Metrics) WriteText(w io.Writer) {
	m.mu.Lock()
	defer m.mu.Unlock()
	lines := []string{}
	for k, v := range m.counters {
		lines = append(lines, fmt.Sprintf("bloom_voice_%s %g", k, v))
	}
	for k, v := range m.gauges {
		lines = append(lines, fmt.Sprintf("bloom_voice_%s %g", k, v))
	}
	for k, win := range m.windows {
		name, labels := k, ""
		if i := strings.IndexByte(k, '{'); i >= 0 {
			name, labels = k[:i], k[i+1:len(k)-1]+","
		}
		for _, q := range []float64{0.5, 0.95} {
			if v := win.Quantile(q); !math.IsNaN(v) {
				lines = append(lines, fmt.Sprintf("bloom_voice_%s_ms{%squantile=\"%g\"} %g", name, labels, q, v))
			}
		}
	}
	sort.Strings(lines)
	for _, l := range lines {
		fmt.Fprintln(w, l)
	}
}

// Window keeps the most recent n samples: bounded memory, exact quantiles.
type Window struct {
	mu   sync.Mutex
	buf  []float64
	next int
	full bool
}

func NewWindow(n int) *Window { return &Window{buf: make([]float64, n)} }

func (w *Window) Add(v float64) {
	w.mu.Lock()
	w.buf[w.next] = v
	w.next = (w.next + 1) % len(w.buf)
	if w.next == 0 {
		w.full = true
	}
	w.mu.Unlock()
}

func (w *Window) Quantile(q float64) float64 {
	w.mu.Lock()
	n := w.next
	if w.full {
		n = len(w.buf)
	}
	s := append([]float64(nil), w.buf[:n]...)
	w.mu.Unlock()
	if len(s) == 0 {
		return math.NaN()
	}
	sort.Float64s(s)
	idx := int(math.Ceil(q*float64(len(s)))) - 1
	if idx < 0 {
		idx = 0
	}
	return s[idx]
}
