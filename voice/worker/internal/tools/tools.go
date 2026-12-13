// Package tools defines what the model may ask for, and the deterministic booking
// confirmation state machine. The model can propose; only an explicit, final
// "yes" to the current, fully presented offer sends a booking request.
package tools

import (
	"crypto/sha1"
	"encoding/hex"
	"strings"
	"unicode"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
)

// BookingNamespace must equal VOICE_BOOKING_NAMESPACE in backend/voice-agent/security.ts.
const BookingNamespace = "6f0c1d2e-8b7a-5c4d-9e3f-2a1b0c9d8e7f"

// UUIDv5 per RFC 4122 (SHA-1 name-based).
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

// OperationID derives the idempotency key from the original session and the immutable offer.
func OperationID(sessionID, offerID string) string {
	return UUIDv5(BookingNamespace, sessionID+":"+offerID)
}

// Navigation destinations the app knows. Anything else is rejected.
var Destinations = map[string]bool{
	"home": true, "appointments": true, "medicines": true, "records": true,
	"discover": true, "profile": true, "support": true,
}

// Specs are the only functions the model can call.
var Specs = []llm.ToolSpec{
	{
		Name:        "find_slots",
		Description: "Find open visit times with verified doctors or nurses in the next week. Returns numbered options.",
		Parameters: map[string]any{"type": "object", "properties": map[string]any{
			"provider_kind": map[string]any{"type": "string", "enum": []string{"Doctor", "Nurse"}},
			"date":          map[string]any{"type": "string", "description": "Earliest date, YYYY-MM-DD"},
		}},
	},
	{
		Name:        "propose_offer",
		Description: "Show one option from the latest find_slots result on screen for the caller to confirm. Does not book.",
		Parameters: map[string]any{"type": "object", "required": []string{"option", "service"}, "properties": map[string]any{
			"option":  map[string]any{"type": "integer", "description": "Option number from find_slots, starting at 1"},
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

// ---- Confirmation classifier. Deterministic; the model never decides consent.

type Answer int

const (
	Unclear Answer = iota
	Yes
	No
)

var yesWords = map[string]bool{
	"yes": true, "yeah": true, "yep": true, "yup": true, "sure": true, "confirm": true, "correct": true,
	"ok": true, "okay": true, "please": true, "proceed": true, "right": true, "fine": true, "send": true, "book": true, "it": true, "do": true, "go": true, "ahead": true, "that's": true,
	"हाँ": true, "हां": true, "जी": true, "हाँजी": true, "ठीक": true, "है": true, "भेज": true, "दो": true, "दीजिए": true, "कर": true, "बुक": true, "haan": true, "ha": true, "theek": true,
}

var yesCore = map[string]bool{
	"yes": true, "yeah": true, "yep": true, "yup": true, "sure": true, "confirm": true, "correct": true, "ok": true, "okay": true, "proceed": true,
	"हाँ": true, "हां": true, "ठीक": true, "haan": true,
}

var noWords = map[string]bool{
	"no": true, "nope": true, "not": true, "don't": true, "dont": true, "cancel": true, "stop": true, "wait": true, "change": true,
	"different": true, "another": true, "other": true, "later": true, "maybe": true, "hmm": true, "um": true, "but": true, "instead": true,
	"नहीं": true, "मत": true, "रुको": true, "रुकिए": true, "बदलो": true, "दूसरा": true, "शायद": true, "बाद": true, "nahi": true,
}

// Classify reads a final transcript. Yes only for a short, unhedged affirmation;
// any hesitation, negation or extra request is not consent.
func Classify(text string) Answer {
	words := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return unicode.IsSpace(r) || (unicode.IsPunct(r) && r != '\'') || r == '।'
	})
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
	if !core || len(words) > 6 {
		return Unclear
	}
	for _, w := range words {
		if !yesWords[w] {
			return Unclear // "yes, and also ..." asks for something else
		}
	}
	return Yes
}

// ---- Booking state machine.

type OfferState int

const (
	NoOffer   OfferState = iota
	Offered              // on screen, readback not yet heard
	Presented            // readback played and the card was shown: may confirm
	Sending              // request in flight
)

// Offer is what the API returned for propose_offer.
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
	ReadbackSeq  int  // segment that reads the offer prompt
	ShownOnApp   bool // app acknowledged the card is visible
	ReadbackDone bool // app acknowledged the readback finished playing
}

// Offered records a new offer; any previous one is gone.
func (b *Booking) Offered(o *Offer, readbackSeq int) {
	*b = Booking{State: Offered, Offer: o, ReadbackSeq: readbackSeq}
}

// Ack applies playback and screen acknowledgements.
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

// Interrupted during readback: the caller did not hear the full offer.
func (b *Booking) Interrupted() {
	if b.State == Offered {
		b.Clear()
	}
}

func (b *Booking) Clear() { *b = Booking{} }

// Decision is what to do with a caller turn while an offer exists.
type Decision int

const (
	PassToModel Decision = iota // no actionable offer: normal conversation
	SendBooking                 // explicit yes to the presented offer
	Decline                     // explicit no: drop the offer, let the model continue
	AskAgain                    // ambiguous: ask again, never guess
)

// Decide handles one final caller turn. nowMs guards offer expiry.
func (b *Booking) Decide(text string, nowMs int64) Decision {
	if b.Offer == nil || b.State == NoOffer {
		return PassToModel
	}
	if b.Offer.ExpiresMs <= nowMs {
		b.Clear()
		return PassToModel
	}
	if b.State != Presented {
		// The caller spoke before hearing and seeing the full offer: never consent.
		// Treat it as an edit and drop the offer.
		answer := Classify(text)
		if answer == Yes && b.State == Offered {
			// An early "yes" (often a tap on the card) is not consent yet: re-present.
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
	// Ambiguous: the old presentation no longer counts. The pipeline speaks the
	// ask-again prompt and calls Represented with its segment.
	b.State, b.ReadbackDone = Offered, false
	return AskAgain
}

// Represented points confirmation at the new prompt segment after AskAgain.
func (b *Booking) Represented(seq int) { b.ReadbackSeq = seq }
