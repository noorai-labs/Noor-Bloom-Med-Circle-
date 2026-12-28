package vad

import (
	"testing"
	"time"
)

func TestInterrupts(t *testing.T) {
	c := InterruptConfig{MinWords: 2, HardWords: DefaultHardWords}
	reply := "माफ़ कीजिए, शायद आवाज़ कट गई थी। मैं आपको डॉक्टर दिखा सकती हूँ।"
	for _, tc := range []struct {
		text, reply       string
		partial, finished bool
	}{
		{"okay", "", false, false},
		{"yes yes", "", false, false},
		{"हाँ जी, ठीक है", "", false, false},
		{"సరే", "", false, false},
		{"thank you", "", false, false},
		{"", "", false, false},
		{"tomorrow", "", false, true},
		{"book visit", "", true, true},
		{"कौन हुआ तुम?", reply, true, true},
		{"no I meant tomorrow", "", true, true},
		{"Stop.", "", true, true},
		{"बस", "", true, true},
		{"ನಿಲ್ಲಿಸಿ", "", true, true},
		{"wait, what", "", true, true},
		{"कीजिए। शायद आवाज कट गई थी। मैं आपको", reply, false, false},
		{"शायद आवाज कट गई थी मैं आपको डॉटर", reply, false, false},
		{"can you book a nurse instead", "I can book a visit. Can you pick a day?", true, true},
		{"please wait for the doctor", "Please wait for the doctor to join.", false, false},
	} {
		if got := c.Interrupts(tc.text, tc.reply, false); got != tc.partial {
			t.Errorf("%q while speaking: got %v", tc.text, got)
		}
		if got := c.Interrupts(tc.text, tc.reply, true); got != tc.finished {
			t.Errorf("%q finished: got %v", tc.text, got)
		}
	}
	if (InterruptConfig{}).Enabled() || (InterruptConfig{}).Interrupts("book a visit", "", true) {
		t.Error("zero config must not use words")
	}
}

func TestRMSGateAndHangover(t *testing.T) {
	cfg := DefaultTurnConfig()
	cfg.MinRMS, cfg.SpeechRMSMin, cfg.MinSilenceWindows, cfg.MinSpeech = 100, 100, 2, 32*time.Millisecond
	tr := NewTurn(cfg)
	now := time.Now()
	step := func(prob, rms float32) Event { now = now.Add(32 * time.Millisecond); return tr.Observe(prob, rms, now) }
	if step(0.99, 50) != None || step(0.99, 50) != None || tr.InTurn() {
		t.Fatal("quiet windows must not start a turn, however confident the model")
	}
	step(0.99, 500)
	if step(0.99, 500) != SpeechStarted {
		t.Fatal("loud speech should start a turn")
	}
	step(0.1, 500)
	if tr.Silence(now) != 0 {
		t.Fatal("a single unvoiced window ended the run")
	}
}
