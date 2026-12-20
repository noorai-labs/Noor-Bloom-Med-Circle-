package vad

import (
	"strings"
	"unicode"
)

// InterruptConfig decides whether caller speech over Bloom is a real interruption.
// Short backchannel ("okay", "hmm", "yes yes") is ignored unless it holds a hard word.
type InterruptConfig struct {
	MinWords    int      // fewer words never interrupt (unless a hard word); 0 disables the gate
	Sensitivity int      // words a soft (no hard word) interruption needs
	HardWords   []string // interrupt at once: "stop", "bas", "रुको" ...
}

// DefaultHardWords stop Bloom immediately in English, Hindi and Kannada.
var DefaultHardWords = []string{"stop", "wait", "bas", "ruko", "ruk", "बस", "रुको", "रुकिए", "रुक", "ನಿಲ್ಲಿಸಿ", "ನಿಲ್ಲು", "ನಿಲ್ಲಿಸು", "ఆపు", "ఆపండి", "ఆగు", "ఆగండి", "நிறுத்து", "நிறுத்துங்க", "நிறுத்துங்கள்"}

// Enabled reports whether interruptions wait for words instead of firing on voice alone.
func (c InterruptConfig) Enabled() bool { return c.MinWords > 0 || c.Sensitivity > 0 }

// Interrupts reports whether the transcript so far should stop Bloom.
func (c InterruptConfig) Interrupts(text string) bool {
	words := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return unicode.IsSpace(r) || (unicode.IsPunct(r) && r != '\'')
	})
	for _, w := range words {
		for _, h := range c.HardWords {
			if w == h {
				return true
			}
		}
	}
	return len(words) >= max(c.MinWords, c.Sensitivity)
}
