package asr

import (
	"net/url"
	"testing"
)

func TestDeepgramLanguageCodes(t *testing.T) {
	for in, want := range map[string]string{"en-IN": "en-IN", "hi-IN": "hi"} {
		u, _ := url.Parse((&Deepgram{}).url(in, "nova-3"))
		if got := u.Query().Get("language"); got != want {
			t.Errorf("%s: got %s want %s", in, got, want)
		}
	}
}
