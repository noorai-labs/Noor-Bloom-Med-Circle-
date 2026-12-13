package pipeline

import "strings"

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
