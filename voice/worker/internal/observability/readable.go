package observability

import (
	"context"
	"io"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ist: operators read the host log in India time. Fixed offset, because the image has no tzdata.
var ist = time.FixedZone("IST", 5*3600+1800)

// Readable writes one aligned line per record for people tailing the host log:
//
//	2026-12-13 14:58:05.546 IST  INFO  noise suppression loaded    model=hush strength=0.5
//	2026-12-13 14:58:09.102 IST  TEXT  user turn                   session=vs_… text="Hello?"
//
// Records carrying log=transcript are tagged TEXT so conversation lines stand out.
type Readable struct {
	mu     *sync.Mutex
	w      io.Writer
	level  slog.Leveler
	attrs  []slog.Attr
	prefix string // group path for keys added after WithGroup
}

func NewReadable(w io.Writer, level slog.Leveler) *Readable {
	return &Readable{mu: &sync.Mutex{}, w: w, level: level}
}

func (h *Readable) Enabled(_ context.Context, l slog.Level) bool { return l >= h.level.Level() }

func (h *Readable) Handle(_ context.Context, r slog.Record) error {
	var b strings.Builder
	label := r.Level.String()
	var kv strings.Builder
	add := func(prefix string, a slog.Attr) {
		if a.Key == "log" && a.Value.String() == "transcript" {
			label = "TEXT"
			return
		}
		writeAttr(&kv, prefix, a)
	}
	for _, a := range h.attrs {
		add("", a)
	}
	r.Attrs(func(a slog.Attr) bool { add(h.prefix, a); return true })

	b.WriteString(r.Time.In(ist).Format("2006-01-02 15:04:05.000 MST"))
	b.WriteString("  ")
	b.WriteString(pad(label, 5))
	b.WriteString(" ")
	b.WriteString(pad(r.Message, 28))
	b.WriteString(kv.String())
	b.WriteByte('\n')
	h.mu.Lock()
	defer h.mu.Unlock()
	_, err := io.WriteString(h.w, b.String())
	return err
}

func writeAttr(b *strings.Builder, prefix string, a slog.Attr) {
	a.Value = a.Value.Resolve()
	if a.Equal(slog.Attr{}) {
		return
	}
	if a.Value.Kind() == slog.KindGroup {
		for _, g := range a.Value.Group() {
			writeAttr(b, prefix+a.Key+".", g)
		}
		return
	}
	v := a.Value.String()
	if v == "" || strings.ContainsAny(v, " \t\n\"=") {
		v = strconv.Quote(v)
	}
	b.WriteString(" ")
	b.WriteString(prefix + a.Key)
	b.WriteString("=")
	b.WriteString(v)
}

func pad(s string, n int) string {
	if len(s) >= n {
		return s + " "
	}
	return s + strings.Repeat(" ", n-len(s))
}

func (h *Readable) WithAttrs(as []slog.Attr) slog.Handler {
	c := *h
	c.attrs = append([]slog.Attr(nil), h.attrs...)
	for _, a := range as {
		if h.prefix != "" {
			a.Key = h.prefix + a.Key
		}
		c.attrs = append(c.attrs, a)
	}
	return &c
}

func (h *Readable) WithGroup(name string) slog.Handler {
	if name == "" {
		return h
	}
	c := *h
	c.prefix = h.prefix + name + "."
	return &c
}
