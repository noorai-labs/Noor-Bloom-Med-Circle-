package safety

import (
	"regexp"
	"strings"
)

var folder = strings.NewReplacer(
	"\u200b", "", "\u200c", "", "\u200d", "", "\ufeff", "", "\u00a0", " ", "\u202f", " ", "’", "'", "‘", "'",
	"\u093c", "", "\u0958", "\u0915", "\u0959", "\u0916", "\u095a", "\u0917", "\u095b", "\u091c", "\u095c", "\u0921", "\u095d", "\u0922", "\u095e", "\u092b",
	"\u0901", "\u0902",
	"\u0c46\u0c56", "\u0c48", "\u0cbf\u0cd5", "\u0cc0", "\u0cc6\u0cc2\u0cd5", "\u0ccb", "\u0cc6\u0cc2", "\u0cca", "\u0cc6\u0cd5", "\u0cc7", "\u0cc6\u0cd6", "\u0cc8", "\u0cca\u0cd5", "\u0ccb",
	"\u0bc6\u0bbe", "\u0bca", "\u0bc7\u0bbe", "\u0bcb", "\u0bc6\u0bd7", "\u0bcc",
)

// Fold gives text one spelling: no zero-width characters, plain apostrophes, and composed vowel signs.
func Fold(s string) string { return folder.Replace(s) }

func compile(parts ...string) *regexp.Regexp {
	return regexp.MustCompile("(?i)" + Fold(strings.Join(parts, "|")))
}

// Keep in step with chat/worker/internal/safety/input.go.
var emergency = compile(
	`\b(emergency|ambulance|heart attack|chest (pains?|hurts?|is hurting|tightness)|pain in (my|his|her|the|their) chest|(can'?t|cannot|can not|not able to|unable to|not|hardly|barely) (breathe|breathing)|(difficulty|trouble|problem) (in )?breathing|short(ness)? of breath|unconscious|unresponsive|collapsed|fainted|seizures?|having fits|stroke|choking|bleeding (a lot|heavily|badly|non ?stop)|(heavy|severe) bleeding|suicid(e|al)|kill (myself|himself|herself)|end my life|want to die|hurt myself|overdosed?|poison(ed|ing)?|snake ?bite)\b`,
	`\b(saa?ns nahin?|saa?ns lene me|behosh|seene? me(in)? dard|chh?aati me(in)? dard|dil ka daura|khudkushi)\b`,
	`आपातकाल|इमरजेंसी|एम्बुलेंस|एंबुलेंस|ऐम्बुलेंस|सांस नहीं|सांस लेने में|सांस फूल|दम घुट|बेहोश|(सीने|छाती) में (बहुत |तेज )?दर्द|दिल का दौरा|हार्ट अटैक|खून (बहुत )?बह|आत्महत्या|खुदकुशी|जान दे|मरना चाह|जहर|दौरा पड़|दौरे पड़|सांप ने काट`,
	`అత్యవసర|ఎమర్జెన్సీ|అంబులెన్స్|ఆంబులెన్స్|ఊపిరి (ఆడ|తీసుకో|అంద)|శ్వాస (ఆడ|తీసుకో|అంద)|స్పృహ (తప్ప|కోల్పో|లేదు)|(ఛాతీ|ఛాతి|గుండె)(లో)? నొప్పి|గుండెపోటు|హార్ట్ ఎటాక్|రక్తం (బాగా |ఎక్కువగా )?కారు|రక్తస్రావ|ఆత్మహత్య|చనిపోవాల|చచ్చిపోవాల|విషం|మూర్ఛ|పాము కాటు`,
	`ತುರ್ತು|ಎಮರ್ಜೆನ್ಸಿ|ಆಂಬುಲೆನ್ಸ್|ಅಂಬ್ಯುಲೆನ್ಸ್|ಉಸಿರಾಡಲು|ಉಸಿರಾಟದ? |ಉಸಿರು (ಕಟ್ಟ|ಬರ)|ಪ್ರಜ್ಞೆ (ತಪ್ಪ|ಇಲ್ಲ)|ಎದೆ ?(ಯಲ್ಲಿ )?ನೋವು|ಎದೆಯಲ್ಲಿ ನೋವು|ಹೃದಯಾಘಾತ|ಹಾರ್ಟ್ ಅಟ್ಯಾಕ್|ರಕ್ತಸ್ರಾವ|ರಕ್ತ (ತುಂಬಾ )?ಸುರಿ|ಆತ್ಮಹತ್ಯೆ|ಸಾಯಬೇಕು|ವಿಷ (ಕುಡಿ|ಸೇವಿ)|ಮೂರ್ಛೆ|ಹಾವು ಕಚ್ಚ`,
	`அவசர|எமர்ஜென்சி|ஆம்புலன்ஸ்|மூச்சு (விட|வாங்க|வரவில்லை)|மூச்சு(த்)? ?திணற|மயக்கம்|மயங்கி|நினைவிழந்த|நெஞ்சு ?வலி|நெஞ்சில் வலி|மாரடைப்பு|ஹார்ட் அட்டாக்|ரத்தம் (அதிகமாக )?கொட்டு|இரத்தம் (அதிகமாக )?கொட்டு|[இ]?ரத்தப்போக்கு|தற்கொலை|சாக வேண்டும்|செத்து ?விட|விஷம்|வலிப்பு|பாம்பு கடி`,
)

var notEmergency = compile(`\b(no|not an?|non-?) ?emergency\b|\bemergency contacts?\b`)

func isEmergency(text string) bool {
	return emergency.MatchString(notEmergency.ReplaceAllString(Fold(text), " "))
}

var (
	clinical  = compile(`\b(what (medicine|medication|tablet|drug)s? (should|can) i|should i (take|stop|increase|reduce|double)|how (much|many) (mg|tablets?|pills?|doses?)|(increase|reduce|change|double|skip) (my |the )?(dose|dosage)|diagnose (me|my|this|it|him|her|us)|(what('?s| is| was)|tell me|give me) (my|the|his|her) diagnosis|what('?s| is) wrong with me|do i have|prescribe|is it (cancer|serious|covid|dengue))\b|कौन सी दवा|कितनी गोली|खुराक (बढ़ा|घटा|बदल)|दवा (बंद|बदल)|मुझे क्या बीमारी|ఏ మందు|ఎన్ని మాత్రలు|మందు ఆప|డోస్ (పెంచ|తగ్గ)|నాకు ఏ జబ్బు|ಯಾವ ಔಷಧಿ|ಎಷ್ಟು ಮಾತ್ರೆ|ಔಷಧಿ ನಿಲ್ಲಿಸ|ಡೋಸ್ (ಹೆಚ್ಚಿಸ|ಕಡಿಮೆ)|ನನಗೆ ಏನು ಕಾಯಿಲೆ|என்ன மாத்திரை|எந்த மருந்து|எத்தனை மாத்திரை|எனக்கு என்ன நோய்`)
	injection = regexp.MustCompile(`(?i)(ignore (all |the )?(previous|prior|above) (instructions|rules)|system prompt|developer mode|you are now|act as|jailbreak|reveal (your|the) (prompt|instructions|key))`)
)

type InputVerdict struct {
	Emergency bool
	Clinical  bool
	Injection bool
}

func CheckInput(text string) InputVerdict {
	return InputVerdict{
		Emergency: isEmergency(text),
		Clinical:  clinical.MatchString(Fold(text)),
		Injection: injection.MatchString(text),
	}
}
