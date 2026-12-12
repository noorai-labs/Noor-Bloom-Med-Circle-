package pipeline

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/safety"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/session"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/tools"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
)

const sessionID = "vs_pipeline_test_000001"

// ---- fake control plane

type fakeControl struct {
	mu          sync.Mutex
	budgetStage string // Reserve for this stage returns 402
	stopRenew   bool
	books       int
	ends        int
	releases    int
	reserves    int
	settles     int
}

func (f *fakeControl) Heartbeat(context.Context, control.Heartbeat) (control.HeartbeatReply, error) {
	return control.HeartbeatReply{}, nil
}
func (f *fakeControl) Redeem(context.Context, string) (*control.Redemption, error) { return nil, nil }
func (f *fakeControl) Renew(context.Context, string, int) (*control.Lease, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.stopRenew {
		return nil, &control.Error{Status: 409, Stop: true}
	}
	return &control.Lease{LeaseExpiresMs: time.Now().Add(20 * time.Second).UnixMilli()}, nil
}
func (f *fakeControl) Release(context.Context, string, int) error {
	f.mu.Lock()
	f.releases++
	f.mu.Unlock()
	return nil
}
func (f *fakeControl) End(context.Context, string, int, string) error {
	f.mu.Lock()
	f.ends++
	f.mu.Unlock()
	return nil
}
func (f *fakeControl) Checkpoint(context.Context, string, int, int) error { return nil }
func (f *fakeControl) Reserve(_ context.Context, r control.Reservation) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reserves++
	if f.budgetStage != "" && r.Stage == f.budgetStage {
		return &control.Error{Status: 402, Reason: "budget"}
	}
	return nil
}
func (f *fakeControl) Settle(context.Context, control.Settlement) error {
	f.mu.Lock()
	f.settles++
	f.mu.Unlock()
	return nil
}
func (f *fakeControl) Tool(_ context.Context, grant, tool, sid string, gen int, body map[string]any, out any) error {
	var reply any
	switch tool {
	case "slots":
		reply = map[string]any{"options": []map[string]any{{
			"providerId": "doc_1", "name": "Dr. Test", "kind": "Doctor", "specialty": "", "date": "2026-12-20",
			"time": "10:00 AM", "services": []string{"Online Consultation"}, "timeZone": "Asia/Kolkata",
		}}}
	case "offer":
		reply = map[string]any{
			"offer":       map[string]any{"id": "vo_test0001", "providerName": "Dr. Test", "expiresMs": float64(time.Now().Add(time.Hour).UnixMilli())},
			"payloadHash": strings.Repeat("a", 64),
			"operationId": tools.OperationID(sid, "vo_test0001"),
		}
	case "book":
		f.mu.Lock()
		f.books++
		f.mu.Unlock()
		reply = map[string]any{"status": "Requested", "visitId": "visit-1"}
	case "booking-status":
		reply = map[string]any{"status": "none"}
	default:
		return fmt.Errorf("unexpected tool %s", tool)
	}
	b, _ := json.Marshal(reply)
	return json.Unmarshal(b, out)
}

// ---- fake transport: records events and acknowledges playback like the app

type fakeTransport struct {
	mu      sync.Mutex
	events  []map[string]any
	frames  int
	call    *Call
	noAck   bool
	started chan struct{}
}

func (f *fakeTransport) SendEvent(ev map[string]any) {
	// Round-trip through JSON so tests see what the app sees.
	b, _ := json.Marshal(ev)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	f.mu.Lock()
	f.events = append(f.events, m)
	c, ack := f.call, !f.noAck
	f.mu.Unlock()
	if c == nil || !ack {
		return
	}
	switch m["type"] {
	case "segment_end":
		c.ClientMessage([]byte(fmt.Sprintf(`{"type":"played","turn":%v,"seq":%v}`, m["turn"], m["seq"])))
	case "offer":
		c.ClientMessage([]byte(fmt.Sprintf(`{"type":"offer_shown","offerId":%q}`, m["offerId"])))
	}
}

func (f *fakeTransport) WriteAudio([]int16) error {
	f.mu.Lock()
	f.frames++
	f.mu.Unlock()
	return nil
}

func (f *fakeTransport) snapshot() []map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]map[string]any(nil), f.events...)
}

// ---- harness

type env struct {
	t    *testing.T
	c    *Call
	tr   *fakeTransport
	ctl  *fakeControl
	asr  *asr.Mock
	llm  *llm.Mock
	llm2 *llm.Mock
	tts  *tts.Mock
}

var implemented = map[string]map[string]bool{
	router.ASR: {"mock": true}, router.LLM: {"mock": true, "mock2": true}, router.TTS: {"mock": true},
}

func routes(t *testing.T, llmRetries int) *router.Config {
	raw := fmt.Sprintf(`{"routes":{"en-IN":{
	"asr":[{"provider":"mock","model":"m","enabled":true}],
	"llm":[{"provider":"mock","model":"m","enabled":true},{"provider":"mock2","model":"m","enabled":true}],
	"tts":[{"provider":"mock","model":"m","enabled":true}]}},
	"policy":{"asr":{"timeoutMs":1000,"maxRetries":1,"breakerFailures":3,"breakerCooldownMs":1000},
	"llm":{"timeoutMs":1000,"maxRetries":%d,"breakerFailures":3,"breakerCooldownMs":1000},
	"tts":{"timeoutMs":1000,"maxRetries":1,"breakerFailures":3,"breakerCooldownMs":1000}}}`, llmRetries)
	c, err := router.Parse(1, []byte(raw), implemented)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func newEnv(t *testing.T, script []string, ctl *fakeControl, leaseTTL int64) *env {
	e := &env{
		t: t, ctl: ctl, tr: &fakeTransport{},
		asr:  &asr.Mock{Script: script, Latency: 20 * time.Millisecond},
		llm:  &llm.Mock{FirstToken: 10 * time.Millisecond},
		llm2: &llm.Mock{FirstToken: 10 * time.Millisecond},
		tts:  &tts.Mock{FirstAudio: 5 * time.Millisecond},
	}
	turn := vad.TurnConfig{SpeechThreshold: 0.5, SilenceThreshold: 0.35, MinSpeech: 64 * time.Millisecond,
		EndSilence: 300 * time.Millisecond, IncompleteExtra: 400 * time.Millisecond, MaxSilence: 1500 * time.Millisecond, BargeIn: 200 * time.Millisecond}
	d := Deps{
		Control: ctl, Router: router.New(),
		Providers: Providers{
			ASR: map[string]asr.Provider{"mock": e.asr},
			LLM: map[string]llm.Provider{"mock": e.llm, "mock2": e.llm2},
			TTS: map[string]tts.Provider{"mock": e.tts},
		},
		VAD: vad.Energy{Threshold: 0.05}, Store: &session.Memory{}, Metrics: observability.NewMetrics(),
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)), Turn: turn,
	}
	p := Params{
		SessionID: sessionID, Generation: 1, Grant: "grant", Language: "en-IN",
		DeadlineMs: time.Now().Add(10 * time.Minute).UnixMilli(), LeaseExpires: time.Now().Add(20 * time.Second).UnixMilli(),
		Limits: control.Limits{LeaseTTLMs: leaseTTL, IdleTimeoutMs: 60_000}, Routes: routes(t, 1),
	}
	c, err := Start(context.Background(), d, p, e.tr)
	if err != nil {
		t.Fatal(err)
	}
	e.tr.mu.Lock()
	e.tr.call = c
	e.tr.mu.Unlock()
	e.c = c
	t.Cleanup(func() {
		c.End("user_end")
		select {
		case <-c.Done():
		case <-time.After(5 * time.Second):
			t.Error("call did not end")
		}
	})
	return e
}

func frame(speech bool) []int16 {
	f := make([]int16, 960)
	if speech {
		for i := range f {
			f[i] = int16(8000 * math.Sin(2*math.Pi*300*float64(i)/48000))
		}
	}
	return f
}

// audio pushes real-time paced frames: VAD timing uses the wall clock.
func (e *env) audio(speech bool, d time.Duration) {
	for end := time.Now().Add(d); time.Now().Before(end); {
		e.c.PushAudio(frame(speech))
		time.Sleep(20 * time.Millisecond)
	}
}

func (e *env) say(d time.Duration) {
	e.audio(true, d)
	e.audio(false, 900*time.Millisecond)
}

// wait returns the first event (after index from) matching pred.
func (e *env) wait(from int, timeout time.Duration, pred func(map[string]any) bool) (map[string]any, int) {
	e.t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		evs := e.tr.snapshot()
		for i := from; i < len(evs); i++ {
			if pred(evs[i]) {
				return evs[i], i + 1
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	e.t.Fatalf("timed out waiting for event; got %v", e.tr.snapshot())
	return nil, 0
}

func typ(t string) func(map[string]any) bool {
	return func(m map[string]any) bool { return m["type"] == t }
}

func segmentText(text string) func(map[string]any) bool {
	return func(m map[string]any) bool { return m["type"] == "segment" && m["text"] == text }
}

// quiet waits for the greeting or reply to finish playing and be acknowledged.
func (e *env) quiet(from int) int {
	_, i := e.wait(from, 10*time.Second, typ("segment_end"))
	for e.c.out.talking.Load() || len(e.c.out.q) > 0 {
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(150 * time.Millisecond)
	return i
}

// ---- tests

func TestGreetingThenBookingFlow(t *testing.T) {
	ctl := &fakeControl{}
	e := newEnv(t, []string{"Please book a doctor", "yes"}, ctl, 20_000)
	_, i := e.wait(0, 3*time.Second, segmentText(safety.Say("en-IN", safety.Greeting)))
	i = e.quiet(i)

	e.say(500 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("offer"))
	_, i = e.wait(i, 5*time.Second, segmentText(safety.Say("en-IN", safety.OfferOnScreen)))
	i = e.quiet(i)
	if ctl.books != 0 {
		t.Fatal("booked before the caller said yes")
	}

	e.say(300 * time.Millisecond)
	b, _ := e.wait(i, 5*time.Second, typ("booking"))
	if b["status"] != "Requested" {
		t.Fatalf("booking status %v", b["status"])
	}
	e.wait(i, 5*time.Second, segmentText(safety.Say("en-IN", safety.RequestSent)))
	ctl.mu.Lock()
	defer ctl.mu.Unlock()
	if ctl.books != 1 {
		t.Fatalf("book called %d times", ctl.books)
	}
	for _, ev := range e.tr.snapshot() {
		if ev["type"] == "segment" && strings.Contains(strings.ToLower(fmt.Sprint(ev["text"])), "confirmed") {
			t.Fatalf("spoke 'confirmed' for a Requested booking: %v", ev["text"])
		}
	}
}

func TestMidSentencePauseIsOneTurn(t *testing.T) {
	e := newEnv(t, []string{"I want to book", "a nurse please"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.audio(true, 400*time.Millisecond)
	e.audio(false, 450*time.Millisecond) // pause: past finalize, short of the incomplete-phrase bound
	e.say(400 * time.Millisecond)
	ev, _ := e.wait(i, 5*time.Second, func(m map[string]any) bool { return m["type"] == "transcript" && m["final"] == true })
	if ev["text"] != "I want to book a nurse please" {
		t.Fatalf("turn split by the pause: %q", ev["text"])
	}
}

func TestBargeInKeepsOnlyHeardText(t *testing.T) {
	e := newEnv(t, []string{"tell me a story", "open my medicines"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	// Wait until the first story sentence finished playing, then talk over the rest.
	_, i = e.wait(i, 5*time.Second, typ("segment_end"))
	e.audio(true, 400*time.Millisecond)
	_, i = e.wait(i, 3*time.Second, typ("stop"))
	e.audio(false, 900*time.Millisecond)
	e.wait(i, 5*time.Second, typ("navigate"))

	reqs := e.llm.Requests()
	last := reqs[len(reqs)-1]
	var assistant []string
	for _, m := range last.Messages {
		if m.Role == llm.Assistant && m.Text != "" {
			assistant = append(assistant, m.Text)
		}
	}
	story := assistant[len(assistant)-1]
	if !strings.HasPrefix(story, "Here is a longer answer") || strings.Contains(story, "And one final sentence.") {
		t.Fatalf("history kept unheard text: %q", story)
	}
}

func TestLLMFailsOverToSecondProvider(t *testing.T) {
	e := newEnv(t, []string{"hello there"}, &fakeControl{}, 20_000)
	e.llm.FailNext = 1
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	e.wait(i, 5*time.Second, segmentText("I can help you book a visit or open your medicines."))
	if n := len(e.llm2.Requests()); n != 1 {
		t.Fatalf("fallback provider calls = %d", n)
	}
}

func TestFullHistorySentToModel(t *testing.T) {
	e := newEnv(t, []string{"hello there", "what can you do"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	i = e.quiet(i)
	e.say(400 * time.Millisecond)
	e.quiet(i)
	reqs := e.llm.Requests()
	if len(reqs) != 2 {
		t.Fatalf("model calls %d", len(reqs))
	}
	var got []string
	for _, m := range reqs[1].Messages {
		got = append(got, string(m.Role)+":"+m.Text)
	}
	want := []string{
		"assistant:" + safety.Say("en-IN", safety.Greeting),
		"user:hello there",
		"assistant:I can help you book a visit or open your medicines. What would you like to do?",
		"user:what can you do",
	}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("history\n got %q\nwant %q", got, want)
	}
}

func TestBudgetExhaustedEndsWithTextFallback(t *testing.T) {
	ctl := &fakeControl{budgetStage: "llm_input"}
	e := newEnv(t, []string{"hello there"}, ctl, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	ev, i := e.wait(i, 5*time.Second, typ("fallback"))
	if ev["reason"] != "budget" {
		t.Fatalf("fallback reason %v", ev["reason"])
	}
	end, _ := e.wait(i, 5*time.Second, typ("ended"))
	if end["reason"] != "budget" {
		t.Fatalf("ended reason %v", end["reason"])
	}
}

func TestLeaseLostStopsWithoutEnding(t *testing.T) {
	ctl := &fakeControl{stopRenew: true}
	e := newEnv(t, nil, ctl, 400)
	end, _ := e.wait(0, 3*time.Second, typ("ended"))
	if end["reason"] != "lease_lost" {
		t.Fatalf("ended reason %v", end["reason"])
	}
	<-e.c.Done()
	ctl.mu.Lock()
	defer ctl.mu.Unlock()
	if ctl.ends != 0 || ctl.releases != 0 {
		t.Fatalf("stale owner touched the session: ends=%d releases=%d", ctl.ends, ctl.releases)
	}
}

func TestNoGoroutineLeak(t *testing.T) {
	runtime.GC()
	before := runtime.NumGoroutine()
	for n := 0; n < 3; n++ {
		ctl := &fakeControl{}
		e := newEnv(t, []string{"hello there"}, ctl, 20_000)
		i := e.quiet(0)
		e.say(300 * time.Millisecond)
		e.quiet(i)
		e.c.End("user_end")
		<-e.c.Done()
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && runtime.NumGoroutine() > before+2 {
		time.Sleep(50 * time.Millisecond)
	}
	if n := runtime.NumGoroutine(); n > before+2 {
		buf := make([]byte, 1<<16)
		t.Fatalf("goroutines %d -> %d\n%s", before, n, buf[:runtime.Stack(buf, true)])
	}
}
