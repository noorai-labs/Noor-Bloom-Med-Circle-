package agent

import "testing"

func TestReplyLanguage(t *testing.T) {
	hindi := "क्या मैं समय ढूँढूँ?"
	for _, tc := range []struct{ before, latest, app, want string }{
		{"", "मेरी दवाइयाँ दिखाओ", "en-IN", "hi-IN"},
		{hindi, "నా మందులు", "hi-IN", "te-IN"},
		{hindi, "Today's plan", "en-IN", "en-IN"},
		{hindi, "yes", "en-IN", "hi-IN"},
		{"Shall I look?", "haan ji", "hi-IN", "en-IN"},
		{"", "Show my medicines", "hi-IN", "en-IN"},
		{"", "What’s next?", "te-IN", "en-IN"},
		{"", "fever since yesterday", "en-IN", "en-IN"},
		{"", "mujhe doctor appointment book karna hai", "en-IN", ""},
		{"", "enakku doctor venum", "en-IN", ""},
		{"", "nanage doctor beku", "en-IN", ""},
		{"", "naaku doctor kavali", "te-IN", ""},
		{"", "ok", "ta-IN", ""},
	} {
		turns := []Turn{{Role: "user", Text: tc.latest}}
		if tc.before != "" {
			turns = append([]Turn{{Role: "user", Text: "hi"}, {Role: "assistant", Text: tc.before}}, turns...)
		}
		if got := replyIn(turns, tc.app); got != tc.want {
			t.Errorf("%q after %q: got %q want %q", tc.latest, tc.before, got, tc.want)
		}
	}
}
