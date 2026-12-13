package observability

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func TestReadableLine(t *testing.T) {
	var buf bytes.Buffer
	log := slog.New(NewReadable(&buf, slog.LevelInfo))
	log.With("log", "transcript").Info("user turn", "session", "vs_1", "text", "Hello there?")
	log.Debug("hidden")
	log.Warn("provider retry", "attempt", 1, "after", 1500*time.Millisecond)
	lines := strings.Split(strings.TrimSpace(buf.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("%q", buf.String())
	}
	if !strings.Contains(lines[0], " IST  TEXT  user turn ") || !strings.HasSuffix(lines[0], `session=vs_1 text="Hello there?"`) || strings.Contains(lines[0], "log=") {
		t.Fatal(lines[0])
	}
	if !strings.Contains(lines[1], "  WARN  provider retry ") || !strings.HasSuffix(lines[1], "attempt=1 after=1.5s") {
		t.Fatal(lines[1])
	}
}
