package pipeline

import (
	"strings"
	"testing"
	"time"
)

func TestPromptLanguageAndIndiaDate(t *testing.T) {
	// 20:00 UTC on 13 Dec is already 14 Dec (01:30) in India.
	now := time.Date(2026, 12, 13, 20, 0, 0, 0, time.UTC)
	hi := SystemPrompt("hi-IN", now)
	if !strings.Contains(hi, "If you cannot tell, use Hindi") || !strings.Contains(hi, "Monday, 14 December 2026 (2026-12-14)") {
		t.Fatal(hi)
	}
	if !strings.Contains(SystemPrompt("xx", now), "If you cannot tell, use Indian English") {
		t.Fatal("unknown language should fall back to English")
	}
	for _, l := range []string{"te-IN", "kn-IN"} {
		if strings.Contains(SystemPrompt(l, now), "If you cannot tell, use Indian English") {
			t.Fatalf("%s fell back to English", l)
		}
	}
}
