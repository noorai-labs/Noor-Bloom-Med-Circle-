package safety

import (
	"slices"
	"strings"
	"unicode"
)

type Splitter struct{ buf []rune }

var abbreviations = map[string]bool{
	"dr": true, "mr": true, "mrs": true, "ms": true, "prof": true, "st": true, "no": true, "nos": true, "vs": true,
	"e.g": true, "i.e": true, "a.m": true, "p.m": true, "rs": true, "approx": true, "tab": true, "cap": true, "inj": true, "smt": true, "shri": true,
	"डॉ": true, "डा": true, "डाॅ": true, "श्री": true, "रु": true, "मि": true, "డా": true, "శ్రీ": true, "రూ": true, "మి": true,
	"ಡಾ": true, "ಶ್ರೀ": true, "ರೂ": true, "ಮಿ": true, "டா": true, "டாக்": true, "திரு": true, "ரூ": true, "மி": true,
}

func (s *Splitter) Push(text string) []string {
	s.buf = append(s.buf, []rune(text)...)
	var out []string
	for {
		n := sentenceEnd(s.buf)
		if n == 0 {
			return out
		}
		out = append(out, string(s.buf[:n]))
		s.buf = append([]rune(nil), s.buf[n:]...)
	}
}

func (s *Splitter) Flush() string {
	rest := string(s.buf)
	s.buf = nil
	return rest
}

func sentenceEnd(buf []rune) int {
	started := false
	for i := 0; i < len(buf); i++ {
		r := buf[i]
		if unicode.IsSpace(r) && !started {
			continue
		}
		started = true
		if r == '\n' {
			return i
		}
		if !slices.Contains([]rune(".!?…।॥"), r) {
			continue
		}
		j := i + 1
		for j < len(buf) && slices.Contains([]rune(".!?…।॥\"')]}”’»"), buf[j]) {
			j++
		}
		if j == len(buf) {
			return 0
		}
		if r == '.' && j == i+1 && (!unicode.IsSpace(buf[j]) || buf[j] != '\n' && abbreviated(string(buf[:i]))) {
			continue
		}
		return j
	}
	return 0
}

func abbreviated(before string) bool {
	fields := strings.Fields(before)
	if len(fields) == 0 {
		return false
	}
	last := strings.ToLower(strings.Trim(fields[len(fields)-1], `("'“‘[`))
	runes := []rune(last)
	if abbreviations[last] || len(runes) == 1 && unicode.IsLetter(runes[0]) {
		return true
	}
	return len(fields) == 1 && strings.IndexFunc(last, func(r rune) bool { return !unicode.IsDigit(r) }) < 0
}
