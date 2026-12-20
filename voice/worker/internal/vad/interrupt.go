package vad

import (
	"strings"
	"unicode"
)

type InterruptConfig struct {
	MinWords    int
	Sensitivity int
	HardWords   []string
}

var DefaultHardWords = []string{"stop", "wait", "bas", "ruko", "ruk", "बस", "रुको", "रुकिए", "रुक", "ನಿಲ್ಲಿಸಿ", "ನಿಲ್ಲು", "ನಿಲ್ಲಿಸು", "ఆపు", "ఆపండి", "ఆగు", "ఆగండి", "நிறுத்து", "நிறுத்துங்க", "நிறுத்துங்கள்"}

func (c InterruptConfig) Enabled() bool { return c.MinWords > 0 || c.Sensitivity > 0 }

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
