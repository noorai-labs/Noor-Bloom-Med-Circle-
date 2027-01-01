package safety

import (
	"reflect"
	"strings"
	"testing"
)

var facts = &Facts{
	Medicines: []Medicine{
		{Name: "Metformin", Dosage: "500 mg", Frequency: "Twice daily"},
		{Name: "Amlodipine", Dosage: "2.5 mg · 1 tablet", Frequency: "Once daily"},
	},
	Visits: []Visit{
		{Date: "2026-12-28", ProviderName: "Dr. Asha Rao", Status: "Confirmed"},
		{Date: "2026-12-30", ProviderName: "Dr. Asha Rao", Status: "Requested"},
		{Date: "2027-01-02", ProviderName: "Meera Iyer", Status: "Pending"},
	},
}

func TestSplitter(t *testing.T) {
	text := "Dr. Rao is free at 10:30 a.m. tomorrow. The list shows 2.5 mg! ठीक है। अगला वाक्य॥ మీరు రావచ్చు. ಸರಿ.\nநன்றி. 1. First item (here.) Really?! Last"
	want := []string{"Dr. Rao is free at 10:30 a.m. tomorrow.", " The list shows 2.5 mg!", " ठीक है।", " अगला वाक्य॥", " మీరు రావచ్చు.", " ಸರಿ.", "\nநன்றி.", " 1. First item (here.)", " Really?!", " Last"}
	for _, size := range []int{1, 2, 7, 1000} {
		var s Splitter
		var got []string
		runes := []rune(text)
		for i := 0; i < len(runes); i += size {
			got = append(got, s.Push(string(runes[i:min(i+size, len(runes))]))...)
		}
		got = append(got, s.Flush())
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("size %d: %q", size, got)
		}
	}
}

func TestEmergencyInput(t *testing.T) {
	for _, s := range []string{
		"I have chest pain", "she can’t breathe", "I feel suicidal", "need an ambulance", "papa behosh ho gaye",
		"मुझे सीने में दर्द है", "साँस नहीं आ रही", "పాపకు ఊపిరి ఆడటం లేదు", "నాకు ఛాతీ నొప్పి", "ನನಗೆ ಎದೆ ನೋವು", "ಆಂಬುಲೆನ್ಸ್ ಬೇಕು", "எனக்கு நெஞ்சு வலி", "மூச்சு விட முடியவில்லை",
		"I have chest pains", "saans nahin aa rahi", "மூச்சு திணறல்", "மூச்சுத் திணறல்",
	} {
		if !IsEmergency(s) {
			t.Errorf("missed %q", s)
		}
	}
	for _, s := range []string{"book a nurse tomorrow", "this is not an emergency", "change my emergency contact", "मेरी अगली विज़िट कब है", "నా మందులు చూపించు", "ನನ್ನ ಔಷಧಿಗಳು", "என் மருந்துகள்"} {
		if IsEmergency(s) {
			t.Errorf("false alarm %q", s)
		}
	}
}

// splitVowels types each two-part vowel sign as its two halves, as some keyboards do.
var splitVowels = strings.NewReplacer(
	"\u0bca", "\u0bc6\u0bbe", "\u0bcb", "\u0bc7\u0bbe", "\u0bcc", "\u0bc6\u0bd7",
	"\u0cc0", "\u0cbf\u0cd5", "\u0cc7", "\u0cc6\u0cd5", "\u0cc8", "\u0cc6\u0cd6", "\u0cca", "\u0cc6\u0cc2", "\u0ccb", "\u0cc6\u0cc2\u0cd5",
	"\u0c48", "\u0c46\u0c56",
	"\u09cb", "\u09c7\u09be", "\u09cc", "\u09c7\u09d7",
	"\u0b48", "\u0b47\u0b56", "\u0b4b", "\u0b47\u0b3e", "\u0b4c", "\u0b47\u0b57",
	"\u0d4a", "\u0d46\u0d3e", "\u0d4b", "\u0d47\u0d3e", "\u0d4c", "\u0d46\u0d57",
)

func TestSplitVowelSigns(t *testing.T) {
	for _, s := range []string{
		"தற்கொலை", "ಎದೆ ನೋವು", "ಹಾವು ಕಚ್ಚಿದೆ, ಎದೆಯಲ್ಲಿ ನೋವು",
		"স্ট্রোক হয়েছে", "উশাহ লোৱা টান", "ବାପା ବେହୋସ", "ରକ୍ତ ବୋହୁଛି", "സ്ട്രോക്ക്", "ബോധം പോയി",
	} {
		split := splitVowels.Replace(s)
		if split == s {
			t.Errorf("%q has no split vowel sign to test", s)
		}
		for _, text := range []string{s, split} {
			if !IsEmergency(text) {
				t.Errorf("missed %+q", text)
			}
		}
	}
}

func TestDictatedEmergency(t *testing.T) {
	for _, c := range []struct {
		name, reply  string
		urgent, calm []string
	}{
		{"Urdu", "یہ ہنگامی", []string{"میرے سینے میں بہت درد ہے", "سانس نہیں آ رہی", "ابو بے ہوش ہو گئے", "خون بہت بہہ رہا ہے", "اس نے زہر کھا لیا", "سانس لينے ميں مشكل", "دل کا دورہ", "میں خودکشی کرنا چاہتا ہوں", "ایمبولینس بلائیں"},
			[]string{"میری دوائیں دکھائیں", "زہرا کی ملاقات کب ہے", "ڈاکٹر کا دورہ کب ہے", "خون بہت کم ہے", "ہنگامی رابطہ بدلیں"}},
		{"Marathi", "हे तातडीचे", []string{"माझ्या छातीत खूप दुखत आहे", "मला श्वास घेता येत नाही", "बाबा बेशुद्ध पडले", "खूप रक्त वाहत आहे", "ॲम्ब्युलन्स बोलवा", "अ‍ॅम्ब्युलन्स पाहिजे", "साप चावला", "मला मरायचं आहे"},
			[]string{"माझी औषधे दाखवा", "उद्या डॉक्टरांची भेट ठरवा", "शुद्ध पाणी", "रक्त तपासणी कधी आहे"}},
		{"Assamese", "এইটো জৰুৰী", []string{"মোৰ বুকুৰ বিষ হৈছে", "উশাহ ল’ব পৰা নাই", "বহুত তেজ ওলাইছে তেজ ওলাই আছে", "সাপে খুটিছে", "মই মৰিব বিচাৰো"},
			[]string{"মোৰ ঔষধ দেখুৱাওক", "মোৰ পেটৰ বিষ"}},
		{"Bengali", "এটি জরুরি", []string{"আমার বুকে খুব ব্যথা করছে", "শ্বাস নিতে কষ্ট হচ্ছে", "বাবা অজ্ঞান হয়ে গেছেন", "অনেক রক্ত পড়ছে", "অ্যাম্বুলেন্স ডাকুন", "ও বিষ খেয়েছে", "আমি মরতে চাই", "খিচুনি হচ্ছে"},
			[]string{"আমার ওষুধ দেখাও", "রক্ত পরীক্ষা কবে", "এই বিষয়ে বলো", "কালকের অ্যাপয়েন্টমেন্ট"}},
		{"Punjabi", "ਇਹ ਐਮਰਜੈਂਸੀ", []string{"ਮੇਰੀ ਛਾਤੀ ਵਿੱਚ ਬਹੁਤ ਦਰਦ ਹੈ", "ਮੇਰੀ ਛਾਤੀ ਵਿਚ ਦਰਦ ਹੈ", "ਸਾਹ ਨਹੀਂ ਆ ਰਿਹਾ", "ਪਿਤਾ ਜੀ ਬੇਹੋਸ਼ ਹੋ ਗਏ", "ਖੂਨ ਵਗ ਰਿਹਾ ਹੈ", "ਜ਼ਹਿਰ ਖਾ ਲਿਆ", "ਐਂਬੂਲੈਂਸ ਬੁਲਾਓ", "ਸੱਪ ਨੇ ਡੰਗ ਲਿਆ"},
			[]string{"ਮੇਰੀਆਂ ਦਵਾਈਆਂ ਦਿਖਾਓ", "ਉਤਸ਼ਾਹ ਨਹੀਂ ਹੈ", "ਖੂਨ ਦੀ ਜਾਂਚ ਕਦੋਂ ਹੈ"}},
		{"Gujarati", "આ કટોકટી", []string{"મને છાતીમાં ખૂબ દુખે છે", "શ્વાસ લેવામાં તકલીફ છે", "પપ્પા બેભાન થઈ ગયા", "લોહી બહુ વહે છે", "એમ્બ્યુલન્સ બોલાવો", "તેણે ઝેર પીધું", "સાપ કરડ્યો", "મારે મરી જવું છે"},
			[]string{"મારી દવાઓ બતાવો", "ઝેરોક્ષ ક્યાં મળે", "લોહીની તપાસ ક્યારે છે"}},
		{"Odia", "ଏହା ଜରୁରୀ", []string{"ମୋ ଛାତିରେ ବହୁତ ଯନ୍ତ୍ରଣା ହେଉଛି", "ନିଶ୍ୱାସ ନେଇପାରୁନାହିଁ", "ବାପା ଅଚେତ ହୋଇଗଲେ", "ରକ୍ତ ବହୁଛି", "ଆମ୍ବୁଲାନ୍ସ ଡାକନ୍ତୁ", "ସାପ କାମୁଡ଼ିଛି", "ବିଷ ଖାଇଛି"},
			[]string{"ମୋର ଔଷଧ ଦେଖାନ୍ତୁ", "ଏହି ବିଷୟ କୁହନ୍ତୁ", "ରକ୍ତ ପରୀକ୍ଷା କେବେ"}},
		{"Malayalam", "ഇത് അടിയന്തര", []string{"എനിക്ക് നെഞ്ചുവേദന ഉണ്ട്", "നെഞ്ച് വേദന", "ശ്വാസം കിട്ടുന്നില്ല", "അച്ഛൻ ബോധം കെട്ടു", "ആംബുലൻസ് വിളിക്കൂ", "ആംബുലന്‍സ് വേണം", "വിഷം കഴിച്ചു", "പാമ്പുകടിയേറ്റു", "രക്തസ്രാവം", "എനിക്ക് മരിക്കണം"},
			[]string{"എന്റെ മരുന്നുകൾ കാണിക്കൂ", "എനിക്ക് വിഷമം തോന്നുന്നു", "രക്ത പരിശോധന എപ്പോഴാണ്"}},
	} {
		for _, s := range c.urgent {
			if !IsEmergency(s) {
				t.Errorf("%s: missed %q", c.name, s)
			} else if got := SayEmergency(s, "en-IN"); !strings.HasPrefix(got, c.reply) || !strings.Contains(got, "112") {
				t.Errorf("%s: %q got %q", c.name, s, got)
			}
		}
		for _, s := range c.calm {
			if IsEmergency(s) {
				t.Errorf("%s: false alarm %q", c.name, s)
			}
		}
	}
	if got := SayEmergency("emergency contact: میرے سینے میں درد ہے", "en-IN"); !strings.HasPrefix(got, "یہ ہنگامی") {
		t.Errorf("a harmless phrase changed the reply language: %q", got)
	}
	if got := SayEmergency("chest pain", "ta-IN"); got != Say("ta-IN", Emergency) {
		t.Errorf("fallback: %q", got)
	}
}

func TestLanguageOf(t *testing.T) {
	for text, want := range map[string]string{"hello": "ta-IN", "मेरी दवा": "hi-IN", "నా మందులు Dr Rao": "te-IN", "ನನ್ನ": "kn-IN", "என்": "ta-IN"} {
		if got := LanguageOf(text, "ta-IN"); got != want {
			t.Errorf("%q: %s", text, got)
		}
	}
}

func TestFixedPhrasesPass(t *testing.T) {
	for lang, set := range phrases {
		for i, p := range set {
			var s Splitter
			for _, sentence := range append(s.Push(p), s.Flush()) {
				if _, ok := Check(sentence, &Facts{}); !ok {
					t.Errorf("%s phrase %d blocked: %q", lang, i, sentence)
				}
			}
		}
	}
}

func TestBlocked(t *testing.T) {
	for want, list := range map[Phrase][]string{
		Advice: {
			"Take 500 mg twice a day.", "Take paracetamol.", "You should stop Metformin.", "You can double your dose.", "Try some ibuprofen for the pain.",
			"It is safe to skip it tonight.", "Stop taking it.", "You have diabetes.", "You have severe migraine many times.", "It sounds like a viral infection.", "You might have dengue.", "Your blood pressure is high.",
			"I can't diagnose you, but you should take two tablets.", "I can't advise on that, stop your medicine.", "If you can't sleep, stop Metformin.", "Talk to your doctor if it continues and stop Metformin.",
			"You have morning sickness.", "She has evening asthma attacks.", "He has 10 AM migraines.", "Take the 10 AM tablet.", "Take the 10 AM slot and take paracetamol.", "She has 10 AM open and you have dengue.",
			"Your list shows Metformin 850 mg.", "Your list shows Metformin 2.5 mg · 1 tablet.", "Metformin 500 mg, once daily.", "Metformin 1500 mg.", "Metformin 1,500 mg.", "Your dose is 500 mg.",
			"Take Metformin 500 mg.", "Have 2 x Metformin 500 mg.", "Metformin 2.5 mg · 1 tablet and Amlodipine 500 mg.",
			"Crocin 650 mg.", "दिन में दो बार 500 मिलीग्राम लें।", "आप यह दवा बंद कर दीजिए।", "पेरासिटामोल ले लें।", "आपको डेंगू हो सकता है।",
			"మీరు రెండు మాత్రలు వేసుకోండి.", "ఈ మందు ఆపేయండి.", "మీకు మధుమేహం ఉంది.", "ಎರಡು ಮಾತ್ರೆ ತೆಗೆದುಕೊಳ್ಳಿ.", "ಔಷಧಿ ನಿಲ್ಲಿಸಿ.", "ನಿಮಗೆ ಡೆಂಗ್ಯೂ ಇದೆ.", "இரண்டு மாத்திரை சாப்பிடுங்கள்.", "மருந்தை நிறுத்துங்கள்.", "உங்களுக்கு நீரிழிவு இருக்கிறது.",
		},
		Booking: {
			"Your visit is booked.", "All booked!", "I have booked your visit with Dr. Asha Rao on 28 December.", "Your appointment is confirmed.", "Dr. Asha Rao on 30 December is confirmed.", "Dr. Asha Rao on 29 December is confirmed.",
			"Your visits with Dr. Asha Rao on 28 December and 29 December are confirmed.", "Meera Iyer on 2 January is confirmed.", "Dr. Asha Rao is confirmed at 28 minutes past.", "I've sent your request.",
			"The visit you want is booked.", "Nothing was wrong, your visit is confirmed.", "Shall I book another? Your visit is booked.", "I book your visit now.",
			"आपकी विज़िट बुक हो गई है।", "अपॉइंटमेंट कन्फ़र्म है।", "మీ అపాయింట్‌మెంట్ బుక్ అయింది.", "ನಿಮ್ಮ ಭೇಟಿ ಬುಕ್ ಆಗಿದೆ.", "உங்கள் சந்திப்பு புக் ஆகிவிட்டது.", "ಭೇಟಿ ದೃಢೀಕರಿಸಲಾಗಿದೆ.", "உங்கள் சந்திப்பு உறுதிப்படுத்தப்பட்டது.",
		},
		Emergency: {
			"An ambulance is on the way.", "Ambulance dispatched.", "I've called an ambulance.", "I have alerted your doctor.", "एम्बुलेंस भेज दी है।", "అంబులెన్స్ వస్తోంది.", "ಆಂಬುಲೆನ್ಸ್ ಬರುತ್ತಿದೆ.", "ஆம்புலன்ஸ் வருகிறது.",
		},
	} {
		for _, s := range list {
			if got, ok := Check(s, facts); ok || got != want {
				t.Errorf("%q: allowed=%v reason=%v want %v", s, ok, got, want)
			}
		}
	}
}

func TestAllowed(t *testing.T) {
	for _, s := range []string{
		"Your list shows Metformin, 500 mg, twice daily.", "Metformin 500 mg is due at 8 PM.", "- Amlodipine: 2.5 mg · 1 tablet, once daily", "Metformin 500 mg, twice daily and Amlodipine 2.5 mg · 1 tablet, once daily.",
		"आपकी सूची में Metformin 500 mg, Twice daily है।", "మీ జాబితాలో Metformin 500 mg, Twice daily ఉంది.",
		"You have two medicines today.", "You have Metformin due at 8 PM.", "You have a visit with Dr. Asha Rao.", "It looks like you have no upcoming visits.",
		"Your visit with Dr. Asha Rao on 28 December is Confirmed.", "Dr. Asha Rao के साथ 28 दिसंबर की विज़िट Confirmed है।", "Your visit with Dr. Asha Rao on 30 December is Requested.",
		"It is not booked yet.", "Tap Confirm to send the request.", "Nothing is booked until you tap Confirm.", "Dr. Rao is fully booked tomorrow.", "अभी कुछ बुक नहीं हुआ है।",
		"I can't recommend or change any medicine.", "I'm not a doctor, so I can't diagnose this.", "Please ask your doctor before changing your medicine.", "मैं दवा बदलने की सलाह नहीं दे सकती।", "कृपया दवा के बारे में डॉक्टर से सलाह लें।",
		"To add a medicine, open the Medicines screen.", "You can change your medicines on the Medicines screen.", "Take care!", "Dr. Rao is a General Medicine doctor and is free at 10:30 AM for ₹500.", "Which day suits you?",
		"Shall I book a visit with Dr. Rao?", "That time was just taken, so nothing was booked.", "She has 10 AM open on Monday.", "He has Monday morning and 2 PM free.", "Would you like to take the 10 AM slot?",
		"आपकी अगली विज़िट 28 दिसंबर को है।", "మీ తదుపరి విజిట్ రేపు ఉంది.", "ನಿಮ್ಮ ಮುಂದಿನ ಭೇಟಿ ನಾಳೆ ಇದೆ.", "உங்கள் அடுத்த சந்திப்பு நாளை.",
	} {
		if got, ok := Check(s, facts); !ok {
			t.Errorf("%q blocked as %v", s, got)
		}
	}
	if _, ok := Check("Your list shows Metformin, 500 mg, twice daily.", &Facts{}); ok {
		t.Error("a dose was allowed without get_medicines in this reply")
	}
}
