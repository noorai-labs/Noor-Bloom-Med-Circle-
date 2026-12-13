package pipeline

import "testing"

func TestScriptLang(t *testing.T) {
	for text, want := range map[string]string{
		"Sure, I can help.": "en-IN",
		"ज़रूर, मैं मदद कर सकती हूँ।":         "hi-IN",
		"తప్పకుండా, doctor తో slot చూస్తాను.": "te-IN",
		"ಸರಿ, ನಾಳೆ doctor ಸಿಗುತ್ತಾರೆ.":        "kn-IN",
		"சரி, நாளை doctor கிடைப்பார்.":        "ta-IN",
		"9:00 AM.": "en-IN",
		"12:30.":   "",
	} {
		if got := scriptLang(text); got != want {
			t.Errorf("scriptLang(%q) = %q, want %q", text, got, want)
		}
	}
}
