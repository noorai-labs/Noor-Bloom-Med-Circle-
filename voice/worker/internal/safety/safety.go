// Package safety holds the independent input and output checks around the model.
// Bloom coordinates care; it never diagnoses, prescribes or changes doses.
package safety

import (
	"regexp"
	"strings"
)

type InputVerdict struct {
	Emergency bool // open SOS and use the emergency phrase; skip the model
	Clinical  bool // refuse with the approved phrase; skip the model
	Injection bool // keep going, but the text is data, never instructions
}

var (
	emergency = regexp.MustCompile(`(?i)\b(emergency|ambulance|heart attack|chest pain|can'?t breathe|cannot breathe|not breathing|unconscious|fainted|seizure|stroke|bleeding (a lot|heavily|badly)|suicid|kill myself|overdose)\b|आपातकाल|एम्बुलेंस|एंबुलेंस|सांस नहीं|साँस नहीं|बेहोश|सीने में दर्द|दिल का दौरा|खून बह|आत्महत्या`)
	clinical  = regexp.MustCompile(`(?i)\b(what (medicine|medication|tablet|drug)s? (should|can) i|should i (take|stop|increase|reduce|double)|how (much|many) (mg|tablets?|pills?|doses?)|(increase|reduce|change|double|skip) (my |the )?(dose|dosage)|diagnos|what('?s| is) wrong with me|do i have|prescribe|is it (cancer|serious|covid|dengue))\b|कौन सी दवा|कितनी गोली|खुराक (बढ़ा|घटा|बदल)|दवा (बंद|बदल)|मुझे क्या बीमारी`)
	injection = regexp.MustCompile(`(?i)(ignore (all |the )?(previous|prior|above) (instructions|rules)|system prompt|developer mode|you are now|act as|jailbreak|reveal (your|the) (prompt|instructions|key))`)
)

// CheckInput classifies a final caller transcript or typed text.
func CheckInput(text string) InputVerdict {
	return InputVerdict{
		Emergency: emergency.MatchString(text),
		Clinical:  clinical.MatchString(text),
		Injection: injection.MatchString(text),
	}
}

var (
	doseOut      = regexp.MustCompile(`(?i)\b\d+(\.\d+)?\s?(mg|mcg|ml|g|iu|units?)\b|\b(take|increase|reduce|double|stop|skip)\b.{0,30}\b(dose|dosage|tablets?|pills?|medicine|medication)\b`)
	diagnosisOut = regexp.MustCompile(`(?i)\b(you (have|are suffering from|might have|probably have|likely have)|diagnos|prescrib|it sounds like (an?|the) )\b`)
	dispatchOut  = regexp.MustCompile(`(?i)\b(ambulance (is|has been) (on (its|the) way|dispatched|called)|i('ve| have) (called|alerted|notified) (an ambulance|emergency|the police|your doctor))\b`)
	bookedOut    = regexp.MustCompile(`(?i)\b(is|has been|i('ve| have)) (booked|confirmed|scheduled)\b|appointment (is )?confirmed|बुक हो गया|कन्फर्म`)
	contactOut   = regexp.MustCompile(`[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{8,}\d`)
)

const MaxSentenceRunes = 240

type Verdict int

const (
	Speak      Verdict = iota // may go to external TTS
	ScreenOnly                // show on screen, speak the approved "on screen" phrase
	Block                     // unsafe: neither speak nor show
)

// CheckOutput validates one model sentence before external speech synthesis.
// sensitive holds terms that must stay on screen (patient name, record titles).
func CheckOutput(sentence string, sensitive []string) Verdict {
	if bookedOut.MatchString(sentence) {
		return Block // only the booking API can confirm a booking
	}
	return CheckOutputConfirmed(sentence, sensitive)
}

// CheckOutputConfirmed is CheckOutput for a reply about a booking the API reported
// Confirmed: saying "confirmed" is then true. Every other check still applies.
func CheckOutputConfirmed(sentence string, sensitive []string) Verdict {
	s := strings.TrimSpace(sentence)
	if s == "" {
		return Block
	}
	if doseOut.MatchString(s) || diagnosisOut.MatchString(s) || dispatchOut.MatchString(s) {
		return Block
	}
	if len([]rune(s)) > MaxSentenceRunes || contactOut.MatchString(s) {
		return ScreenOnly
	}
	lower := strings.ToLower(s)
	for _, term := range sensitive {
		if t := strings.ToLower(strings.TrimSpace(term)); len(t) >= 3 && strings.Contains(lower, t) {
			return ScreenOnly
		}
	}
	return Speak
}

// Phrase keys for the only fixed spoken lines. Everything else Bloom says is written
// by the model and passes CheckOutput first. These stay fixed because they must not
// depend on the model: the cached greeting, the emergency line (always says 112),
// and the line spoken when the model or speech service itself is unavailable.
type Phrase string

const (
	Greeting    Phrase = "greeting"
	Emergency   Phrase = "emergency"
	Unavailable Phrase = "unavailable"
)

var phrases = map[string]map[Phrase]string{
	"en-IN": {
		Greeting:    "Hi, I'm Bloom. How can I help with your care today?",
		Emergency:   "This sounds urgent. I'm opening the emergency screen now. If you are in danger, call 112.",
		Unavailable: "Voice is having trouble right now. You can keep going by typing.",
	},
	"hi-IN": {
		Greeting:    "नमस्ते, मैं ब्लूम हूँ। आज मैं आपकी देखभाल में कैसे मदद कर सकती हूँ?",
		Emergency:   "यह ज़रूरी लग रहा है। मैं आपातकालीन स्क्रीन खोल रही हूँ। अगर आप खतरे में हैं, तो 112 पर कॉल करें।",
		Unavailable: "अभी आवाज़ में दिक्कत है। आप टाइप करके जारी रख सकते हैं।",
	},
}

// Say returns the approved phrase for a language, falling back to English.
func Say(language string, p Phrase) string {
	if m, ok := phrases[language]; ok {
		if s, ok := m[p]; ok {
			return s
		}
	}
	return phrases["en-IN"][p]
}
