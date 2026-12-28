package config

import (
	"strings"
	"testing"
)

func TestUDPPortRange(t *testing.T) {
	t.Setenv("VOICE_ENV", "development")
	t.Setenv("VOICE_WORKER_ID", "w1")
	t.Setenv("VOICE_WORKER_SECRET", strings.Repeat("x", 32))
	t.Setenv("VOICE_CONTROL_URL", "http://localhost")
	t.Setenv("VOICE_TICKET_PUBLIC_KEY", "AAAA")
	for _, c := range []struct {
		min, max string
		ok       bool
	}{
		{"", "", true},
		{"51000", "51199", true},
		{"1024", "65535", true},
		{"51000", "70000", false},
		{"1023", "51199", false},
		{"0", "51199", false},
		{"-1", "51199", false},
		{"51199", "51000", false},
	} {
		t.Setenv("VOICE_UDP_PORT_MIN", c.min)
		t.Setenv("VOICE_UDP_PORT_MAX", c.max)
		if _, err := Load(); (err == nil) != c.ok {
			t.Errorf("%q-%q: err = %v, want ok = %v", c.min, c.max, err, c.ok)
		}
	}
}
