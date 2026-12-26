package agent

import (
	"strings"
	"testing"
)

func TestReplyLanguageFollowsLatestMessage(t *testing.T) {
	for _, tc := range []struct{ latest, language, want string }{
		{"मेरी दवाइयाँ दिखाओ", "en-IN", "Reply only in Hindi"},
		{"నా మందులు", "hi-IN", "Reply only in Telugu"},
		{"Show my medicines", "hi-IN", "Reply only in Indian English"},
		{"Book a visit tomorrow", "en-IN", "Reply only in Indian English"},
		{"What’s next?", "te-IN", "Reply only in Indian English"},
		{"mujhe doctor appointment book karna hai", "en-IN", "Reply in Indian English, unless"},
		{"naaku doctor kavali", "te-IN", "Reply in Telugu (Telugu script), unless"},
		{"ok", "ta-IN", "Reply in Tamil (Tamil script), unless"},
	} {
		if got := replyLanguage(tc.latest, tc.language); !strings.Contains(got, tc.want) {
			t.Errorf("%q: %q does not contain %q", tc.latest, got, tc.want)
		}
	}
}
