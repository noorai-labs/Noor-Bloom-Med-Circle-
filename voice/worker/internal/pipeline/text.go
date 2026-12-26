package pipeline

import (
	"regexp"
	"strings"
	"unicode"
)

var languageCommand = regexp.MustCompile(
	`^(?:hey )?(?:bloom |bot )?(?:from now on )?(?:please |kindly )?` +
		`(?:(?:(?:can|could|would|will) (?:you|we) (?:please )?|let s )?` +
		`(?:(?:talk|speak|reply|respond|answer|continue)(?: (?:to|with) me)? (?:in *)?|` +
		`(?:switch|change|set)(?: back| (?:the |your |my )?language)? (?:to *)?|use )|` +
		`(?:కృపయా|தயவுசெய்து|कृपया|ದಯವಿಟ್ಟು) )?` +
		`([^ ]+?)(?: language)?` +
		`(?: *లో (?:మాట్లాడు|మాట్లాడండి|చెప్పు|చెప్పండి)| *lo (?:matladu|matladandi)|` +
		` (?:பேசு|பேசவும்|பேசுங்கள்|பேசுங்க|சொல்லுங்கள்)| *(?:la|il) pesunga|` +
		` में (?:बोलो|बोलिए|बोलें|बात करो|बात करें|बात कीजिए)|` +
		` (?:mein|me) (?:bolo|boliye|baat karo)|` +
		` *ದಲ್ಲಿ (?:ಮಾತಾಡಿ|ಮಾತನಾಡಿ|ಹೇಳಿ)| *dalli (?:matadi|matanadi))?` +
		`(?: instead| from now on| for the rest of the call)?(?: please)?$`)

func requestedLanguage(text string) string {
	text = strings.NewReplacer("\u200c", "", "\u200d", "").Replace(text)
	question := strings.HasSuffix(strings.TrimSpace(text), "?")
	text = strings.ToLower(strings.Join(strings.FieldsFunc(text, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsPunct(r)
	}), " "))
	match := languageCommand.FindStringSubmatch(text)
	if match == nil || (question && text == match[1]) {
		return ""
	}
	switch match[1] {
	case "telugu", "telegu", "telgu", "తెలుగు", "தெலுங்கு", "தெலுங்கில்", "தெலுங்குல", "तेलुगु", "तेलुगू", "ತೆಲುಗು":
		return "te-IN"
	case "hindi", "हिंदी", "हिन्दी", "హిందీ", "హింది", "இந்தி", "இந்தியில்", "ಹಿಂದಿ":
		return "hi-IN"
	case "tamil", "தமிழ்", "தமிழில்", "தமிழ்ல", "తమిళం", "తమిళ", "తమిళ్", "तमिल", "ತಮಿಳು":
		return "ta-IN"
	case "kannada", "ಕನ್ನಡ", "కన్నడ", "கன்னடம்", "கன்னடத்தில்", "कन्नड़":
		return "kn-IN"
	case "english", "ఆంగ్లం", "ఇంగ్లీష్", "ఇంగ్లీషు", "ஆங்கிலம்", "ஆங்கிலத்தில்", "अंग्रेजी", "अंग्रेज़ी", "इंग्लिश", "ಇಂಗ್ಲಿಷ್", "ಇಂಗ್ಲೀಷ್":
		return "en-IN"
	}
	return ""
}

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
			end = (i+1 == len(runes) || runes[i+1] == ' ' || runes[i+1] == '\n') && !endsInTitle(string(runes[start:i]))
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

// endsInTitle keeps "Dr. Rao" in one spoken sentence.
func endsInTitle(s string) bool {
	switch s[strings.LastIndexAny(s, " \n")+1:] {
	case "Dr", "डॉ", "డా", "ಡಾ", "டா":
		return true
	}
	return false
}

func (s *sentences) flush() string {
	t := strings.TrimSpace(s.buf.String())
	s.buf.Reset()
	return t
}
