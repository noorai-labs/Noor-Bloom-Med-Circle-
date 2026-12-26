package pipeline

import (
	"cmp"
	"context"
	"log/slog"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/safety"
)

// steps answers each model request with the next scripted event.
type steps struct {
	mu   sync.Mutex
	next []llm.Event
	reqs []llm.Request
}

func (s *steps) Name() string                        { return "mock" }
func (s *steps) Probe(context.Context, string) error { return nil }
func (s *steps) Stream(_ context.Context, req llm.Request, emit func(llm.Event) error) (llm.Usage, error) {
	s.mu.Lock()
	s.reqs = append(s.reqs, req)
	ev := llm.Event{Text: "Okay."}
	if len(s.next) > 0 {
		ev, s.next = s.next[0], s.next[1:]
	}
	s.mu.Unlock()
	return llm.Usage{}, emit(ev)
}

func propose(at string) llm.Event {
	return llm.Event{ToolCall: &llm.ToolCall{ID: "p", Name: "propose_offer", Args: map[string]any{"option": float64(1), "time": at, "service": "Online Consultation"}}}
}

func TestLaterTimeCanBeOffered(t *testing.T) {
	brain := &steps{next: []llm.Event{
		{ToolCall: &llm.ToolCall{ID: "f", Name: "find_slots", Args: map[string]any{}}},
		{Text: "There is a visit open at 10 AM and 2 PM."},
		propose("03:00 PM"), propose("02:00 PM"), {Text: "Sunday at 2 PM, shall I send it?"},
	}}
	ctl := &fakeControl{}
	e := newEnvLLM(t, []string{"Find me a doctor please", "The two o'clock one please"}, ctl, 20_000, brain)
	_, i := e.wait(0, 3*time.Second, segmentText(safety.Say("en-IN", safety.Greeting)))
	i = e.quiet(i)
	e.say(500 * time.Millisecond)
	_, i = e.wait(i, 5*time.Second, segmentText("There is a visit open at 10 AM and 2 PM."))
	i = e.quiet(i)
	e.say(500 * time.Millisecond)
	e.wait(i, 5*time.Second, segmentText("Sunday at 2 PM, shall I send it?"))

	ctl.mu.Lock()
	defer ctl.mu.Unlock()
	if len(ctl.offers) != 1 || ctl.offers[0]["time"] != "02:00 PM" {
		t.Fatalf("offers = %v, want only 02:00 PM", ctl.offers)
	}
	brain.mu.Lock()
	defer brain.mu.Unlock()
	if s := brain.reqs[2].System; !strings.Contains(s, `"times":["10:00 AM","02:00 PM"]`) || !strings.Contains(s, "Sunday, 20 December") {
		t.Fatal("the next turn must still see every open time")
	}
}

func TestOpenTimesFromOldCheckpoint(t *testing.T) {
	if got := openTimes(map[string]any{"time": "10:00 AM"}); len(got) != 1 || got[0] != "10:00 AM" {
		t.Fatal(got)
	}
}

type realModel struct {
	*llm.Sarvam
	model string
}

func (r realModel) Stream(ctx context.Context, req llm.Request, emit func(llm.Event) error) (llm.Usage, error) {
	req.Model = r.model
	return r.Sarvam.Stream(ctx, req, emit)
}

var clock = regexp.MustCompile(`\d{1,2}:\d{2}`)

// Paid and slow, so it runs only with BLOOM_REAL_AI=1 and SARVAM_API_KEY.
func TestRealAIOffersTheRightTime(t *testing.T) {
	if os.Getenv("BLOOM_REAL_AI") != "1" {
		t.Skip("set BLOOM_REAL_AI=1 to call the real model")
	}
	monday := time.Now().In(ist).AddDate(0, 0, 1)
	for monday.Weekday() != time.Monday {
		monday = monday.AddDate(0, 0, 1)
	}
	mon, tue := monday.Format(time.DateOnly), monday.AddDate(0, 0, 1).Format(time.DateOnly)
	slot := func(id, name, specialty, date string, times ...string) map[string]any {
		return map[string]any{"providerId": id, "name": name, "kind": "Doctor", "specialty": specialty, "date": date, "time": times[0], "times": times, "services": []string{"Online Consultation"}}
	}
	options := []map[string]any{
		slot("skin", "Dr. Vikram Shah", "Dermatology", mon, "09:00 AM", "02:00 PM"),
		slot("gp", "Dr. Asha Rao", "General Medicine", mon, "09:00 AM", "11:30 AM", "04:30 PM"),
		slot("gp", "Dr. Asha Rao", "General Medicine", tue, "10:00 AM", "02:00 PM"),
	}
	testSetup = func(d *Deps, p *Params) {
		d.Log = slog.New(slog.NewTextHandler(os.Stdout, nil))
		d.Transcripts = d.Log
		// Without this a rate limit falls back to the mock model, whose canned offer looks like a wrong answer.
		delete(d.Providers.LLM, "mock2")
		p.Routes.Routes["en-IN"][router.LLM] = p.Routes.Routes["en-IN"][router.LLM][:1]
		policy := p.Routes.Policy[router.LLM]
		policy.TimeoutMs = 15_000
		p.Routes.Policy[router.LLM] = policy
	}
	defer func() { testSetup = nil }()
	brain := realModel{&llm.Sarvam{Key: os.Getenv("SARVAM_API_KEY"), ReasoningEffort: os.Getenv("SARVAM_REASONING_EFFORT"), HTTP: &http.Client{Timeout: 30 * time.Second}}, cmp.Or(os.Getenv("SARVAM_MODEL"), "sarvam-105b")}
	for _, tc := range []struct {
		name       string
		say        []string
		date, time string
	}{
		{"late afternoon", []string{"I have a fever. Is a general doctor free on Monday at 4:30 PM? Online please.", "Yes, show me that one."}, mon, "04:30 PM"},
		{"later time next turn", []string{"Find me a general doctor on Monday for a cough, online.", "What about 11:30 in the morning?", "Okay, show me that one."}, mon, "11:30 AM"},
		{"other day", []string{"Is a general doctor free on Tuesday afternoon for a cold? Online.", "Yes, 2 PM is good."}, tue, "02:00 PM"},
		{"Hindi", []string{"मुझे बुखार है, सोमवार को शाम साढ़े चार बजे जनरल डॉक्टर मिलेंगे? ऑनलाइन।", "हाँ, वही समय दिखाइए।"}, mon, "04:30 PM"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctl := &fakeControl{options: options}
			e := newEnvLLM(t, tc.say, ctl, 120_000, brain)
			i := e.quiet(0)
			for range tc.say {
				e.say(500 * time.Millisecond)
				e.wait(i, 25*time.Second, typ("segment_end"))
				time.Sleep(3 * time.Second)
				i = e.quiet(i)
				i = len(e.tr.snapshot())
				ctl.mu.Lock()
				done := len(ctl.offers) > 0
				ctl.mu.Unlock()
				if done {
					break
				}
			}
			heard, offered, readback := false, false, ""
			for _, ev := range e.tr.snapshot() {
				final := ev["type"] == "transcript" && ev["final"] == true
				if ev["type"] == "segment" || final {
					t.Log(ev["type"], ev["text"])
				}
				heard = heard || final
				if text, _ := ev["text"].(string); heard && ev["type"] == "segment" && scriptLang(text) != scriptLang(tc.say[0]) {
					t.Errorf("wrong language: %s", text)
				}
				if ev["type"] == "segment" {
					text, _ := ev["text"].(string)
					for _, at := range clock.FindAllString(text, -1) {
						if !slices.Contains([]string{"9:00", "11:30", "4:30", "10:00", "2:00"}, strings.TrimPrefix(at, "0")) {
							t.Errorf("wrong time: %s", text)
						}
					}
					if offered {
						readback += text
					}
				}
				offered = offered || ev["type"] == "offer"
			}
			ctl.mu.Lock()
			defer ctl.mu.Unlock()
			if len(ctl.offers) == 0 {
				t.Fatal("no card was shown")
			}
			if o := ctl.offers[len(ctl.offers)-1]; o["providerId"] != "gp" || o["date"] != tc.date || o["time"] != tc.time {
				t.Fatalf("offered %v, want gp %s %s", o, tc.date, tc.time)
			}
			if short := strings.TrimSuffix(strings.TrimLeft(tc.time[:5], "0"), ":00"); !strings.Contains(readback, short) {
				t.Errorf("the card's time was not said: %s", readback)
			}
		})
	}
}
