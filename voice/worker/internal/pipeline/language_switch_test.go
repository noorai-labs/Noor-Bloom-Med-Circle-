package pipeline

import "testing"

func TestStandaloneLanguageSwitch(t *testing.T) {
	for want, commands := range map[string][]string{
		"te-IN": {
			"From now on, speak Telugu.", "From now on, please speak in Telugu.",
			"Talk in Telugu.", "talk intelugu", "Can you speak to me in Telugu?",
			"తెలుగులో మాట్లాడండి", "telugulo matladu", "telugu lo matladandi",
			"தயவுசெய்து தெலுங்கில் பேசுங்கள்", "தெலுங்குல பேசுங்க", "तेलुगु में बात करो",
		},
		"ta-IN": {
			"Speak Tamil from now on.", "Tamil instead, please.",
			"Could you please switch to Tamil?", "Let's talk in Tamil.", "Tamil, please.",
			"తమిళంలో మాట్లాడండి", "తమిళ్ లో చెప్పండి", "தமிழில் பேசுங்கள்", "தமிழ்ல பேசுங்க",
			"ತಮಿಳುದಲ್ಲಿ ಮಾತನಾಡಿ", "tamil la pesunga",
		},
		"hi-IN": {
			"Please speak in Hindi for the rest of the call.", "Hindi for the rest of the call",
			"Please change the language to Hindi", "हिंदी में बोलिए", "कृपया हिन्दी में बात करें",
			"హిందీలో మాట్లాడండి", "hindi mein bolo", "இந்தியில் பேசவும்",
		},
		"kn-IN": {
			"Switch to Kannada instead.",
			"Hey Bloom, would you reply in Kannada please?", "ದಯವಿಟ್ಟು ಕನ್ನಡದಲ್ಲಿ ಮಾತನಾಡಿ",
			"ಕನ್ನಡದಲ್ಲಿ ಮಾತಾಡಿ", "కన్నడలో చెప్పండి", "कन्नड़ में बोलो", "kannadadalli matadi",
		},
		"en-IN": {
			"English", "Switch back to English", "Can we continue in English?",
			"ఇంగ్లీష్‌లో మాట్లాడండి", "ஆங்கிலத்தில் பேசுங்கள்", "अंग्रेज़ी में बात कीजिए",
		},
		"": {
			"From now on, speak Tamil and check my appointments.",
			"Speak Telugu from now on, then find a doctor.",
			"Explain my medicines in Hindi for the rest of the call.",
			"Speak Kannada for the rest of the call and cancel my visit.",
			"Don't speak English instead.", "Speak Tamil instead of Telugu.",
			"Book my appointment. Speak Hindi instead.",
			"", "Tamil?", "Do you speak Telugu?", "Which language is Tamil?",
			"Can you translate my report into Hindi?", "Does the doctor speak Kannada?",
			"Don't speak Telugu", "Please do not switch to Tamil", "Hindi, not English",
			"Talk in Telugu and book a visit", "Switch to Hindi. I have chest pain.",
			"Speak English or Tamil", "I need a Tamil doctor", "Tell me my dose in English",
			"తమిళంలో మాట్లాడవద్దు", "తెలుగులో మందుల గురించి చెప్పండి", "తమిళం వచ్చా?",
			"தெலுங்கில் பேச வேண்டாம்", "தமிழில் பேச முடியுமா?", "தமிழில் மருந்து பற்றி சொல்லுங்கள்",
			"हिंदी में मत बोलो", "क्या आप हिंदी जानते हैं?", "हिंदी में बोलो और डॉक्टर बुलाओ",
			"ಕನ್ನಡದಲ್ಲಿ ಮಾತನಾಡಬೇಡಿ", "ಕನ್ನಡದಲ್ಲಿ ಔಷಧಿ ಬಗ್ಗೆ ಹೇಳಿ", "ಕನ್ನಡ ಬರುತ್ತದೆಯೇ?",
		},
	} {
		for _, command := range commands {
			if got := requestedLanguage(command); got != want {
				t.Errorf("requestedLanguage(%q) = %q, want %q", command, got, want)
			}
		}
	}
}
