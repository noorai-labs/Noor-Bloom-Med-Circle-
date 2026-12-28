package tools

import (
	"crypto/sha1"
	"encoding/hex"
	"regexp"
	"strings"
	"unicode"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/safety"
)

const BookingNamespace = "6f0c1d2e-8b7a-5c4d-9e3f-2a1b0c9d8e7f"

func UUIDv5(namespace, name string) string {
	ns, _ := hex.DecodeString(strings.ReplaceAll(namespace, "-", ""))
	h := sha1.New()
	h.Write(ns)
	h.Write([]byte(name))
	sum := h.Sum(nil)[:16]
	sum[6] = (sum[6] & 0x0f) | 0x50
	sum[8] = (sum[8] & 0x3f) | 0x80
	x := hex.EncodeToString(sum)
	return x[:8] + "-" + x[8:12] + "-" + x[12:16] + "-" + x[16:20] + "-" + x[20:]
}

func OperationID(sessionID, offerID string) string {
	return UUIDv5(BookingNamespace, sessionID+":"+offerID)
}

var Destinations = map[string]bool{
	"home": true, "appointments": true, "medicines": true, "records": true,
	"discover": true, "profile": true, "support": true,
}

// For leaves booking out for doctors, nurses and staff: the API refuses it from their accounts.
func For(books bool) []llm.ToolSpec {
	if books {
		return Specs
	}
	return Specs[2:]
}

var Specs = []llm.ToolSpec{
	{
		Name:        "find_slots",
		Description: "Find open visit times with verified doctors or nurses in the next week. Returns numbered options, each with every open time of one professional on one day.",
		Parameters: map[string]any{"type": "object", "properties": map[string]any{
			"provider_kind": map[string]any{"type": "string", "enum": []string{"Doctor", "Nurse"}},
			"date":          map[string]any{"type": "string", "description": "Earliest date, YYYY-MM-DD, from tomorrow. Leave out for the soonest times."},
		}},
	},
	{
		Name:        "propose_offer",
		Description: "Show one option from the latest find_slots result on screen for the caller to confirm. Does not book.",
		Parameters: map[string]any{"type": "object", "required": []string{"option", "time", "service"}, "properties": map[string]any{
			"option":  map[string]any{"type": "integer", "description": "Option number from find_slots, starting at 1"},
			"time":    map[string]any{"type": "string", "description": "One of that option's times, unchanged"},
			"service": map[string]any{"type": "string", "enum": []string{"Online Consultation", "Home Visit"}},
		}},
	},
	{
		Name:        "navigate",
		Description: "Open an app screen.",
		Parameters: map[string]any{"type": "object", "required": []string{"destination"}, "properties": map[string]any{
			"destination": map[string]any{"type": "string", "enum": []string{"home", "appointments", "medicines", "records", "discover", "profile", "support"}},
		}},
	},
	{
		Name:        "switch_language",
		Description: "Change the language of the call (speech recognition and Bloom's voice). Call only when the caller explicitly asks to talk in another language; never switch on your own. After it succeeds, reply in the new language.",
		Parameters: map[string]any{"type": "object", "required": []string{"language"}, "properties": map[string]any{
			"language": map[string]any{"type": "string", "enum": []string{"en-IN", "hi-IN", "te-IN", "kn-IN", "ta-IN"}, "description": "en-IN English, hi-IN Hindi, te-IN Telugu, kn-IN Kannada, ta-IN Tamil"},
		}},
	},
	{
		Name:        "end_call",
		Description: "End the call. Call only when the caller clearly asks to end, hang up or stop the call, or says goodbye. Say a short goodbye in the same reply.",
		Parameters:  map[string]any{"type": "object", "properties": map[string]any{}},
	},
	{
		Name:        "open_sos",
		Description: "Open the emergency help screen when the caller describes an emergency.",
		Parameters:  map[string]any{"type": "object", "properties": map[string]any{}},
	},
}

type Answer int

const (
	Unclear Answer = iota
	Yes
	No
)

func wordSet(text string) map[string]bool {
	set := map[string]bool{}
	for _, w := range words(text) {
		set[w] = true
	}
	return set
}

func words(text string) []string {
	return strings.FieldsFunc(strings.ToLower(safety.Fold(text)), func(r rune) bool {
		return unicode.IsSpace(r) || (unicode.IsPunct(r) && r != '\'')
	})
}

// Every word of a yes must be in yesWords, and at least one in yesCore.
var yesWords = wordSet(`
	yes yeah yep yup sure confirm correct ok okay please proceed right fine send book it do go ahead that's the request
	हाँ जी हाँजी ठीक है भेज दो दीजिए कर बुक कृपया haan ha theek
	అవును అవునండి సరే సరేనండి ఓకే అలాగే అండి హా కన్ఫర్మ్ దయచేసి ప్లీజ్ పంపండి పంపించండి పంపు చేయండి చెయ్యండి బుక్ రిక్వెస్ట్ avunu avunandi sare andi dayachesi pampandi pampinchandi cheyandi
	ಹೌದು ಸರಿ ಓಕೆ ಆಯ್ತು ಹಾ ಕನ್ಫರ್ಮ್ ದಯವಿಟ್ಟು ಪ್ಲೀಸ್ ಕಳುಹಿಸಿ ಕಳಿಸಿ ಮಾಡಿ ಬುಕ್ ರಿಕ್ವೆಸ್ಟ್ ವಿನಂತಿ ವಿನಂತಿಯನ್ನು howdu houdu haudu dayavittu kalisi kaluhisi madi
	ஆமா ஆமாம் ஆம் ஆமாங்க சரி சரிங்க ஓகே கன்ஃபார்ம் தயவுசெய்து ப்ளீஸ் அனுப்புங்கள் அனுப்புங்க அனுப்பு அனுப்பவும் செய்யுங்கள் பண்ணுங்க புக் ரிக்வெஸ்ட் கோரிக்கையை aama aamaa aamam amam sari anuppunga pannunga`)

// Romanised "sari" is left out: speech recognition also writes "sorry" that way.
var yesCore = wordSet(`
	yes yeah yep yup sure confirm correct ok okay proceed
	हाँ ठीक haan
	అవును అవునండి సరే సరేనండి ఓకే కన్ఫర్మ్ avunu avunandi sare
	ಹೌದು ಸರಿ ಓಕೆ ಕನ್ಫರ್ಮ್ howdu houdu haudu
	ஆமா ஆமாம் ஆம் ஆமாங்க சரி சரிங்க ஓகே கன்ஃபார்ம் aama aamaa aamam amam`)

var noWords = wordSet(`
	no nope not don't dont cancel stop wait change different another other later maybe hmm um but instead
	नहीं मत रुको रुकिए बदलो दूसरा शायद बाद nahi nahin
	వద్దు వద్దండి కాదు లేదు పంపవద్దు పంపకండి ఆపండి ఆగండి మార్చండి vaddu voddu vaddandi kaadu kadu ledu
	ಬೇಡ ಇಲ್ಲ ಅಲ್ಲ ಕಳುಹಿಸಬೇಡಿ ಕಳಿಸಬೇಡಿ ನಿಲ್ಲಿಸಿ ಬದಲಾಯಿಸಿ beda illa
	வேண்டாம் வேணாம் இல்லை இல்ல அனுப்பாதீங்க அனுப்பாதீர்கள் நிறுத்துங்கள் மாற்றுங்கள் vendam vendaam venaam illai`)

// "Correct it" asks for a change, although each of its words can be part of a yes.
var fixIt = regexp.MustCompile(safety.Fold(`(^| )(correct (it|the)|please correct|ठीक कर|ಸರಿ ಮಾಡಿ|சரி (செய்யுங்கள்|பண்ணுங்க))( |$)`))

func Classify(text string) Answer {
	words := words(text)
	if len(words) == 0 {
		return Unclear
	}
	core, neg := false, false
	for _, w := range words {
		if noWords[w] {
			neg = true
		}
		if yesCore[w] {
			core = true
		}
	}
	if neg {
		if !core && len(words) <= 6 {
			return No
		}
		return Unclear
	}
	if !core || len(words) > 6 || fixIt.MatchString(strings.Join(words, " ")) {
		return Unclear
	}
	for _, w := range words {
		if !yesWords[w] {
			return Unclear
		}
	}
	return Yes
}

type OfferState int

const (
	NoOffer OfferState = iota
	Offered
	Presented
	Sending
)

type Offer struct {
	ID          string         `json:"id"`
	PayloadHash string         `json:"payloadHash"`
	OperationID string         `json:"operationId"`
	ExpiresMs   int64          `json:"expiresMs"`
	Display     map[string]any `json:"display"`
}

type Booking struct {
	State        OfferState
	Offer        *Offer
	ReadbackSeq  int
	ShownOnApp   bool
	ReadbackDone bool
}

func (b *Booking) Offered(o *Offer, readbackSeq int) {
	*b = Booking{State: Offered, Offer: o, ReadbackSeq: readbackSeq}
}

func (b *Booking) Ack(playedSeq int, shownOfferID string) {
	if b.Offer == nil {
		return
	}
	if playedSeq != 0 && playedSeq == b.ReadbackSeq {
		b.ReadbackDone = true
	}
	if shownOfferID != "" && shownOfferID == b.Offer.ID {
		b.ShownOnApp = true
	}
	if b.State == Offered && b.ReadbackDone && b.ShownOnApp {
		b.State = Presented
	}
}

// Tapped counts the card as presented: whoever answers on screen has it in front of them.
func (b *Booking) Tapped() {
	if b.State == Offered && b.ShownOnApp {
		b.State = Presented
	}
}

func (b *Booking) Interrupted() {
	if b.State == Offered {
		b.Clear()
	}
}

func (b *Booking) Clear() { *b = Booking{} }

type Decision int

const (
	PassToModel Decision = iota
	SendBooking
	Decline
	AskAgain
)

func (b *Booking) Decide(text string, nowMs int64) Decision {
	if b.Offer == nil || b.State == NoOffer {
		return PassToModel
	}
	if b.Offer.ExpiresMs <= nowMs {
		b.Clear()
		return PassToModel
	}
	if b.State != Presented {
		answer := Classify(text)
		if answer == Yes && b.State == Offered {
			b.ReadbackDone = false
			return AskAgain
		}
		b.Clear()
		if answer == No {
			return Decline
		}
		return PassToModel
	}
	switch Classify(text) {
	case Yes:
		b.State = Sending
		return SendBooking
	case No:
		b.Clear()
		return Decline
	}
	b.State, b.ReadbackDone = Offered, false
	return AskAgain
}

func (b *Booking) Represented(seq int) { b.ReadbackSeq = seq }
