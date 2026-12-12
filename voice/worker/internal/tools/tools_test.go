package tools

import "testing"

func TestOperationIDMatchesBackend(t *testing.T) {
	// Expected value computed with backend/voice-agent/security.ts uuidv5.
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

func offer() *Offer { return &Offer{ID: "vo_1", ExpiresMs: 10_000} }

func TestEarlyYesAsksAgain(t *testing.T) {
	var b Booking
	b.Offered(offer(), 5)
	b.Ack(5, "") // heard, not shown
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
	b.Ack(5, "") // old segment does not count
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
