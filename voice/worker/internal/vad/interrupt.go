package vad

import (
	"strings"
	"unicode"
)

type InterruptConfig struct {
	MinWords  int
	HardWords []string
}

var DefaultHardWords = []string{"stop", "wait", "bas", "ruko", "ruk", "बस", "रुको", "रुकिए", "रुक", "ನಿಲ್ಲಿಸಿ", "ನಿಲ್ಲು", "ನಿಲ್ಲಿಸು", "ఆపు", "ఆపండి", "ఆగు", "ఆగండి", "நிறுத்து", "நிறுத்துங்க", "நிறுத்துங்கள்"}

const echoWords = 4

var fillers = wordSet(`
	ok okay yes yeah yep yup right sure alright fine good great please thanks thank you i see
	uh um umm hm hmm mm mmm mhm huh oh ah aha
	haan han ha ji accha acha achha theek thik hai sare avunu houdu sari aama
	हाँ हा जी अच्छा ठीक है ओके सही हम्म हूँ ओह धन्यवाद शुक्रिया
	అవును సరే ఓకే హా ఆ ఊ అలాగే
	ಹೌದು ಸರಿ ಓಕೆ ಹಾ ಹೂಂ ಆಯ್ತು
	ஆமா ஆமாம் சரி ஓகே ஹா ம்ம்`)

var spelling = strings.NewReplacer("\u093c", "", "\u0958", "क", "\u0959", "ख", "\u095a", "ग", "\u095b", "ज", "\u095c", "ड", "\u095d", "ढ", "\u095e", "फ", "ँ", "ं")

func normalWords(text string) []string {
	return strings.FieldsFunc(spelling.Replace(strings.ToLower(text)), func(r rune) bool {
		return unicode.IsSpace(r) || (unicode.IsPunct(r) && r != '\'')
	})
}

func wordSet(text string) map[string]bool {
	set := map[string]bool{}
	for _, w := range normalWords(text) {
		set[w] = true
	}
	return set
}

func (c InterruptConfig) Enabled() bool { return c.MinWords > 0 }

func (c InterruptConfig) Interrupts(text, reply string, finished bool) bool {
	if !c.Enabled() || Echo(text, reply) {
		return false
	}
	words, spoken, fresh := normalWords(text), wordSet(reply), 0
	for _, w := range words {
		for _, h := range c.HardWords {
			if w == h {
				return true
			}
		}
		if !fillers[w] && !spoken[w] {
			fresh++
		}
	}
	need := c.MinWords
	if finished {
		need = 1
	}
	return fresh >= need && fresh*4 >= len(words)
}

func Echo(text, reply string) bool {
	words := normalWords(text)
	return len(words) >= echoWords &&
		strings.Contains(" "+strings.Join(normalWords(reply), " ")+" ", " "+strings.Join(words, " ")+" ")
}
