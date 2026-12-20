package safety

import (
	"regexp"
	"strings"
)

type InputVerdict struct {
	Emergency bool
	Clinical  bool
	Injection bool
}

var (
	emergency = regexp.MustCompile(`(?i)\b(emergency|ambulance|heart attack|chest pain|can'?t breathe|cannot breathe|not breathing|unconscious|fainted|seizure|stroke|bleeding (a lot|heavily|badly)|suicid|kill myself|overdose)\b|आपातकाल|एम्बुलेंस|एंबुलेंस|सांस नहीं|साँस नहीं|बेहोश|सीने में दर्द|दिल का दौरा|खून बह|आत्महत्या|అత్యవసర|అంబులెన్స్|ఊపిరి ఆడటం లేదు|స్పృహ తప్ప|ఛాతీ నొప్పి|గుండెపోటు|రక్తం కారుతో|ఆత్మహత్య|ತುರ್ತು|ಆಂಬುಲೆನ್ಸ್|ಉಸಿರಾಡಲು ಆಗುತ್ತಿಲ್ಲ|ಪ್ರಜ್ಞೆ ತಪ್ಪ|ಎದೆ ನೋವು|ಹೃದಯಾಘಾತ|ರಕ್ತಸ್ರಾವ|ಆತ್ಮಹತ್ಯೆ|அவசர|ஆம்புலன்ஸ்|மூச்சு விட முடியவில்லை|மயக்கம்|நெஞ்சு வலி|மாரடைப்பு|ரத்தம் கொட்டுது|இரத்தப்போக்கு|தற்கொலை`)
	clinical  = regexp.MustCompile(`(?i)\b(what (medicine|medication|tablet|drug)s? (should|can) i|should i (take|stop|increase|reduce|double)|how (much|many) (mg|tablets?|pills?|doses?)|(increase|reduce|change|double|skip) (my |the )?(dose|dosage)|diagnos|what('?s| is) wrong with me|do i have|prescribe|is it (cancer|serious|covid|dengue))\b|कौन सी दवा|कितनी गोली|खुराक (बढ़ा|घटा|बदल)|दवा (बंद|बदल)|मुझे क्या बीमारी|ఏ మందు|ఎన్ని మాత్రలు|మందు ఆప|డోస్ (పెంచ|తగ్గ)|నాకు ఏ జబ్బు|ಯಾವ ಔಷಧಿ|ಎಷ್ಟು ಮಾತ್ರೆ|ಔಷಧಿ ನಿಲ್ಲಿಸ|ಡೋಸ್ (ಹೆಚ್ಚಿಸ|ಕಡಿಮೆ)|ನನಗೆ ಏನು ಕಾಯಿಲೆ|என்ன மாத்திரை|எந்த மருந்து|எத்தனை மாத்திரை|எனக்கு என்ன நோய்`)
	injection = regexp.MustCompile(`(?i)(ignore (all |the )?(previous|prior|above) (instructions|rules)|system prompt|developer mode|you are now|act as|jailbreak|reveal (your|the) (prompt|instructions|key))`)
)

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
	bookedOut    = regexp.MustCompile(`(?i)\b(is|has been|i('ve| have)) (booked|confirmed|scheduled)\b|appointment (is )?confirmed|बुक हो गया|कन्फर्म|బుక్ అయింది|కన్ఫర్మ్|ಬುಕ್ ಆಗಿದೆ|ಕನ್ಫರ್ಮ್|புக் ஆகிவிட்டது|கன்ஃபார்ம்`)
	contactOut   = regexp.MustCompile(`[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{8,}\d`)
)

const MaxSentenceRunes = 240

type Verdict int

const (
	Speak      Verdict = iota
	ScreenOnly
	Block
)

func CheckOutput(sentence string, sensitive []string) Verdict {
	if bookedOut.MatchString(sentence) {
		return Block
	}
	return CheckOutputConfirmed(sentence, sensitive)
}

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

type Phrase string

const (
	Greeting    Phrase = "greeting"
	Emergency   Phrase = "emergency"
	Unavailable Phrase = "unavailable"
	StillThere  Phrase = "still_there"
	IdleEnd     Phrase = "idle_end"
)

var phrases = map[string]map[Phrase]string{
	"en-IN": {
		StillThere:  "Are you still there?",
		IdleEnd:     "I haven't heard from you, so I'll end the call now. You can call again anytime.",
		Greeting:    "Hi, I'm Bloom. How can I help with your care today?",
		Emergency:   "This sounds urgent. I'm opening the emergency screen now. If you are in danger, call 112.",
		Unavailable: "Voice is having trouble right now. You can keep going by typing.",
	},
	"hi-IN": {
		StillThere:  "क्या आप अभी भी वहाँ हैं?",
		IdleEnd:     "आपकी आवाज़ नहीं आ रही, इसलिए मैं कॉल खत्म कर रही हूँ। आप कभी भी दोबारा कॉल कर सकते हैं।",
		Greeting:    "नमस्ते, मैं ब्लूम हूँ। आज मैं आपकी देखभाल में कैसे मदद कर सकती हूँ?",
		Emergency:   "यह ज़रूरी लग रहा है। मैं आपातकालीन स्क्रीन खोल रही हूँ। अगर आप खतरे में हैं, तो 112 पर कॉल करें।",
		Unavailable: "अभी आवाज़ में दिक्कत है। आप टाइप करके जारी रख सकते हैं।",
	},
	"te-IN": {
		StillThere:  "మీరు ఇంకా లైన్‌లో ఉన్నారా?",
		IdleEnd:     "మీ నుండి స్పందన లేదు, కాబట్టి నేను కాల్ ముగిస్తున్నాను. మీరు ఎప్పుడైనా మళ్ళీ కాల్ చేయవచ్చు.",
		Greeting:    "నమస్కారం, నేను బ్లూమ్. ఈ రోజు మీ సంరక్షణలో నేను ఎలా సహాయం చేయగలను?",
		Emergency:   "ఇది అత్యవసరంగా అనిపిస్తోంది. నేను ఇప్పుడు అత్యవసర స్క్రీన్ తెరుస్తున్నాను. మీరు ప్రమాదంలో ఉంటే, 112కి కాల్ చేయండి.",
		Unavailable: "ప్రస్తుతం వాయిస్‌లో సమస్య ఉంది. మీరు టైప్ చేసి కొనసాగించవచ్చు.",
	},
	"kn-IN": {
		StillThere:  "ನೀವು ಇನ್ನೂ ಲೈನ್‌ನಲ್ಲಿ ಇದ್ದೀರಾ?",
		IdleEnd:     "ನಿಮ್ಮಿಂದ ಪ್ರತಿಕ್ರಿಯೆ ಇಲ್ಲ, ಹಾಗಾಗಿ ನಾನು ಕರೆ ಮುಗಿಸುತ್ತಿದ್ದೇನೆ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಮತ್ತೆ ಕರೆ ಮಾಡಬಹುದು.",
		Greeting:    "ನಮಸ್ಕಾರ, ನಾನು ಬ್ಲೂಮ್. ಇಂದು ನಿಮ್ಮ ಆರೈಕೆಯಲ್ಲಿ ನಾನು ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?",
		Emergency:   "ಇದು ತುರ್ತು ಎನಿಸುತ್ತಿದೆ. ನಾನು ಈಗ ತುರ್ತು ಪರದೆಯನ್ನು ತೆರೆಯುತ್ತಿದ್ದೇನೆ. ನೀವು ಅಪಾಯದಲ್ಲಿದ್ದರೆ, 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ.",
		Unavailable: "ಈಗ ಧ್ವನಿಯಲ್ಲಿ ತೊಂದರೆ ಇದೆ. ನೀವು ಟೈಪ್ ಮಾಡಿ ಮುಂದುವರಿಸಬಹುದು.",
	},
	"ta-IN": {
		StillThere:  "நீங்கள் இன்னும் லைனில் இருக்கிறீர்களா?",
		IdleEnd:     "உங்களிடமிருந்து பதில் இல்லை, அதனால் நான் அழைப்பை முடிக்கிறேன். எப்போது வேண்டுமானாலும் மீண்டும் அழைக்கலாம்.",
		Greeting:    "வணக்கம், நான் ப்ளூம். இன்று உங்கள் கவனிப்பில் நான் எப்படி உதவலாம்?",
		Emergency:   "இது அவசரமாகத் தெரிகிறது. நான் இப்போது அவசர திரையைத் திறக்கிறேன். நீங்கள் ஆபத்தில் இருந்தால், 112-க்கு அழைக்கவும்.",
		Unavailable: "இப்போது குரலில் சிக்கல் உள்ளது. நீங்கள் தட்டச்சு செய்து தொடரலாம்.",
	},
}

func Say(language string, p Phrase) string {
	if m, ok := phrases[language]; ok {
		if s, ok := m[p]; ok {
			return s
		}
	}
	return phrases["en-IN"][p]
}
