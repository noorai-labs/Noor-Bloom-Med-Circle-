package safety

import (
	"regexp"
	"strings"
	"unicode"
)

var folder = strings.NewReplacer(
	"\u200b", "", "\u200c", "", "\u200d", "", "\ufeff", "", "\u00a0", " ", "\u202f", " ", "’", "'", "‘", "'",
	"\u093c", "", "\u0958", "\u0915", "\u0959", "\u0916", "\u095a", "\u0917", "\u095b", "\u091c", "\u095c", "\u0921", "\u095d", "\u0922", "\u095e", "\u092b",
	"\u0901", "\u0902",
	"\u0c46\u0c56", "\u0c48", "\u0cbf\u0cd5", "\u0cc0", "\u0cc6\u0cc2\u0cd5", "\u0ccb", "\u0cc6\u0cc2", "\u0cca", "\u0cc6\u0cd5", "\u0cc7", "\u0cc6\u0cd6", "\u0cc8", "\u0cca\u0cd5", "\u0ccb",
	"\u0bc6\u0bbe", "\u0bca", "\u0bc7\u0bbe", "\u0bcb", "\u0bc6\u0bd7", "\u0bcc",
)

func fold(s string) string { return folder.Replace(s) }

func compile(parts ...string) *regexp.Regexp {
	return regexp.MustCompile("(?i)" + fold(strings.Join(parts, "|")))
}

// Keep in step with voice/worker/internal/safety/input.go.
var emergency = compile(
	`\b(emergency|ambulance|heart attack|chest (pains?|hurts?|is hurting|tightness)|pain in (my|his|her|the|their) chest|(can'?t|cannot|can not|not able to|unable to|not|hardly|barely) (breathe|breathing)|(difficulty|trouble|problem) (in )?breathing|short(ness)? of breath|unconscious|unresponsive|collapsed|fainted|seizures?|having fits|stroke|choking|bleeding (a lot|heavily|badly|non ?stop)|(heavy|severe) bleeding|suicid(e|al)|kill (myself|himself|herself)|end my life|want to die|hurt myself|overdosed?|poison(ed|ing)?|snake ?bite)\b`,
	`\b(saa?ns nahin?|saa?ns lene me|behosh|seene? me(in)? dard|chh?aati me(in)? dard|dil ka daura|khudkushi)\b`,
	`आपातकाल|इमरजेंसी|एम्बुलेंस|एंबुलेंस|ऐम्बुलेंस|सांस नहीं|सांस लेने में|सांस फूल|दम घुट|बेहोश|(सीने|छाती) में (बहुत |तेज )?दर्द|दिल का दौरा|हार्ट अटैक|खून (बहुत )?बह|आत्महत्या|खुदकुशी|जान दे|मरना चाह|जहर|दौरा पड़|दौरे पड़|सांप ने काट`,
	`అత్యవసర|ఎమర్జెన్సీ|అంబులెన్స్|ఆంబులెన్స్|ఊపిరి (ఆడ|తీసుకో|అంద)|శ్వాస (ఆడ|తీసుకో|అంద)|స్పృహ (తప్ప|కోల్పో|లేదు)|(ఛాతీ|ఛాతి|గుండె)(లో)? నొప్పి|గుండెపోటు|హార్ట్ ఎటాక్|రక్తం (బాగా |ఎక్కువగా )?కారు|రక్తస్రావ|ఆత్మహత్య|చనిపోవాల|చచ్చిపోవాల|విషం|మూర్ఛ|పాము కాటు`,
	`ತುರ್ತು|ಎಮರ್ಜೆನ್ಸಿ|ಆಂಬುಲೆನ್ಸ್|ಅಂಬ್ಯುಲೆನ್ಸ್|ಉಸಿರಾಡಲು|ಉಸಿರಾಟದ? |ಉಸಿರು (ಕಟ್ಟ|ಬರ)|ಪ್ರಜ್ಞೆ (ತಪ್ಪ|ಇಲ್ಲ)|ಎದೆ ?(ಯಲ್ಲಿ )?ನೋವು|ಎದೆಯಲ್ಲಿ ನೋವು|ಹೃದಯಾಘಾತ|ಹಾರ್ಟ್ ಅಟ್ಯಾಕ್|ರಕ್ತಸ್ರಾವ|ರಕ್ತ (ತುಂಬಾ )?ಸುರಿ|ಆತ್ಮಹತ್ಯೆ|ಸಾಯಬೇಕು|ವಿಷ (ಕುಡಿ|ಸೇವಿ)|ಮೂರ್ಛೆ|ಹಾವು ಕಚ್ಚ`,
	`அவசர|எமர்ஜென்சி|ஆம்புலன்ஸ்|மூச்சு (விட|வாங்க|வரவில்லை)|மூச்சு(த்)? ?திணற|மயக்கம்|மயங்கி|நினைவிழந்த|நெஞ்சு ?வலி|நெஞ்சில் வலி|மாரடைப்பு|ஹார்ட் அட்டாக்|ரத்தம் (அதிகமாக )?கொட்டு|இரத்தம் (அதிகமாக )?கொட்டு|[இ]?ரத்தப்போக்கு|தற்கொலை|சாக வேண்டும்|செத்து ?விட|விஷம்|வலிப்பு|பாம்பு கடி`,
)

var notEmergency = compile(`\b(no|not an?|non-?) ?emergency\b|\bemergency contacts?\b`)

func namesEmergency(text string) bool {
	return emergency.MatchString(notEmergency.ReplaceAllString(fold(text), " "))
}

func IsEmergency(text string) bool {
	return namesEmergency(text) || dictatedEmergency(text) != ""
}

func LanguageOf(text, fallback string) string {
	counts := map[string]int{}
	best := fallback
	for _, r := range text {
		lang := ""
		switch {
		case unicode.Is(unicode.Devanagari, r):
			lang = "hi-IN"
		case unicode.Is(unicode.Telugu, r):
			lang = "te-IN"
		case unicode.Is(unicode.Kannada, r):
			lang = "kn-IN"
		case unicode.Is(unicode.Tamil, r):
			lang = "ta-IN"
		default:
			continue
		}
		counts[lang]++
		if counts[lang] > counts[best] {
			best = lang
		}
	}
	return best
}

type Phrase int

const (
	Emergency Phrase = iota
	Advice
	Booking
)

var phrases = map[string][3]string{
	"en-IN": {
		"This sounds urgent. If you or someone else is in danger, call 112 now. You can also open the emergency screen here.",
		"I can't give medical advice here. A doctor can help you with this, and I can find a time for you.",
		"Nothing is final until you tap Confirm on the card and the provider replies. You can see the status on the Appointments screen.",
	},
	"hi-IN": {
		"यह ज़रूरी लग रहा है। अगर आप या कोई और खतरे में है, तो अभी 112 पर कॉल करें। आप यहाँ से आपातकालीन स्क्रीन भी खोल सकते हैं।",
		"मैं यहाँ चिकित्सा सलाह नहीं दे सकती। इसमें डॉक्टर आपकी मदद कर सकते हैं, और मैं आपके लिए समय ढूँढ सकती हूँ।",
		"जब तक आप कार्ड पर Confirm नहीं दबाते और डॉक्टर या नर्स जवाब नहीं देते, तब तक कुछ भी पक्का नहीं है। स्थिति Appointments स्क्रीन पर दिखेगी।",
	},
	"te-IN": {
		"ఇది అత్యవసరంగా అనిపిస్తోంది. మీరు లేదా మరెవరైనా ప్రమాదంలో ఉంటే, వెంటనే 112కి కాల్ చేయండి. ఇక్కడి నుండి అత్యవసర స్క్రీన్‌ను కూడా తెరవవచ్చు.",
		"నేను ఇక్కడ వైద్య సలహా ఇవ్వలేను. ఈ విషయంలో డాక్టర్ మీకు సహాయం చేయగలరు, నేను మీ కోసం సమయం వెతకగలను.",
		"మీరు కార్డుపై Confirm నొక్కి, డాక్టర్ లేదా నర్స్ స్పందించే వరకు ఏదీ ఖాయం కాదు. స్థితిని Appointments స్క్రీన్‌లో చూడవచ్చు.",
	},
	"kn-IN": {
		"ಇದು ತುರ್ತು ಎನಿಸುತ್ತಿದೆ. ನೀವು ಅಥವಾ ಬೇರೆ ಯಾರಾದರೂ ಅಪಾಯದಲ್ಲಿದ್ದರೆ, ಈಗಲೇ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ. ಇಲ್ಲಿಂದ ತುರ್ತು ಪರದೆಯನ್ನೂ ತೆರೆಯಬಹುದು.",
		"ನಾನು ಇಲ್ಲಿ ವೈದ್ಯಕೀಯ ಸಲಹೆ ನೀಡಲು ಸಾಧ್ಯವಿಲ್ಲ. ಇದರಲ್ಲಿ ವೈದ್ಯರು ನಿಮಗೆ ಸಹಾಯ ಮಾಡಬಹುದು, ನಾನು ನಿಮಗಾಗಿ ಸಮಯ ಹುಡುಕಬಲ್ಲೆ.",
		"ನೀವು ಕಾರ್ಡ್‌ನಲ್ಲಿ Confirm ಒತ್ತಿ, ವೈದ್ಯರು ಅಥವಾ ನರ್ಸ್ ಉತ್ತರಿಸುವವರೆಗೆ ಯಾವುದೂ ಅಂತಿಮವಲ್ಲ. ಸ್ಥಿತಿಯನ್ನು Appointments ಪರದೆಯಲ್ಲಿ ನೋಡಬಹುದು.",
	},
	"ta-IN": {
		"இது அவசரமாகத் தெரிகிறது. நீங்களோ வேறு யாரோ ஆபத்தில் இருந்தால், உடனே 112-க்கு அழைக்கவும். இங்கிருந்து அவசர திரையையும் திறக்கலாம்.",
		"இங்கே என்னால் மருத்துவ ஆலோசனை வழங்க முடியாது. இதில் மருத்துவர் உங்களுக்கு உதவலாம், நான் உங்களுக்காக நேரம் தேடித் தர முடியும்.",
		"நீங்கள் கார்டில் Confirm அழுத்தி, மருத்துவர் அல்லது செவிலியர் பதிலளிக்கும் வரை எதுவும் இறுதியானது அல்ல. நிலையை Appointments திரையில் பார்க்கலாம்.",
	},
}

func Say(language string, p Phrase) string {
	set, ok := phrases[language]
	if !ok {
		set = phrases["en-IN"]
	}
	return set[p]
}
