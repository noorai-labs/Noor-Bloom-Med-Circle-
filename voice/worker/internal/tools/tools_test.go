package tools

import "testing"

func TestOperationIDMatchesBackend(t *testing.T) {
	if got := OperationID("vs_test", "vo_test"); got != "98cb7d95-e512-5a3a-8a67-d83ef596ca13" {
		t.Fatalf("got %s", got)
	}
}

func TestClassify(t *testing.T) {
	cases := map[string]Answer{
		"yes":                    Yes,
		"Yes please.":            Yes,
		"okay go ahead":          Yes,
		"हाँ":                    Yes,
		"हाँ जी ठीक है":          Yes,
		"no":                     No,
		"नहीं":                   No,
		"a different time":       No,
		"yes but not today":      Unclear,
		"maybe":                  No,
		"yes and also my report": Unclear,
		"what":                   Unclear,
		"":                       Unclear,
	}
	for in, want := range cases {
		if got := Classify(in); got != want {
			t.Errorf("Classify(%q)=%v want %v", in, got, want)
		}
	}
}

func TestClassifyEveryLanguage(t *testing.T) {
	for want, list := range map[Answer][]string{
		Yes: {
			"Yes, send the request.", "yes please", "correct", "that's correct", "yes, confirm the request",
			"हाँ", "हां जी", "हाँ, कृपया भेज दीजिए", "ठीक है, कर दो", "haan",
			"అవును", "సరే", "అవును, దయచేసి పంపండి", "సరే అండి.", "avunu", "sare, pampandi",
			"ಹೌದು", "ಸರಿ", "ಹೌದು, ದಯವಿಟ್ಟು ಕಳುಹಿಸಿ", "howdu", "houdu, dayavittu kalisi",
			"ஆமாம்", "ஆம்", "சரி", "ஆமா, தயவுசெய்து அனுப்புங்கள்", "aama", "aamam sari",
			"అవు\u200cను", "\u200bஆமாம்\u200d!", "ಹ\u0ccc\u200cದು", "ஆமாம், க\u0bc7\u0bbeரிக்கையை அனுப்புங்கள்",
		},
		No: {
			"no", "don’t send it", "नहीं", "मत भेजो", "nahin",
			"వద్దు", "కాదు", "లేదు, వద్దండి", "పంపవద్దు", "vaddu",
			"ಬೇಡ", "ಇಲ್ಲ", "ಇಲ್ಲ, ಕಳುಹಿಸಬೇಡಿ", "beda",
			"வேண்டாம்", "இல்லை", "வேணாம், அனுப்பாதீங்க", "ಬ\u0cc6\u0cd5ಡ", "vendam",
		},
		Unclear: {
			"yes but not today", "yes no", "yes, what about Tuesday", "correct it", "correct the request", "yes, please correct the request", "the request", "send the request", "sorry", "sari",
			"हाँ लेकिन कल", "हाँ नहीं", "ठीक कर दो", "डॉक्टर कौन है",
			"అవును కానీ రేపు", "సరే, వద్దు", "అవునా", "సరి చేయండి", "నాకు జ్వరం ఉంది",
			"ಹೌದು ಆದರೆ ನಾಳೆ", "ಸರಿ ಬೇಡ", "ಹೌದಾ", "ಸರಿ ಮಾಡಿ", "ನನಗೆ ಜ್ವರ ಇದೆ",
			"ஆமாம் ஆனால் நாளை", "சரி வேண்டாம்", "சரியா", "சரி செய்யுங்கள்", "சரி பண்ணுங்க", "எனக்கு காய்ச்சல்",
		},
	} {
		for _, s := range list {
			if got := Classify(s); got != want {
				t.Errorf("Classify(%q)=%v want %v", s, got, want)
			}
		}
	}
}

func TestEveryCoreYesIsAYes(t *testing.T) {
	for w := range yesCore {
		if !yesWords[w] {
			t.Errorf("%q is in yesCore but not yesWords", w)
		}
		if got := Classify(w); got != Yes {
			t.Errorf("Classify(%q)=%v want Yes", w, got)
		}
	}
}

func offer() *Offer { return &Offer{ID: "vo_1", ExpiresMs: 10_000} }

func TestEarlyYesAsksAgain(t *testing.T) {
	var b Booking
	b.Offered(offer(), 5)
	b.Ack(5, "")
	if d := b.Decide("yes", 1); d != AskAgain {
		t.Fatalf("early yes: got %v, want AskAgain", d)
	}
	if b.Offer == nil || b.State != Offered || b.ReadbackDone {
		t.Fatal("early yes must keep the offer and require a fresh readback")
	}
	b.Ack(0, "vo_1")
	if b.State == Presented {
		t.Fatal("old readback ack counted after an early yes")
	}
	b.Represented(8)
	b.Ack(8, "")
	if b.State != Presented || b.Decide("yes", 1) != SendBooking {
		t.Fatal("yes after the new readback should book")
	}
}

func TestOtherTextBeforePresentedClears(t *testing.T) {
	var b Booking
	b.Offered(offer(), 5)
	if b.Decide("what about tuesday", 1) != PassToModel || b.Offer != nil {
		t.Fatal("an edit before presentation must drop the offer")
	}
	b.Offered(offer(), 5)
	if b.Decide("no", 1) != Decline || b.Offer != nil {
		t.Fatal("no before presentation must decline")
	}
}

func TestPresentedYesBooksOnce(t *testing.T) {
	var b Booking
	b.Offered(offer(), 5)
	b.Ack(5, "vo_1")
	if b.State != Presented {
		t.Fatal("not presented")
	}
	if b.Decide("yes", 1) != SendBooking {
		t.Fatal("yes should book")
	}
	if b.Decide("yes", 1) == SendBooking {
		t.Fatal("second yes booked again")
	}
}

func TestInterruptedReadbackClears(t *testing.T) {
	var b Booking
	b.Offered(offer(), 5)
	b.Interrupted()
	if b.Offer != nil {
		t.Fatal("interrupted readback must clear the offer")
	}
}

func TestAmbiguousRequiresNewAck(t *testing.T) {
	var b Booking
	b.Offered(offer(), 5)
	b.Ack(5, "vo_1")
	if b.Decide("yes but wait", 1) != AskAgain {
		t.Fatal("want AskAgain")
	}
	b.Represented(9)
	b.Ack(5, "")
	if b.State == Presented {
		t.Fatal("old ack re-presented the offer")
	}
	b.Ack(9, "")
	if b.State != Presented || b.Decide("yes", 1) != SendBooking {
		t.Fatal("yes after new prompt should book")
	}
}

func TestExpiredOffer(t *testing.T) {
	var b Booking
	b.Offered(offer(), 5)
	b.Ack(5, "vo_1")
	if b.Decide("yes", 10_000) != PassToModel || b.Offer != nil {
		t.Fatal("expired offer must not book")
	}
}
