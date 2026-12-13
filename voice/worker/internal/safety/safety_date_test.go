package safety

import (
	"strings"
	"testing"
	"time"
)

func TestDateLineUsesIndiaTime(t *testing.T) {
	// 20:00 UTC on 13 Dec is already 14 Dec (01:30) in India.
	got := DateLine(time.Date(2026, 12, 13, 20, 0, 0, 0, time.UTC))
	if !strings.Contains(got, "2026-12-14") || !strings.Contains(got, "Monday") {
		t.Fatal(got)
	}
}
