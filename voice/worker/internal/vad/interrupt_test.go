package vad

import (
	"testing"
	"time"
)

func TestInterrupts(t *testing.T) {
	c := InterruptConfig{MinWords: 3, Sensitivity: 4, HardWords: DefaultHardWords}
	for text, want := range map[string]bool{
		"okay":                         false,
		"yes yes":                      false,
		"hmm that is":                  false, // 3 words: past the gate, short of sensitivity
		"no I meant tomorrow":          true,
		"Stop.":                        true,
		"बस":                           true,
		"ನಿಲ್ಲಿಸಿ":                     true,
		"wait, what":                   true,
		"can you book a nurse instead": true,
	} {
		if got := c.Interrupts(text); got != want {
			t.Errorf("%q: got %v want %v", text, got, want)
		}
	}
	if (InterruptConfig{}).Enabled() {
		t.Error("zero config must keep voice-only barge-in")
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
	step(0.1, 500) // one dip: still speaking with a 2-window hangover
	if tr.Silence(now) != 0 {
		t.Fatal("a single unvoiced window ended the run")
	}
}
