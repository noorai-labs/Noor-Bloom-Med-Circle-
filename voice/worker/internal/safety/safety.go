package safety

type Phrase string

const (
	Greeting    Phrase = "greeting"
	Emergency   Phrase = "emergency"
	Unavailable Phrase = "unavailable"
	StillThere  Phrase = "still_there"
	IdleEnd     Phrase = "idle_end"
	Advice      Phrase = "advice"
	NotFinal    Phrase = "not_final"
)

var phrases = map[string]map[Phrase]string{
	"en-IN": {
		StillThere:  "Are you still there?",
		IdleEnd:     "I haven't heard from you, so I'll end the call now. You can call again anytime.",
		Greeting:    "Hi, I'm Bloom. How can I help with your care today?",
		Emergency:   "This sounds urgent. I'm opening the emergency screen now. If you are in danger, call 112.",
		Unavailable: "Voice is having trouble right now. You can keep going by typing.",
		Advice:      "I can't give medical advice here. A doctor can help you with this, and I can find a time for you.",
		NotFinal:    "Nothing is final until the provider replies. You can see the status on the Appointments screen.",
	},
	"hi-IN": {
		StillThere:  "क्या आप अभी भी वहाँ हैं?",
		IdleEnd:     "आपकी आवाज़ नहीं आ रही, इसलिए मैं कॉल खत्म कर रही हूँ। आप कभी भी दोबारा कॉल कर सकते हैं।",
		Greeting:    "नमस्ते, मैं ब्लूम हूँ। आज मैं आपकी देखभाल में कैसे मदद कर सकती हूँ?",
		Emergency:   "यह ज़रूरी लग रहा है। मैं आपातकालीन स्क्रीन खोल रही हूँ। अगर आप खतरे में हैं, तो 112 पर कॉल करें।",
		Unavailable: "अभी आवाज़ में दिक्कत है। आप टाइप करके जारी रख सकते हैं।",
		Advice:      "मैं यहाँ चिकित्सा सलाह नहीं दे सकती। इसमें डॉक्टर आपकी मदद कर सकते हैं, और मैं आपके लिए समय ढूँढ सकती हूँ।",
		NotFinal:    "जब तक डॉक्टर या नर्स जवाब नहीं देते, तब तक कुछ भी पक्का नहीं है। स्थिति Appointments स्क्रीन पर दिखेगी।",
	},
	"te-IN": {
		StillThere:  "మీరు ఇంకా లైన్‌లో ఉన్నారా?",
		IdleEnd:     "మీ నుండి స్పందన లేదు, కాబట్టి నేను కాల్ ముగిస్తున్నాను. మీరు ఎప్పుడైనా మళ్ళీ కాల్ చేయవచ్చు.",
		Greeting:    "నమస్కారం, నేను బ్లూమ్. ఈ రోజు మీ సంరక్షణలో నేను ఎలా సహాయం చేయగలను?",
		Emergency:   "ఇది అత్యవసరంగా అనిపిస్తోంది. నేను ఇప్పుడు అత్యవసర స్క్రీన్ తెరుస్తున్నాను. మీరు ప్రమాదంలో ఉంటే, 112కి కాల్ చేయండి.",
		Unavailable: "ప్రస్తుతం వాయిస్‌లో సమస్య ఉంది. మీరు టైప్ చేసి కొనసాగించవచ్చు.",
		Advice:      "నేను ఇక్కడ వైద్య సలహా ఇవ్వలేను. ఈ విషయంలో డాక్టర్ మీకు సహాయం చేయగలరు, నేను మీ కోసం సమయం వెతకగలను.",
		NotFinal:    "డాక్టర్ లేదా నర్స్ స్పందించే వరకు ఏదీ ఖాయం కాదు. స్థితిని Appointments స్క్రీన్‌లో చూడవచ్చు.",
	},
	"kn-IN": {
		StillThere:  "ನೀವು ಇನ್ನೂ ಲೈನ್‌ನಲ್ಲಿ ಇದ್ದೀರಾ?",
		IdleEnd:     "ನಿಮ್ಮಿಂದ ಪ್ರತಿಕ್ರಿಯೆ ಇಲ್ಲ, ಹಾಗಾಗಿ ನಾನು ಕರೆ ಮುಗಿಸುತ್ತಿದ್ದೇನೆ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಮತ್ತೆ ಕರೆ ಮಾಡಬಹುದು.",
		Greeting:    "ನಮಸ್ಕಾರ, ನಾನು ಬ್ಲೂಮ್. ಇಂದು ನಿಮ್ಮ ಆರೈಕೆಯಲ್ಲಿ ನಾನು ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?",
		Emergency:   "ಇದು ತುರ್ತು ಎನಿಸುತ್ತಿದೆ. ನಾನು ಈಗ ತುರ್ತು ಪರದೆಯನ್ನು ತೆರೆಯುತ್ತಿದ್ದೇನೆ. ನೀವು ಅಪಾಯದಲ್ಲಿದ್ದರೆ, 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ.",
		Unavailable: "ಈಗ ಧ್ವನಿಯಲ್ಲಿ ತೊಂದರೆ ಇದೆ. ನೀವು ಟೈಪ್ ಮಾಡಿ ಮುಂದುವರಿಸಬಹುದು.",
		Advice:      "ನಾನು ಇಲ್ಲಿ ವೈದ್ಯಕೀಯ ಸಲಹೆ ನೀಡಲು ಸಾಧ್ಯವಿಲ್ಲ. ಇದರಲ್ಲಿ ವೈದ್ಯರು ನಿಮಗೆ ಸಹಾಯ ಮಾಡಬಹುದು, ನಾನು ನಿಮಗಾಗಿ ಸಮಯ ಹುಡುಕಬಲ್ಲೆ.",
		NotFinal:    "ವೈದ್ಯರು ಅಥವಾ ನರ್ಸ್ ಉತ್ತರಿಸುವವರೆಗೆ ಯಾವುದೂ ಅಂತಿಮವಲ್ಲ. ಸ್ಥಿತಿಯನ್ನು Appointments ಪರದೆಯಲ್ಲಿ ನೋಡಬಹುದು.",
	},
	"ta-IN": {
		StillThere:  "நீங்கள் இன்னும் லைனில் இருக்கிறீர்களா?",
		IdleEnd:     "உங்களிடமிருந்து பதில் இல்லை, அதனால் நான் அழைப்பை முடிக்கிறேன். எப்போது வேண்டுமானாலும் மீண்டும் அழைக்கலாம்.",
		Greeting:    "வணக்கம், நான் ப்ளூம். இன்று உங்கள் கவனிப்பில் நான் எப்படி உதவலாம்?",
		Emergency:   "இது அவசரமாகத் தெரிகிறது. நான் இப்போது அவசர திரையைத் திறக்கிறேன். நீங்கள் ஆபத்தில் இருந்தால், 112-க்கு அழைக்கவும்.",
		Unavailable: "இப்போது குரலில் சிக்கல் உள்ளது. நீங்கள் தட்டச்சு செய்து தொடரலாம்.",
		Advice:      "இங்கே என்னால் மருத்துவ ஆலோசனை வழங்க முடியாது. இதில் மருத்துவர் உங்களுக்கு உதவலாம், நான் உங்களுக்காக நேரம் தேடித் தர முடியும்.",
		NotFinal:    "மருத்துவர் அல்லது செவிலியர் பதிலளிக்கும் வரை எதுவும் இறுதியானது அல்ல. நிலையை Appointments திரையில் பார்க்கலாம்.",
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
