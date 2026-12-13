package pipeline

import (
	"strings"
	"unicode"
)

// scriptLang is the language a sentence is written in, from its script: Bloom's
// voice speaks what the model writes. "" when it has no letters to go by.
func scriptLang(text string) string {
	var deva, telu, knda, taml, latin int
	for _, r := range text {
		switch {
		case r >= 0x0900 && r <= 0x097F:
			deva++
		case r >= 0x0C00 && r <= 0x0C7F:
			telu++
		case r >= 0x0C80 && r <= 0x0CFF:
			knda++
		case r >= 0x0B80 && r <= 0x0BFF:
			taml++
		case r < 0x250 && unicode.IsLetter(r):
			latin++
		}
	}
	switch m := max(deva, telu, knda, taml); {
	case m == 0 && latin == 0:
		return ""
	case m == 0:
		return "en-IN"
	case m == deva:
		return "hi-IN"
	case m == telu:
		return "te-IN"
	case m == taml:
		return "ta-IN"
	default:
		return "kn-IN"
	}
}

// sentences splits streamed text into complete sentences so synthesis can start
// before the model finishes. A long clause is cut at a comma to keep latency low.
type sentences struct{ buf strings.Builder }

const clauseCut = 140

func (s *sentences) push(delta string) []string {
	s.buf.WriteString(delta)
	text := s.buf.String()
	var out []string
	start := 0
	runes := []rune(text)
	for i, r := range runes {
		end := false
		switch r {
		case '.', '!', '?', '।':
			end = i+1 == len(runes) || runes[i+1] == ' ' || runes[i+1] == '\n'
		case ',':
			end = i-start > clauseCut
		case '\n':
			end = true
		}
		if end {
			if t := strings.TrimSpace(string(runes[start : i+1])); t != "" {
				out = append(out, t)
			}
			start = i + 1
		}
	}
	rest := string(runes[start:])
	s.buf.Reset()
	s.buf.WriteString(rest)
	return out
}

// flush returns whatever is left as a final sentence.
func (s *sentences) flush() string {
	t := strings.TrimSpace(s.buf.String())
	s.buf.Reset()
	return t
}
