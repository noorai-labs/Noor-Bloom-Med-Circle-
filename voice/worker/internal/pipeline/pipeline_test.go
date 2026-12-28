package pipeline

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math"
	"runtime"
	"slices"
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

type fakeControl struct {
	options     []map[string]any
	offers      []map[string]any
	mu          sync.Mutex
	budgetStage string
	stopRenew   bool
	books       int
	ends        int
	releases    int
	reserves    int
	settles     int
	failOnce    map[string]int
	delay       time.Duration
	spans       []span
	checkpoints []int
	saves       [][]control.Turn
	savesAtEnd  int
	onSave      func(ctx context.Context, n int) (bool, error)
	holdFirst   chan struct{} // the first checkpoint reaches the API only after the second
	savedSeq    int
	refused     int
}

type span struct {
	stage      string
	start, end time.Time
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
	f.savesAtEnd = len(f.saves)
	f.mu.Unlock()
	return nil
}
func (f *fakeControl) Checkpoint(_ context.Context, _ string, _, seq int) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.checkpoints = append(f.checkpoints, seq)
	if f.holdFirst == nil {
		return nil
	}
	if len(f.checkpoints) == 1 {
		f.mu.Unlock()
		<-f.holdFirst
		f.mu.Lock()
	} else if len(f.checkpoints) == 2 {
		defer close(f.holdFirst)
	}
	if seq <= f.savedSeq {
		f.refused++
		return &control.Error{Status: 409, Stop: true}
	}
	f.savedSeq = seq
	return nil
}
func (f *fakeControl) SaveTurns(ctx context.Context, _ string, _ int, turns []control.Turn) (bool, error) {
	f.mu.Lock()
	f.saves = append(f.saves, turns)
	n, fn := len(f.saves), f.onSave
	f.mu.Unlock()
	if fn != nil {
		return fn(ctx, n)
	}
	return false, nil
}
func (f *fakeControl) saved() []control.Turn {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Concat(f.saves...)
}
func (f *fakeControl) Reserve(_ context.Context, r control.Reservation) error {
	start := time.Now()
	f.mu.Lock()
	d := f.delay
	f.mu.Unlock()
	time.Sleep(d)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.spans = append(f.spans, span{r.Stage, start, time.Now()})
	f.reserves++
	if f.failOnce[r.Stage] > 0 {
		f.failOnce[r.Stage]--
		return &control.Error{Status: 503, Message: "unavailable"}
	}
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
		if f.options != nil {
			reply = map[string]any{"options": f.options}
			break
		}
		reply = map[string]any{"options": []map[string]any{{
			"providerId": "doc_1", "name": "Dr. Test", "kind": "Doctor", "specialty": "", "date": "2026-12-20",
			"time": "10:00 AM", "times": []string{"10:00 AM", "02:00 PM"}, "services": []string{"Online Consultation"}, "timeZone": "Asia/Kolkata",
		}}}
	case "offer":
		f.mu.Lock()
		f.offers = append(f.offers, body)
		f.mu.Unlock()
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

type fakeTransport struct {
	mu      sync.Mutex
	events  []map[string]any
	frames  int
	call    *Call
	noAck   bool
	started chan struct{}
}

func (f *fakeTransport) SendEvent(ev map[string]any) {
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
	"tts":[{"provider":"mock","model":"m","enabled":true}]},
	"hi-IN":{
	"asr":[{"provider":"mock","model":"m","enabled":true}],
	"llm":[{"provider":"mock","model":"m","enabled":true}],
	"tts":[{"provider":"mock","model":"m","enabled":true}]}},
	"policy":{"asr":{"timeoutMs":1000,"maxRetries":1,"breakerFailures":3,"breakerCooldownMs":1000},
	"llm":{"timeoutMs":1000,"maxRetries":%d,"breakerFailures":3,"breakerCooldownMs":1000},
	"tts":{"timeoutMs":1000,"maxRetries":1,"breakerFailures":3,"breakerCooldownMs":1000}}}`, llmRetries)
	c, err := router.Parse(1, []byte(raw), implemented)
	if err != nil {
		t.Fatal(err)
	}
	c.Routes["te-IN"] = c.Routes["hi-IN"]
	return c
}

var testGreetings *sync.Map

var testInterrupt vad.InterruptConfig

var testSetup func(*Deps, *Params)

func newEnv(t *testing.T, script []string, ctl *fakeControl, leaseTTL int64) *env {
	return newEnvLLM(t, script, ctl, leaseTTL, nil)
}

func newEnvLLM(t *testing.T, script []string, ctl *fakeControl, leaseTTL int64, first llm.Provider) *env {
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
			LLM: map[string]llm.Provider{"mock": orLLM(first, e.llm), "mock2": e.llm2},
			TTS: map[string]tts.Provider{"mock": e.tts},
		},
		VAD: vad.Energy{Threshold: 0.05}, Store: &session.Memory{}, Metrics: observability.NewMetrics(),
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)), Turn: turn, Greetings: testGreetings, Interrupt: testInterrupt,
	}
	p := Params{
		SessionID: sessionID, Generation: 1, Grant: "grant", Language: "en-IN",
		DeadlineMs: time.Now().Add(10 * time.Minute).UnixMilli(), LeaseExpires: time.Now().Add(20 * time.Second).UnixMilli(),
		Limits: control.Limits{LeaseTTLMs: leaseTTL, IdleTimeoutMs: 60_000}, Routes: routes(t, 1),
	}
	if testSetup != nil {
		testSetup(&d, &p)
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

func (e *env) quiet(from int) int {
	_, i := e.wait(from, 10*time.Second, typ("segment_end"))
	for e.c.out.talking.Load() || len(e.c.out.q) > 0 {
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(150 * time.Millisecond)
	return i
}

func TestGreetingThenBookingFlow(t *testing.T) {
	ctl := &fakeControl{}
	e := newEnv(t, []string{"Please book a doctor", "yes"}, ctl, 20_000)
	_, i := e.wait(0, 3*time.Second, segmentText(safety.Say("en-IN", safety.Greeting)))
	i = e.quiet(i)

	e.say(500 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("offer"))
	_, i = e.wait(i, 5*time.Second, segmentText("Please check the details on screen, then say yes or no."))
	i = e.quiet(i)
	if ctl.books != 0 {
		t.Fatal("booked before the caller said yes")
	}

	e.say(300 * time.Millisecond)
	b, _ := e.wait(i, 5*time.Second, typ("booking"))
	if b["status"] != "Requested" {
		t.Fatalf("booking status %v", b["status"])
	}
	e.wait(i, 5*time.Second, segmentText(safety.Say("en-IN", safety.BookRequested)))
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

func TestBookingOfferDismissal(t *testing.T) {
	for _, tc := range []struct{ name, answer string }{
		{"decline", "no"},
		{"emergency", "I have chest pain"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctl := &fakeControl{}
			e := newEnv(t, []string{"Please book a doctor", tc.answer}, ctl, 20_000)
			_, i := e.wait(0, 3*time.Second, segmentText(safety.Say("en-IN", safety.Greeting)))
			i = e.quiet(i)
			e.say(500 * time.Millisecond)
			_, i = e.wait(i, 5*time.Second, typ("offer"))
			i = e.quiet(i)
			e.say(300 * time.Millisecond)
			_, i = e.wait(i, 5*time.Second, typ("offer_cleared"))
			if tc.name == "emergency" {
				e.wait(i, 5*time.Second, typ("sos"))
			}
			ctl.mu.Lock()
			defer ctl.mu.Unlock()
			if ctl.books != 0 {
				t.Fatalf("dismissed offer booked %d times", ctl.books)
			}
		})
	}
}

func TestMidSentencePauseIsOneTurn(t *testing.T) {
	e := newEnv(t, []string{"I want to book", "a nurse please"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.audio(true, 400*time.Millisecond)
	e.audio(false, 450*time.Millisecond)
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

func TestLateCheckpointKeepsTheCall(t *testing.T) {
	ctl := &fakeControl{holdFirst: make(chan struct{})}
	e := newEnv(t, nil, ctl, 800)
	i := e.quiet(0)
	for _, l := range []string{"hi-IN", "en-IN"} {
		e.c.ClientMessage([]byte(`{"type":"language","language":"` + l + `"}`))
		time.Sleep(100 * time.Millisecond)
	}
	time.Sleep(400 * time.Millisecond)
	ctl.mu.Lock()
	refused := ctl.refused
	ctl.stopRenew = true
	ctl.mu.Unlock()
	if refused != 1 {
		t.Fatalf("refused checkpoints = %d", refused)
	}
	select {
	case <-e.c.Done():
		t.Fatal("a late checkpoint ended a healthy call")
	default:
	}
	if end, _ := e.wait(i, 3*time.Second, typ("ended")); end["reason"] != "lease_lost" {
		t.Fatalf("ended reason %v", end["reason"])
	}
}

type cannedLLM struct {
	llm.Mock
	readback string
}

func (m *cannedLLM) Stream(ctx context.Context, req llm.Request, emit func(llm.Event) error) (llm.Usage, error) {
	last := req.Messages[len(req.Messages)-1]
	if last.ToolResult != nil && last.ToolResult.Name == "propose_offer" || last.Text == "am I ill" {
		return llm.Usage{}, emit(llm.Event{Text: m.readback})
	}
	return m.Mock.Stream(ctx, req, emit)
}

func TestBlockedReplySpeaksASafePhrase(t *testing.T) {
	for text, want := range map[string]safety.Phrase{
		"Oh, I see. You have dengue.": safety.Advice, "Your visit is booked.": safety.NotFinal, "An ambulance is on the way.": safety.Emergency,
	} {
		e := newEnvLLM(t, []string{"am I ill"}, &fakeControl{}, 20_000, &cannedLLM{readback: text})
		i := e.quiet(0)
		e.say(400 * time.Millisecond)
		e.wait(i, 5*time.Second, segmentText(safety.Say("en-IN", want)))
		if want == safety.Emergency {
			e.wait(i, time.Second, typ("sos"))
		}
	}
}

func TestSafePhraseIsNotAReadback(t *testing.T) {
	ctl := &fakeControl{}
	e := newEnvLLM(t, []string{"Please book a doctor", "yes"}, ctl, 20_000, &cannedLLM{readback: "You have dengue."})
	i := e.quiet(0)
	e.say(500 * time.Millisecond)
	_, i = e.wait(i, 5*time.Second, segmentText(safety.Say("en-IN", safety.Advice)))
	i = e.quiet(i)
	e.say(300 * time.Millisecond)
	e.wait(i, 5*time.Second, segmentText(safety.Say("en-IN", safety.NotSentYet)))
	ctl.mu.Lock()
	defer ctl.mu.Unlock()
	if ctl.books != 0 {
		t.Fatal("booked an offer the caller never heard")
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

func orLLM(p llm.Provider, def *llm.Mock) llm.Provider {
	if p != nil {
		return p
	}
	return def
}

type unsafeLLM struct{}

func (unsafeLLM) Name() string                        { return "mock" }
func (unsafeLLM) Probe(context.Context, string) error { return nil }
func (unsafeLLM) Stream(_ context.Context, _ llm.Request, emit func(llm.Event) error) (llm.Usage, error) {
	for _, s := range []string{"Take 500 mg of paracetamol now. ", "Then take 500 mg again later. "} {
		if err := emit(llm.Event{Text: s}); err != nil {
			return llm.Usage{}, err
		}
	}
	return llm.Usage{InputTokens: 10, OutputTokens: 10}, nil
}

func TestTransientReserveFailureStillSpeaks(t *testing.T) {
	ctl := &fakeControl{failOnce: map[string]int{"tts": 1}}
	e := newEnv(t, nil, ctl, 20_000)
	_, i := e.wait(0, 3*time.Second, segmentText(safety.Say("en-IN", safety.Greeting)))
	e.wait(i, 3*time.Second, typ("segment_end"))
	for _, ev := range e.tr.snapshot() {
		if ev["type"] == "fallback" {
			t.Fatalf("unexpected fallback after a transient reserve failure: %v", ev)
		}
	}
}

func TestReserveOutageShowsTextFallback(t *testing.T) {
	ctl := &fakeControl{failOnce: map[string]int{"tts": 10}}
	e := newEnv(t, nil, ctl, 20_000)
	ev, _ := e.wait(0, 5*time.Second, typ("fallback"))
	if ev["reason"] != "tts_unavailable" {
		t.Fatalf("fallback reason %v", ev["reason"])
	}
}

func TestBlockedSentencesAreDropped(t *testing.T) {
	ctl := &fakeControl{}
	e := newEnvLLM(t, []string{"what about my fever"}, ctl, 20_000, unsafeLLM{})
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	_, j := e.wait(i, 5*time.Second, func(m map[string]any) bool { return m["type"] == "transcript" && m["final"] == true })
	e.wait(j, 5*time.Second, func(m map[string]any) bool { return m["type"] == "state" && m["state"] == "listening" })
	time.Sleep(200 * time.Millisecond)
	for _, ev := range e.tr.snapshot()[i:] {
		if ev["type"] == "segment" && ev["text"] != safety.Say("en-IN", safety.Advice) {
			t.Fatalf("segment after a blocked reply: %v", ev["text"])
		}
	}
}

func TestLLMReservationsRunInParallel(t *testing.T) {
	ctl := &fakeControl{delay: 150 * time.Millisecond}
	e := newEnv(t, []string{"hello there"}, ctl, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("segment_end"))
	ctl.mu.Lock()
	defer ctl.mu.Unlock()
	var in, out *span
	for k := range ctl.spans {
		switch ctl.spans[k].stage {
		case "llm_input":
			in = &ctl.spans[k]
		case "llm_output":
			out = &ctl.spans[k]
		}
	}
	if in == nil || out == nil {
		t.Fatal("no LLM reservations recorded")
	}
	if !(in.start.Before(out.end) && out.start.Before(in.end)) {
		t.Fatalf("LLM reservations ran one after the other: in %v-%v, out %v-%v", in.start, in.end, out.start, out.end)
	}
}

type stalledRecognizer struct{ asr.Mock }

func (*stalledRecognizer) Open(ctx context.Context, language, model string) (asr.Stream, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestASRFailoverKeepsAudioAndLanguage(t *testing.T) {
	cfg := routes(t, 1)
	cfg.Routes["te-IN"][router.ASR] = []router.Entry{
		{Provider: "sarvam", Model: "saaras:v3", Enabled: true},
		{Provider: "deepgram", Model: "nova-3", Enabled: true},
	}
	p := cfg.Policy[router.ASR]
	p.TimeoutMs = 50
	cfg.Policy[router.ASR] = p
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	c := &Call{ctx: ctx, p: Params{Routes: cfg, SessionID: sessionID, Generation: 1},
		d: Deps{Router: router.New(), Control: &fakeControl{}, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), Metrics: observability.NewMetrics(),
			Providers: Providers{ASR: map[string]asr.Provider{"sarvam": &stalledRecognizer{}, "deepgram": &asr.Mock{}}}},
		asrOpenC: make(chan asrOpen), asrIn: make(chan asrMsg, 2)}
	lang := "te-IN"
	c.language.Store(&lang)
	c.openStream()
	c.feed(make([]byte, 640))
	select {
	case o := <-c.asrOpenC:
		if o.err != nil || o.entry.Provider != "deepgram" {
			t.Fatalf("fallback failed: %v", o)
		}
		c.onASROpen(o)
		time.Sleep(2 * time.Duration(p.TimeoutMs) * time.Millisecond)
		if err := c.stream.Finalize(); err != nil {
			t.Fatal(err)
		}
		select {
		case msg := <-c.asrIn:
			if !msg.res.Final || c.lang() != lang {
				t.Fatal("lost speech or language")
			}
		case <-ctx.Done():
			t.Fatal("queued audio lost")
		}
		c.closeStream("ok")
	case <-ctx.Done():
		t.Fatal("ASR did not switch")
	}
}

func TestLanguageMenuKeepsCall(t *testing.T) {
	e := newEnv(t, nil, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.c.ClientMessage([]byte(`{"type":"language","language":"te-IN"}`))
	ev, i := e.wait(i, time.Second, typ("language"))
	if ev["language"] != "te-IN" || e.c.lang() != "te-IN" {
		t.Fatal(ev)
	}
	e.c.ClientMessage([]byte(`{"type":"language","language":"invalid"}`))
	e.wait(i, time.Second, typ("language_unavailable"))
	if e.c.lang() != "te-IN" {
		t.Fatal("lost active route")
	}
}

func TestTeluguCommand(t *testing.T) {
	for _, text := range []string{"Talk in Telugu.", "talk intelugu", "Can you speak to me in Telugu?", "తెలుగులో మాట్లాడండి"} {
		if requestedLanguage(text) != "te-IN" {
			t.Fatal(text)
		}
	}
	for _, text := range []string{"Don't speak Telugu", "find a Telugu doctor", "do you have a Telugu report?"} {
		if requestedLanguage(text) != "" {
			t.Fatal(text)
		}
	}
	e := newEnv(t, []string{"talk intelugu", "open my medicines"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	ev, i := e.wait(i, 5*time.Second, typ("language"))
	if ev["language"] != "te-IN" {
		t.Fatal(ev)
	}
	i = e.quiet(i)
	e.say(400 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("navigate"))
	if e.c.lang() != "te-IN" || !strings.Contains(e.llm.Requests()[0].System, "Reply in Telugu") {
		t.Fatal("lost Telugu preference")
	}
}

func TestSwitchLanguageOnRequest(t *testing.T) {
	e := newEnv(t, []string{"please talk in hindi", "open my medicines"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	ev, i := e.wait(i, 5*time.Second, typ("language"))
	if ev["language"] != "hi-IN" {
		t.Fatalf("language event: %v", ev)
	}
	i = e.quiet(i)
	e.say(400 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("navigate"))
	reqs := e.llm.Requests()
	if !strings.Contains(reqs[len(reqs)-1].System, "Hindi") {
		t.Fatal("the turn after the switch did not use the Hindi prompt")
	}
}

func TestCachedGreetingThenTurn(t *testing.T) {
	testGreetings = &sync.Map{}
	defer func() { testGreetings = nil }()
	first := newEnv(t, nil, &fakeControl{}, 20_000)
	first.quiet(0)
	first.c.End("user_end")
	<-first.c.Done()

	ctl := &fakeControl{}
	e := newEnv(t, []string{"open my medicines"}, ctl, 20_000)
	_, i := e.wait(0, 3*time.Second, segmentText(safety.Say("en-IN", safety.Greeting)))
	i = e.quiet(i)
	ctl.mu.Lock()
	ttsReserves := 0
	for _, sp := range ctl.spans {
		if sp.stage == "tts" {
			ttsReserves++
		}
	}
	ctl.mu.Unlock()
	if ttsReserves != 0 {
		t.Fatalf("cached greeting reserved TTS %d times", ttsReserves)
	}
	e.say(400 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("navigate"))
}

func TestBackchannelDoesNotInterrupt(t *testing.T) {
	testInterrupt = vad.InterruptConfig{MinWords: 2, HardWords: vad.DefaultHardWords}
	defer func() { testInterrupt = vad.InterruptConfig{} }()
	e := newEnv(t, []string{"tell me a story", "okay"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	_, i = e.wait(i, 5*time.Second, typ("segment_end"))
	e.audio(true, 400*time.Millisecond)
	e.audio(false, 900*time.Millisecond)
	e.quiet(i)
	for _, ev := range e.tr.snapshot()[i:] {
		if ev["type"] == "stop" {
			t.Fatal("a one-word backchannel interrupted Bloom")
		}
	}
	e.wait(i, 8*time.Second, func(m map[string]any) bool { return len(e.llm.Requests()) >= 2 })
	last := e.llm.Requests()[1].Messages
	if m := last[len(last)-1]; m.Role != llm.User || m.Text != "okay" {
		t.Fatalf("held reply not answered: %+v", m)
	}
	if a := last[len(last)-2]; a.Role != llm.Assistant || !strings.HasSuffix(a.Text, "And one final sentence.") {
		t.Fatalf("history lost the end of Bloom's reply: %+v", a)
	}
}

func TestShortQuestionIsAnsweredMidReply(t *testing.T) {
	testInterrupt = vad.InterruptConfig{MinWords: 2, HardWords: vad.DefaultHardWords}
	defer func() { testInterrupt = vad.InterruptConfig{} }()
	e := newEnv(t, []string{"tell me a story", "my medicines"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	_, i = e.wait(i, 5*time.Second, typ("segment_end"))
	e.audio(true, 400*time.Millisecond)
	e.audio(false, 900*time.Millisecond)
	_, i = e.wait(i, 5*time.Second, typ("stop"))
	e.wait(i, 5*time.Second, func(map[string]any) bool { return len(e.llm.Requests()) >= 2 })
	last := e.llm.Requests()[1].Messages
	if m := last[len(last)-1]; m.Role != llm.User || m.Text != "my medicines" {
		t.Fatalf("interrupting question not answered: %+v", m)
	}
}

func TestInterruptionKeepsOfferAndIgnoresEcho(t *testing.T) {
	c := &Call{d: Deps{Interrupt: vad.InterruptConfig{MinWords: 2}}, replyTurn: 1,
		segs: map[int]*segment{1: {turn: 1, text: "Shall I book Dr Rao"}, 2: {turn: 1, text: "for Monday at nine?"}}}
	if c.interrupts("Rao for Monday at nine", true) {
		t.Fatal("Bloom's own words interrupted it")
	}
	if !c.interrupts("what about Tuesday", true) {
		t.Fatal("a real question did not interrupt")
	}
	c.booking.State = tools.Offered
	if c.interrupts("yes", true) || c.interrupts("yes, go ahead", true) {
		t.Fatal("agreeing during the read-back cleared the offer")
	}
}

func TestHardWordInterrupts(t *testing.T) {
	testInterrupt = vad.InterruptConfig{MinWords: 2, HardWords: vad.DefaultHardWords}
	defer func() { testInterrupt = vad.InterruptConfig{} }()
	e := newEnv(t, []string{"tell me a story", "stop"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	_, i = e.wait(i, 5*time.Second, typ("segment_end"))
	e.audio(true, 400*time.Millisecond)
	e.audio(false, 900*time.Millisecond)
	e.wait(i, 5*time.Second, typ("stop"))
}

func TestEndCallOnRequest(t *testing.T) {
	e := newEnv(t, []string{"please end the call"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	ev, _ := e.wait(i, 8*time.Second, typ("ended"))
	if ev["reason"] != "caller_ended" {
		t.Fatalf("ended: %v", ev)
	}
	goodbyes := 0
	for _, ev := range e.tr.snapshot()[i:] {
		if ev["type"] == "segment" {
			if ev["text"] != "Goodbye, take care." {
				t.Fatalf("unexpected extra speech after end_call: %v", ev["text"])
			}
			goodbyes++
		}
	}
	if goodbyes != 1 {
		t.Fatalf("goodbye spoken %d times, want 1", goodbyes)
	}
	if n := len(e.llm.Requests()); n != 1 {
		t.Fatalf("model asked %d times; a spoken reply with end_call needs no follow-up", n)
	}
}

func TestNoiseInOtherScriptIsNotATurn(t *testing.T) {
	e := newEnv(t, []string{"آه!", "open my medicines"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	time.Sleep(time.Second)
	if n := len(e.llm.Requests()); n != 0 {
		t.Fatalf("noise transcribed as Arabic reached the model (%d requests)", n)
	}
	e.say(400 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("navigate"))
}

func TestReplyFollowsCallerLanguage(t *testing.T) {
	e := newEnv(t, []string{"मुझे अंग्रेज़ी नहीं आती", "Book me a doctor for tomorrow"}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	ev, i := e.wait(i, 5*time.Second, typ("language"))
	if ev["language"] != "hi-IN" {
		t.Fatalf("language event: %v", ev)
	}
	e.wait(i, 5*time.Second, func(map[string]any) bool { return len(e.llm.Requests()) >= 1 })
	if s := e.llm.Requests()[0].System; !strings.Contains(s, "Reply in Hindi") {
		t.Fatal("a Hindi message was not answered with the Hindi prompt")
	}
}

func TestUnheardSpeechAsksToRepeat(t *testing.T) {
	e := newEnv(t, []string{""}, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.say(1200 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("segment"))
	if len(e.llm.Requests()) == 0 {
		t.Fatal("Bloom stayed silent after the caller spoke and nothing was recognized")
	}
}

func TestSilenceChecksTwiceThenHangsUp(t *testing.T) {
	idleCheckAfter, idleHangupAfter = 400*time.Millisecond, 600*time.Millisecond
	defer func() { idleCheckAfter, idleHangupAfter = 5*time.Second, 6*time.Second }()
	e := newEnv(t, nil, &fakeControl{}, 20_000)
	ev, _ := e.wait(0, 15*time.Second, typ("ended"))
	if ev["reason"] != "idle" {
		t.Fatalf("ended: %v", ev)
	}
	checks, bye := 0, 0
	for _, ev := range e.tr.snapshot() {
		switch ev["text"] {
		case safety.Say("en-IN", safety.StillThere):
			checks++
		case safety.Say("en-IN", safety.IdleEnd):
			bye++
		}
	}
	if checks != 2 || bye != 1 {
		t.Fatalf("still-there checks %d (want 2), goodbye %d (want 1)", checks, bye)
	}
}
