package safety

type Phrase string

const (
	Greeting      Phrase = "greeting"
	Emergency     Phrase = "emergency"
	Unavailable   Phrase = "unavailable"
	StillThere    Phrase = "still_there"
	IdleEnd       Phrase = "idle_end"
	Advice        Phrase = "advice"
	NotFinal      Phrase = "not_final"
	StaffAdvice   Phrase = "staff_advice"
	NotSentYet    Phrase = "not_sent_yet"
	BookRequested Phrase = "book_requested"
	BookConfirmed Phrase = "book_confirmed"
	BookTaken     Phrase = "book_taken"
	BookChecking  Phrase = "book_checking"
	BookFailed    Phrase = "book_failed"
)

var phrases = map[string]map[Phrase]string{
	"en-IN": {
		StillThere:    "Are you still there?",
		IdleEnd:       "I haven't heard from you, so I'll end the call now. You can call again anytime.",
		Greeting:      "Hi, I'm Bloom. How can I help you?",
		Emergency:     "This sounds urgent. I'm opening the emergency screen now. If you are in danger, call 112.",
		Unavailable:   "Voice is having trouble right now. You can keep going by typing.",
		Advice:        "I can't give medical advice here. A doctor can help you with this, and I can find a time for you.",
		NotFinal:      "Nothing is final until the provider replies. You can see the status on the Care screen.",
		StaffAdvice:   "I can't give clinical advice. I can open a screen in the app for you.",
		NotSentYet:    "It isn't sent yet. Shall I send the request now? Please say yes or no.",
		BookRequested: "Done, your request is sent. You'll see the reply on the Care screen.",
		BookConfirmed: "Your appointment is confirmed. You can see it on the Care screen.",
		BookTaken:     "Sorry, that time is no longer free, so nothing was booked. Shall I look for another time?",
		BookChecking:  "I'm still checking your request. Please see the Care screen for its status.",
		BookFailed:    "Sorry, the request could not be sent and nothing was booked. Please try from the app.",
	},
	"hi-IN": {
		StillThere:    "क्या आप अभी भी वहाँ हैं?",
		IdleEnd:       "आपकी आवाज़ नहीं आ रही, इसलिए मैं कॉल खत्म कर रही हूँ। आप कभी भी दोबारा कॉल कर सकते हैं।",
		Greeting:      "नमस्ते, मैं ब्लूम हूँ। बताइए, मैं आपकी क्या मदद कर सकती हूँ?",
		Emergency:     "यह ज़रूरी लग रहा है। मैं आपातकालीन स्क्रीन खोल रही हूँ। अगर आप खतरे में हैं, तो 112 पर कॉल करें।",
		Unavailable:   "अभी आवाज़ में दिक्कत है। आप टाइप करके जारी रख सकते हैं।",
		Advice:        "मैं यहाँ चिकित्सा सलाह नहीं दे सकती। इसमें डॉक्टर आपकी मदद कर सकते हैं, और मैं आपके लिए समय ढूँढ सकती हूँ।",
		NotFinal:      "जब तक डॉक्टर या नर्स जवाब नहीं देते, तब तक कुछ भी पक्का नहीं है। स्थिति Care स्क्रीन पर दिखेगी।",
		StaffAdvice:   "मैं चिकित्सा सलाह नहीं दे सकती। मैं आपके लिए ऐप की स्क्रीन खोल सकती हूँ।",
		NotSentYet:    "अनुरोध अभी भेजा नहीं गया है। क्या मैं अभी भेज दूँ? कृपया हाँ या नहीं कहिए।",
		BookRequested: "हो गया, आपका अनुरोध भेज दिया है। जवाब Care स्क्रीन पर दिखेगा।",
		BookConfirmed: "आपका अपॉइंटमेंट पक्का हो गया है। आप इसे Care स्क्रीन पर देख सकते हैं।",
		BookTaken:     "माफ़ कीजिए, वह समय अब खाली नहीं है, इसलिए कुछ बुक नहीं हुआ। क्या मैं दूसरा समय देखूँ?",
		BookChecking:  "मैं अभी आपका अनुरोध जाँच रही हूँ। स्थिति Care स्क्रीन पर देखिए।",
		BookFailed:    "माफ़ कीजिए, अनुरोध नहीं भेजा जा सका और कुछ बुक नहीं हुआ। कृपया ऐप से कोशिश कीजिए।",
	},
	"te-IN": {
		StillThere:    "మీరు ఇంకా లైన్‌లో ఉన్నారా?",
		IdleEnd:       "మీ నుండి స్పందన లేదు, కాబట్టి నేను కాల్ ముగిస్తున్నాను. మీరు ఎప్పుడైనా మళ్ళీ కాల్ చేయవచ్చు.",
		Greeting:      "నమస్కారం, నేను బ్లూమ్. చెప్పండి, మీకు ఎలా సహాయం చేయగలను?",
		Emergency:     "ఇది అత్యవసరంగా అనిపిస్తోంది. నేను ఇప్పుడు అత్యవసర స్క్రీన్ తెరుస్తున్నాను. మీరు ప్రమాదంలో ఉంటే, 112కి కాల్ చేయండి.",
		Unavailable:   "ప్రస్తుతం వాయిస్‌లో సమస్య ఉంది. మీరు టైప్ చేసి కొనసాగించవచ్చు.",
		Advice:        "నేను ఇక్కడ వైద్య సలహా ఇవ్వలేను. ఈ విషయంలో డాక్టర్ మీకు సహాయం చేయగలరు, నేను మీ కోసం సమయం వెతకగలను.",
		NotFinal:      "డాక్టర్ లేదా నర్స్ స్పందించే వరకు ఏదీ ఖాయం కాదు. స్థితిని Care స్క్రీన్‌లో చూడవచ్చు.",
		StaffAdvice:   "నేను వైద్య సలహా ఇవ్వలేను. మీ కోసం యాప్‌లో స్క్రీన్ తెరవగలను.",
		NotSentYet:    "రిక్వెస్ట్ ఇంకా పంపలేదు. ఇప్పుడు పంపమంటారా? అవును లేదా వద్దు అని చెప్పండి.",
		BookRequested: "సరే, మీ రిక్వెస్ట్ పంపాను. సమాధానం Care స్క్రీన్‌లో కనిపిస్తుంది.",
		BookConfirmed: "మీ అపాయింట్‌మెంట్ ఖరారైంది. Care స్క్రీన్‌లో చూడవచ్చు.",
		BookTaken:     "క్షమించండి, ఆ సమయం ఇప్పుడు ఖాళీగా లేదు, కాబట్టి ఏమీ బుక్ కాలేదు. వేరే సమయం చూడమంటారా?",
		BookChecking:  "మీ రిక్వెస్ట్‌ను ఇంకా చూస్తున్నాను. దాని స్థితి Care స్క్రీన్‌లో చూడండి.",
		BookFailed:    "క్షమించండి, రిక్వెస్ట్ పంపలేకపోయాను, ఏమీ బుక్ కాలేదు. దయచేసి యాప్‌లో ప్రయత్నించండి.",
	},
	"kn-IN": {
		StillThere:    "ನೀವು ಇನ್ನೂ ಲೈನ್‌ನಲ್ಲಿ ಇದ್ದೀರಾ?",
		IdleEnd:       "ನಿಮ್ಮಿಂದ ಪ್ರತಿಕ್ರಿಯೆ ಇಲ್ಲ, ಹಾಗಾಗಿ ನಾನು ಕರೆ ಮುಗಿಸುತ್ತಿದ್ದೇನೆ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಮತ್ತೆ ಕರೆ ಮಾಡಬಹುದು.",
		Greeting:      "ನಮಸ್ಕಾರ, ನಾನು ಬ್ಲೂಮ್. ಹೇಳಿ, ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?",
		Emergency:     "ಇದು ತುರ್ತು ಎನಿಸುತ್ತಿದೆ. ನಾನು ಈಗ ತುರ್ತು ಪರದೆಯನ್ನು ತೆರೆಯುತ್ತಿದ್ದೇನೆ. ನೀವು ಅಪಾಯದಲ್ಲಿದ್ದರೆ, 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ.",
		Unavailable:   "ಈಗ ಧ್ವನಿಯಲ್ಲಿ ತೊಂದರೆ ಇದೆ. ನೀವು ಟೈಪ್ ಮಾಡಿ ಮುಂದುವರಿಸಬಹುದು.",
		Advice:        "ನಾನು ಇಲ್ಲಿ ವೈದ್ಯಕೀಯ ಸಲಹೆ ನೀಡಲು ಸಾಧ್ಯವಿಲ್ಲ. ಇದರಲ್ಲಿ ವೈದ್ಯರು ನಿಮಗೆ ಸಹಾಯ ಮಾಡಬಹುದು, ನಾನು ನಿಮಗಾಗಿ ಸಮಯ ಹುಡುಕಬಲ್ಲೆ.",
		NotFinal:      "ವೈದ್ಯರು ಅಥವಾ ನರ್ಸ್ ಉತ್ತರಿಸುವವರೆಗೆ ಯಾವುದೂ ಅಂತಿಮವಲ್ಲ. ಸ್ಥಿತಿಯನ್ನು Care ಪರದೆಯಲ್ಲಿ ನೋಡಬಹುದು.",
		StaffAdvice:   "ನಾನು ವೈದ್ಯಕೀಯ ಸಲಹೆ ನೀಡಲು ಸಾಧ್ಯವಿಲ್ಲ. ನಿಮಗಾಗಿ ಆ್ಯಪ್‌ನಲ್ಲಿ ಸ್ಕ್ರೀನ್ ತೆರೆಯಬಲ್ಲೆ.",
		NotSentYet:    "ರಿಕ್ವೆಸ್ಟ್ ಇನ್ನೂ ಕಳುಹಿಸಿಲ್ಲ. ಈಗ ಕಳುಹಿಸಲೇ? ದಯವಿಟ್ಟು ಹೌದು ಅಥವಾ ಬೇಡ ಎಂದು ಹೇಳಿ.",
		BookRequested: "ಸರಿ, ನಿಮ್ಮ ರಿಕ್ವೆಸ್ಟ್ ಕಳುಹಿಸಿದ್ದೇನೆ. ಉತ್ತರ Care ಸ್ಕ್ರೀನ್‌ನಲ್ಲಿ ಕಾಣಿಸುತ್ತದೆ.",
		BookConfirmed: "ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಖಚಿತವಾಗಿದೆ. Care ಸ್ಕ್ರೀನ್‌ನಲ್ಲಿ ನೋಡಬಹುದು.",
		BookTaken:     "ಕ್ಷಮಿಸಿ, ಆ ಸಮಯ ಈಗ ಖಾಲಿ ಇಲ್ಲ, ಹಾಗಾಗಿ ಏನೂ ಬುಕ್ ಆಗಿಲ್ಲ. ಬೇರೆ ಸಮಯ ನೋಡಲೇ?",
		BookChecking:  "ನಿಮ್ಮ ರಿಕ್ವೆಸ್ಟ್ ಇನ್ನೂ ಪರಿಶೀಲಿಸುತ್ತಿದ್ದೇನೆ. ಅದರ ಸ್ಥಿತಿಯನ್ನು Care ಸ್ಕ್ರೀನ್‌ನಲ್ಲಿ ನೋಡಿ.",
		BookFailed:    "ಕ್ಷಮಿಸಿ, ರಿಕ್ವೆಸ್ಟ್ ಕಳುಹಿಸಲು ಆಗಲಿಲ್ಲ, ಏನೂ ಬುಕ್ ಆಗಿಲ್ಲ. ದಯವಿಟ್ಟು ಆ್ಯಪ್‌ನಲ್ಲಿ ಪ್ರಯತ್ನಿಸಿ.",
	},
	"ta-IN": {
		StillThere:    "நீங்கள் இன்னும் லைனில் இருக்கிறீர்களா?",
		IdleEnd:       "உங்களிடமிருந்து பதில் இல்லை, அதனால் நான் அழைப்பை முடிக்கிறேன். எப்போது வேண்டுமானாலும் மீண்டும் அழைக்கலாம்.",
		Greeting:      "வணக்கம், நான் ப்ளூம். சொல்லுங்கள், உங்களுக்கு எப்படி உதவலாம்?",
		Emergency:     "இது அவசரமாகத் தெரிகிறது. நான் இப்போது அவசர திரையைத் திறக்கிறேன். நீங்கள் ஆபத்தில் இருந்தால், 112-க்கு அழைக்கவும்.",
		Unavailable:   "இப்போது குரலில் சிக்கல் உள்ளது. நீங்கள் தட்டச்சு செய்து தொடரலாம்.",
		Advice:        "இங்கே என்னால் மருத்துவ ஆலோசனை வழங்க முடியாது. இதில் மருத்துவர் உங்களுக்கு உதவலாம், நான் உங்களுக்காக நேரம் தேடித் தர முடியும்.",
		NotFinal:      "மருத்துவர் அல்லது செவிலியர் பதிலளிக்கும் வரை எதுவும் இறுதியானது அல்ல. நிலையை Care திரையில் பார்க்கலாம்.",
		StaffAdvice:   "என்னால் மருத்துவ ஆலோசனை வழங்க முடியாது. உங்களுக்காக ஆப்பில் திரையைத் திறக்க முடியும்.",
		NotSentYet:    "கோரிக்கை இன்னும் அனுப்பப்படவில்லை. இப்போது அனுப்பட்டுமா? ஆமாம் அல்லது வேண்டாம் என்று சொல்லுங்கள்.",
		BookRequested: "சரி, உங்கள் கோரிக்கையை அனுப்பிவிட்டேன். பதில் Care திரையில் தெரியும்.",
		BookConfirmed: "உங்கள் அப்பாயின்ட்மென்ட் உறுதியாகிவிட்டது. Care திரையில் பார்க்கலாம்.",
		BookTaken:     "மன்னிக்கவும், அந்த நேரம் இப்போது காலியாக இல்லை, அதனால் எதுவும் பதிவாகவில்லை. வேறு நேரம் பார்க்கட்டுமா?",
		BookChecking:  "உங்கள் கோரிக்கையை இன்னும் சரிபார்க்கிறேன். அதன் நிலையை Care திரையில் பாருங்கள்.",
		BookFailed:    "மன்னிக்கவும், கோரிக்கையை அனுப்ப முடியவில்லை, எதுவும் பதிவாகவில்லை. தயவுசெய்து ஆப்பில் முயற்சிக்கவும்.",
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
