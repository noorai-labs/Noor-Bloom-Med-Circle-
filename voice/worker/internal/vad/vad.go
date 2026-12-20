package vad

import (
	"strings"
	"time"
	"unicode"
)

type Model interface {
	Prob(window []float32) (float32, error)
	Reset()
	Close()
}

type Factory interface {
	New() (Model, error)
	Name() string
}

type Energy struct{ Threshold float64 }

type energyModel struct{ t float64 }

func (e Energy) New() (Model, error) { return &energyModel{t: e.Threshold}, nil }
func (Energy) Name() string          { return "energy-dev" }

func (m *energyModel) Prob(w []float32) (float32, error) {
	var sum float64
	for _, s := range w {
		sum += float64(s) * float64(s)
	}
	rms := sum / float64(len(w))
	if rms >= m.t*m.t {
		return 0.95, nil
	}
	return 0.02, nil
}
func (m *energyModel) Reset() {}
func (m *energyModel) Close() {}

type TurnConfig struct {
	SpeechThreshold  float32
	SilenceThreshold float32
	MinSpeech        time.Duration
	EndSilence       time.Duration
	IncompleteExtra  time.Duration
	MaxSilence       time.Duration
	BargeIn          time.Duration
	MinRMS       float32
	SpeechRMSMin float32
	MinSilenceWindows int
}

func DefaultTurnConfig() TurnConfig {
	return TurnConfig{
		SpeechThreshold:   0.5,
		SilenceThreshold:  0.35,
		MinSpeech:         96 * time.Millisecond,
		EndSilence:        450 * time.Millisecond,
		IncompleteExtra:   1400 * time.Millisecond,
		MaxSilence:        2 * time.Second,
		BargeIn:           200 * time.Millisecond,
		MinSilenceWindows: 1,
	}
}

type Event int

const (
	None Event = iota
	SpeechStarted
	BargeIn
)

type Turn struct {
	cfg          TurnConfig
	speaking     bool
	inTurn       bool
	runStart     time.Time
	lastVoice    time.Time
	bargeFired   bool
	silent       int
	AgentTalking bool
}

func NewTurn(cfg TurnConfig) *Turn { return &Turn{cfg: cfg} }

func (t *Turn) Observe(prob, rms float32, now time.Time) Event {
	gate := t.cfg.MinRMS
	if t.speaking {
		gate = t.cfg.SpeechRMSMin
	}
	voiced := rms >= gate && (prob >= t.cfg.SpeechThreshold || (t.speaking && prob >= t.cfg.SilenceThreshold))
	if !voiced {
		if t.speaking {
			if t.silent++; t.silent < t.cfg.MinSilenceWindows {
				return None
			}
		}
		t.speaking = false
		t.bargeFired = false
		return None
	}
	t.silent = 0
	if !t.speaking {
		t.speaking = true
		t.runStart = now
	}
	t.lastVoice = now
	run := now.Sub(t.runStart)
	if t.AgentTalking && !t.bargeFired && run >= t.cfg.BargeIn {
		t.bargeFired = true
		t.inTurn = true
		return BargeIn
	}
	if !t.inTurn && !t.AgentTalking && run >= t.cfg.MinSpeech {
		t.inTurn = true
		return SpeechStarted
	}
	return None
}

func (t *Turn) InTurn() bool { return t.inTurn }

func (t *Turn) Silence(now time.Time) time.Duration {
	if t.speaking || t.lastVoice.IsZero() {
		return 0
	}
	return now.Sub(t.lastVoice)
}

func (t *Turn) ShouldEnd(now time.Time, transcriptFinal bool, text string) bool {
	if !t.inTurn || t.speaking {
		return false
	}
	s := t.Silence(now)
	if s >= t.cfg.MaxSilence {
		return true
	}
	if !transcriptFinal || strings.TrimSpace(text) == "" {
		return false
	}
	if s < t.cfg.EndSilence {
		return false
	}
	return Complete(text) || s >= t.cfg.EndSilence+t.cfg.IncompleteExtra
}

func (t *Turn) EndTurn() {
	t.inTurn = false
	t.bargeFired = false
}

var trailing = map[string]bool{
	"a": true, "an": true, "the": true, "to": true, "and": true, "or": true, "for": true, "with": true,
	"of": true, "at": true, "on": true, "in": true, "my": true, "your": true, "is": true, "but": true,
	"book": true, "see": true, "schedule": true, "need": true, "want": true, "like": true, "um": true,
	"uh": true, "so": true, "because": true, "about": true, "from": true, "some": true, "this": true,
	"के": true, "का": true, "की": true, "को": true, "से": true, "में": true, "और": true, "या": true,
	"लिए": true, "मुझे": true, "है": false,
}

func Complete(text string) bool {
	text = strings.TrimSpace(text)
	if text == "" {
		return false
	}
	if strings.HasSuffix(text, "...") || strings.HasSuffix(text, "…") || strings.HasSuffix(text, ",") {
		return false
	}
	words := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return unicode.IsSpace(r) || (unicode.IsPunct(r) && r != '\'')
	})
	if len(words) == 0 {
		return false
	}
	return !trailing[words[len(words)-1]]
}
