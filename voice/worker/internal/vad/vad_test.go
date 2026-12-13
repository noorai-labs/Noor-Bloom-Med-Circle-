package vad

import (
	"testing"
	"time"
)

const win = 32 * time.Millisecond

func feed(t *Turn, now time.Time, prob float32, d time.Duration) (time.Time, []Event) {
	var evs []Event
	for end := now.Add(d); now.Before(end); now = now.Add(win) {
		if e := t.Observe(prob, 1000, now); e != None {
			evs = append(evs, e)
		}
	}
	return now, evs
}

func TestMidSentencePause(t *testing.T) {
	tr := NewTurn(DefaultTurnConfig())
	now, evs := feed(tr, time.Unix(0, 0), 0.9, 600*time.Millisecond)
	if len(evs) != 1 || evs[0] != SpeechStarted {
		t.Fatalf("events %v", evs)
	}
	now, _ = feed(tr, now, 0.0, 700*time.Millisecond)
	if tr.ShouldEnd(now, true, "I want to book") {
		t.Fatal("unfinished phrase ended the turn after 700 ms")
	}
	now, evs = feed(tr, now, 0.9, 400*time.Millisecond)
	if len(evs) != 0 {
		t.Fatalf("resumed speech must not start a new turn: %v", evs)
	}
	now, _ = feed(tr, now, 0.0, 500*time.Millisecond)
	if !tr.ShouldEnd(now, true, "I want to book a nurse") {
		t.Fatal("complete phrase should end the turn")
	}
}

func TestBargeInOnlyWhileAgentTalks(t *testing.T) {
	tr := NewTurn(DefaultTurnConfig())
	tr.AgentTalking = true
	_, evs := feed(tr, time.Unix(0, 0), 0.9, 150*time.Millisecond)
	if len(evs) != 0 {
		t.Fatalf("barge-in before 200 ms: %v", evs)
	}
	tr2 := NewTurn(DefaultTurnConfig())
	tr2.AgentTalking = true
	_, evs = feed(tr2, time.Unix(0, 0), 0.9, 300*time.Millisecond)
	if len(evs) != 1 || evs[0] != BargeIn {
		t.Fatalf("want one BargeIn, got %v", evs)
	}
	tr3 := NewTurn(DefaultTurnConfig())
	_, evs = feed(tr3, time.Unix(0, 0), 0.9, 300*time.Millisecond)
	if len(evs) != 1 || evs[0] != SpeechStarted {
		t.Fatalf("want SpeechStarted, got %v", evs)
	}
}

func TestMaxSilenceBound(t *testing.T) {
	tr := NewTurn(DefaultTurnConfig())
	now, _ := feed(tr, time.Unix(0, 0), 0.9, 300*time.Millisecond)
	now, _ = feed(tr, now, 0, 1500*time.Millisecond)
	if tr.ShouldEnd(now, false, "") {
		t.Fatal("ended without a final transcript before MaxSilence")
	}
	now, _ = feed(tr, now, 0, 600*time.Millisecond)
	if !tr.ShouldEnd(now, false, "") {
		t.Fatal("MaxSilence must end the turn")
	}
}

func TestComplete(t *testing.T) {
	for text, want := range map[string]bool{
		"I want to book":          false,
		"I want to book a nurse.": true,
		"open my medicines":       true,
		"मुझे डॉक्टर के":          false,
		"मुझे डॉक्टर चाहिए":       true,
		"um,": false,
		"":    false,
	} {
		if got := Complete(text); got != want {
			t.Errorf("Complete(%q)=%v want %v", text, got, want)
		}
	}
}
