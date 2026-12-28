package safety

import (
	"reflect"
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
