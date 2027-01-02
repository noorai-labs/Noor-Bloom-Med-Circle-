package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/agent"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/control"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/control/controltest"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/models"
)

var (
	oldKey = strings.Repeat("o", 32)
	newKey = strings.Repeat("n", 32)
)

type provider func(ctx context.Context, req models.Request, emit func(models.Event) error) error

func (p provider) Stream(ctx context.Context, req models.Request, emit func(models.Event) error) (models.Usage, error) {
	return models.Usage{InputTokens: 10, OutputTokens: 5}, p(ctx, req, emit)
}

func text(parts ...string) provider {
	return func(_ context.Context, _ models.Request, emit func(models.Event) error) error {
		for _, p := range parts {
			if err := emit(models.Event{Text: p}); err != nil {
				return err
			}
		}
		return nil
	}
}

func script(steps ...provider) provider {
	var mu sync.Mutex
	i := 0
	return func(ctx context.Context, req models.Request, emit func(models.Event) error) error {
		mu.Lock()
		step := steps[min(i, len(steps)-1)]
		i++
		mu.Unlock()
		return step(ctx, req, emit)
	}
}

func call(name string, args map[string]any) provider {
	return func(_ context.Context, _ models.Request, emit func(models.Event) error) error {
		return emit(models.Event{ToolCall: &models.ToolCall{Name: name, Args: args}})
	}
}

func broken(before string) provider {
	return func(_ context.Context, _ models.Request, emit func(models.Event) error) error {
		if before != "" {
			_ = emit(models.Event{Text: before})
		}
		return &models.Error{Provider: "fake", Kind: models.Server, Err: errors.New("PROVIDER-BODY")}
	}
}

type safeBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *safeBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}
func (s *safeBuffer) String() string { s.mu.Lock(); defer s.mu.Unlock(); return s.b.String() }

type rig struct {
	t       *testing.T
	url     string
	control *controltest.Server
	logs    *safeBuffer
	server  *Server
}

func newRig(t *testing.T, max int, providers ...provider) *rig {
	t.Helper()
	r := &rig{t: t, control: &controltest.Server{Secrets: []string{newKey}}, logs: &safeBuffer{}}
	ctrl := httptest.NewServer(r.control)
	t.Cleanup(ctrl.Close)
	chain := &models.Chain{FirstToken: 2 * time.Second, Total: 5 * time.Second}
	for i, p := range providers {
		chain.Entries = append(chain.Entries, &models.Entry{Provider: "fake" + strconv.Itoa(i), Model: "m", Client: p})
	}
	log := slog.New(slog.NewJSONHandler(r.logs, nil))
	r.server = New(&agent.Agent{Chain: chain, Control: &control.Client{BaseURL: ctrl.URL, Secret: newKey, HTTP: ctrl.Client()}, Log: log,
		ReplyDeadline: 5 * time.Second, SaveDeadline: 8 * time.Second}, []string{newKey, oldKey}, max, log)
	srv := httptest.NewUnstartedServer(r.server)
	srv.Config.ReadTimeout = 50 * time.Millisecond
	srv.Start()
	t.Cleanup(srv.Close)
	r.url = srv.URL
	return r
}

func body(message, language string) []byte {
	b, _ := json.Marshal(map[string]any{"requestId": "request-1", "conversationId": "cc_test", "language": language, "timeZone": "Asia/Kolkata",
		"now": time.Now().UnixMilli(), "pass": "pass-SECRETPASS", "turns": []map[string]string{{"role": "user", "channel": "chat", "text": message}}})
	return b
}

func (r *rig) post(ctx context.Context, b []byte) *http.Response {
	r.t.Helper()
	req, _ := http.NewRequestWithContext(ctx, "POST", r.url+"/v1/reply", bytes.NewReader(b))
	control.SetHeaders(req, newKey, b)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	r.t.Cleanup(func() { res.Body.Close() })
	return res
}

type result struct {
	text    string
	actions []string
	last    string
	data    string
}

func read(res *http.Response) result {
	var out result
	event := ""
	sc := bufio.NewScanner(res.Body)
	for sc.Scan() {
		if v, ok := strings.CutPrefix(sc.Text(), "event: "); ok {
			event = v
		}
		data, ok := strings.CutPrefix(sc.Text(), "data: ")
		if !ok {
			continue
		}
		out.last, out.data = event, data
		switch event {
		case "text":
			var piece struct{ Text string }
			_ = json.Unmarshal([]byte(data), &piece)
			out.text += piece.Text
		case "action":
			out.actions = append(out.actions, data)
		}
	}
	return out
}

func (r *rig) ask(message string) result {
	r.t.Helper()
	return read(r.post(context.Background(), body(message, "en-IN")))
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for range 400 {
		if ok() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("timed out: " + what)
}

func TestSignature(t *testing.T) {
	r := newRig(t, 4, text("Hello."))
	good := body("hi", "en-IN")
	send := func(key string, at time.Time, signed, sent []byte, path string) int {
		ts := strconv.FormatInt(at.UnixMilli(), 10)
		req, _ := http.NewRequest("POST", r.url+path, bytes.NewReader(sent))
		req.Header.Set("X-Chat-Timestamp", ts)
		req.Header.Set("X-Chat-Signature", control.Sign(key, "POST", "/v1/reply", ts, signed))
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		_, _ = io.Copy(io.Discard, res.Body)
		return res.StatusCode
	}
	now := time.Now()
	for name, c := range map[string]struct{ got, want int }{
		"first key":    {send(newKey, now, good, good, "/v1/reply"), 200},
		"rotated key":  {send(oldKey, now, good, good, "/v1/reply"), 200},
		"unknown key":  {send(strings.Repeat("x", 32), now, good, good, "/v1/reply"), 401},
		"old time":     {send(newKey, now.Add(-31*time.Second), good, good, "/v1/reply"), 401},
		"future time":  {send(newKey, now.Add(35*time.Second), good, good, "/v1/reply"), 401},
		"changed body": {send(newKey, now, good, body("other", "en-IN"), "/v1/reply"), 401},
		"query added":  {send(newKey, now, good, good, "/v1/reply?a=1"), 401},
		"bad body":     {send(newKey, now, []byte("{}"), []byte("{}"), "/v1/reply"), 400},
		"language":     {send(newKey, now, body("hi", "fr-FR"), body("hi", "fr-FR"), "/v1/reply"), 400},
		"too large":    {send(newKey, now, good, bytes.Repeat([]byte("a"), maxBody+1), "/v1/reply"), 400},
	} {
		if c.got != c.want {
			t.Errorf("%s: %d, want %d", name, c.got, c.want)
		}
	}
}

func TestStreamsBeforeModelFinishes(t *testing.T) {
	release := make(chan struct{})
	r := newRig(t, 4, func(_ context.Context, _ models.Request, emit func(models.Event) error) error {
		_ = emit(models.Event{Text: "First one. Sec"})
		<-release
		return emit(models.Event{Text: "ond one."})
	})
	res := r.post(context.Background(), body("hi", "en-IN"))
	if ct := res.Header.Get("Content-Type"); res.StatusCode != 200 || ct != "text/event-stream" {
		t.Fatalf("%d %s", res.StatusCode, ct)
	}
	br := bufio.NewReader(res.Body)
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(line, "data: ") {
			if line != "data: {\"text\":\"First one.\"}\n" {
				t.Fatalf("got %q", line)
			}
			break
		}
	}
	close(release)
	rest, _ := io.ReadAll(br)
	if !strings.Contains(string(rest), `{"text":" Second one."}`) || !strings.HasSuffix(string(rest), "event: done\ndata: {\"replay\":false,\"seq\":12}\n\n") {
		t.Fatalf("%q", rest)
	}
	want := control.Turn{Outcome: "ok", Text: "First one. Second one.", Actions: []json.RawMessage{}, Usage: []models.Attempt{{Provider: "fake0", Model: "m", InputTokens: 10, OutputTokens: 5, Outcome: "ok"}}}
	if turns := r.control.Turns(); len(turns) != 1 || !reflect.DeepEqual(turns[0], want) {
		t.Fatalf("%+v", turns)
	}
}

func TestDisconnectStillSaves(t *testing.T) {
	release, started := make(chan struct{}), make(chan struct{})
	r := newRig(t, 4, func(ctx context.Context, _ models.Request, emit func(models.Event) error) error {
		_ = emit(models.Event{Text: "One. "})
		close(started)
		select {
		case <-release:
		case <-ctx.Done():
			return ctx.Err()
		}
		return emit(models.Event{Text: "Two."})
	})
	ctx, cancel := context.WithCancel(context.Background())
	r.post(ctx, body("hi", "en-IN"))
	<-started
	cancel()
	time.Sleep(100 * time.Millisecond)
	close(release)
	eventually(t, "save", func() bool { return len(r.control.Turns()) == 1 })
	if turn := r.control.Turns()[0]; turn.Outcome != "ok" || turn.Text != "One. Two." {
		t.Fatalf("%+v", turn)
	}
}

func TestBusy(t *testing.T) {
	release, started := make(chan struct{}), make(chan struct{})
	r := newRig(t, 1, func(_ context.Context, _ models.Request, emit func(models.Event) error) error {
		close(started)
		<-release
		return emit(models.Event{Text: "Done."})
	})
	first := r.post(context.Background(), body("hi", "en-IN"))
	<-started
	res := r.post(context.Background(), body("hi", "en-IN"))
	if b, _ := io.ReadAll(res.Body); res.StatusCode != 503 || strings.TrimSpace(string(b)) != `{"reason":"busy"}` {
		t.Fatalf("%d %s", res.StatusCode, b)
	}
	close(release)
	if got := read(first); got.last != "done" {
		t.Fatalf("%+v", got)
	}
}

func TestFallback(t *testing.T) {
	r := newRig(t, 4, broken("held back without an ending"), text("From the second."))
	if got := r.ask("hi"); got.text != "From the second." || got.last != "done" {
		t.Fatalf("%+v", got)
	}
	if usage := r.control.Turns()[0].Usage; len(usage) != 2 || usage[0].Outcome != "failed" || usage[1].Outcome != "ok" {
		t.Fatalf("%+v", usage)
	}

	r = newRig(t, 4, broken("Already sent. More"), text("From the second."))
	if got := r.ask("hi"); got.text != "Already sent." || got.last != "error" || got.data != `{"code":"interrupted","retryable":true}` {
		t.Fatalf("%+v", got)
	}
	if turn := r.control.Turns()[0]; turn.Outcome != "failed" || turn.Text != "" || len(turn.Usage) != 1 {
		t.Fatalf("%+v", turn)
	}

	r = newRig(t, 4, broken(""), broken(""))
	if got := r.ask("hi"); got.data != `{"code":"unavailable","retryable":true}` {
		t.Fatalf("%+v", got)
	}
}

func TestToolLoop(t *testing.T) {
	var seen []models.Message
	slot := map[string]any{"providerId": "p1", "date": "2026-12-28", "time": "10:30", "service": "Online Consultation"}
	r := newRig(t, 4, script(call("offer_visit", slot), call("find_slots", map[string]any{"providerKind": "Robot", "date": "2026-12-28"}), call("offer_visit", slot), func(_ context.Context, req models.Request, emit func(models.Event) error) error {
		seen = req.Messages
		return text("Please check the card and tap Confirm.")(nil, req, emit)
	}))
	got := r.ask("find me a doctor")
	if got.last != "done" || !reflect.DeepEqual(got.actions, []string{`{"type":"offer","offer":{"id":"co_1"}}`}) {
		t.Fatalf("%+v", got)
	}
	if tools := r.control.Tools(); !reflect.DeepEqual(tools, []string{"find_slots", "offer_visit"}) {
		t.Fatalf("an offer that was not found must not reach the control server: %v", tools)
	}
	if len(seen) != 7 || seen[2].ToolResult.Content["error"] == nil || seen[4].ToolResult.Content["options"] == nil || seen[6].ToolResult.Content["offered"] != true {
		t.Fatalf("%+v", seen)
	}
	if turn := r.control.Turns()[0]; len(turn.Actions) != 1 || len(turn.Usage) != 4 {
		t.Fatalf("%+v", turn)
	}
}

func TestModelIsToldItsLanguageAndEarlierText(t *testing.T) {
	var seen []models.Message
	r := newRig(t, 4, func(_ context.Context, req models.Request, emit func(models.Event) error) error {
		seen = req.Messages
		if len(req.Messages) > 1 {
			return emit(models.Event{Text: "You have no visits."})
		}
		_ = emit(models.Event{Text: "Let me look. "})
		return emit(models.Event{ToolCall: &models.ToolCall{Name: "get_visits"}})
	})
	if got := r.ask("Show my visits"); got.last != "done" {
		t.Fatalf("%+v", got)
	}
	if len(seen) != 4 || seen[0].Text != "Show my visits\n\n(Reply only in Indian English.)" || seen[1].Text != "Let me look." || seen[2].ToolCall == nil {
		t.Fatalf("%+v", seen)
	}
}

func TestUnfoundedSentencesAreRetried(t *testing.T) {
	slot := map[string]any{"providerId": "p1", "date": "2026-12-28", "time": "10:30", "service": "Online Consultation"}
	for name, first := range map[string]string{
		"card":   "Please check the card and tap Confirm.",
		"markup": "Okay.</arg_value> <arg_key>date</arg_key>",
		"tool":   "I used offer_visit for you.",
		"date":   "Your next visit is on 28 December.",
	} {
		var forced []bool
		steps := script(text(first), call("find_slots", map[string]any{}), call("offer_visit", slot), text("Please check the card."))
		r := newRig(t, 4, func(ctx context.Context, req models.Request, emit func(models.Event) error) error {
			forced = append(forced, req.MustCall)
			return steps(ctx, req, emit)
		})
		got := r.ask("find me a doctor")
		if got.last != "done" || len(got.actions) != 1 || strings.Contains(got.text, "tap Confirm") || strings.ContainsAny(got.text, "<_") || strings.Contains(got.text, "28 December") || !strings.HasSuffix(got.text, "Please check the card.") {
			t.Errorf("%s: %+v", name, got)
		}
		if want := name == "card" || name == "date"; len(forced) != 4 || forced[0] || forced[1] != want || forced[2] || forced[3] {
			t.Errorf("%s: forced %v", name, forced)
		}
	}
}

func TestOneTimeInWordsGetsACard(t *testing.T) {
	slot := map[string]any{"providerId": "p1", "date": "2026-12-28", "time": "10:30", "service": "Online Consultation"}
	said := "Dr. Asha Rao is free on Monday, 28 December at 10:30."
	r := newRig(t, 4, script(call("find_slots", map[string]any{}), text(said), call("offer_visit", slot), text(said+" Please check the card.")))
	if got := r.ask("10:30 please"); got.last != "done" || len(got.actions) != 1 || got.text != said+" Please check the card." {
		t.Fatalf("%+v", got)
	}
	r = newRig(t, 4, script(call("find_slots", map[string]any{}), text("Dr. Asha Rao is free at 10:30 and 14:00. Which one?")))
	if got := r.ask("find me a doctor"); got.last != "done" || len(got.actions) != 0 {
		t.Fatalf("a choice of times is not a proposal: %+v", got)
	}
}

func TestFailureBetweenStepsIsRetried(t *testing.T) {
	r := newRig(t, 4, script(
		func(ctx context.Context, req models.Request, emit func(models.Event) error) error {
			_ = text("Let me look. ")(ctx, req, emit)
			return call("get_visits", map[string]any{})(ctx, req, emit)
		},
		func(context.Context, models.Request, func(models.Event) error) error {
			return &models.Error{Provider: "fake", Kind: models.RateLimited, Err: errors.New("busy")}
		},
		text("You have one visit."),
	))
	if got := r.ask("my visits"); got.last != "done" || got.text != "Let me look. You have one visit." {
		t.Fatalf("%+v", got)
	}
}

func TestOldAnswersAreNotSentToTheModel(t *testing.T) {
	var got models.Request
	r := newRig(t, 4, func(ctx context.Context, req models.Request, emit func(models.Event) error) error {
		got = req
		return text("Okay.")(ctx, req, emit)
	})
	b, _ := json.Marshal(map[string]any{"requestId": "request-1", "conversationId": "cc_test", "language": "en-IN", "timeZone": "Asia/Kolkata", "now": 1798223400000, "pass": "pass",
		"turns": []map[string]string{{"role": "user", "text": "plan"}, {"role": "assistant", "text": "Old visit on 14 December."}, {"role": "user", "text": "and Monday?"}, {"role": "assistant", "text": "9 or 10:30?"}, {"role": "user", "text": "10:30"}}})
	if out := read(r.post(context.Background(), b)); out.last != "done" {
		t.Fatalf("%+v", out)
	}
	if len(got.Messages) != 5 || strings.Contains(got.Messages[1].Text, "14 December") || got.Messages[3].Text != "9 or 10:30?" {
		t.Fatalf("%+v", got.Messages)
	}
}

func TestToolLimitAndErrors(t *testing.T) {
	rounds := 0
	var results []models.Message
	r := newRig(t, 4, func(_ context.Context, req models.Request, emit func(models.Event) error) error {
		rounds++
		if len(req.Tools) == 0 {
			results = req.Messages
			return emit(models.Event{Text: "I could not load your visits."})
		}
		_ = emit(models.Event{ToolCall: &models.ToolCall{Name: "drop_table"}})
		return emit(models.Event{ToolCall: &models.ToolCall{Name: "get_visits"}})
	})
	r.control.Tool = func(string, map[string]any) (int, any) { return 500, nil }
	if got := r.ask("my visits"); got.last != "done" || got.text == "" || rounds != 5 {
		t.Fatalf("%+v after %d rounds", got, rounds)
	}
	if results[2].ToolResult.Content["error"] != "unsupported tool" || results[4].ToolResult.Content["error"] != "unavailable" {
		t.Fatalf("%+v", results)
	}
}

func TestOpenScreenAndSOS(t *testing.T) {
	r := newRig(t, 4, script(func(ctx context.Context, req models.Request, emit func(models.Event) error) error {
		_ = emit(models.Event{Text: "Here you go."})
		return call("open_screen", map[string]any{"screen": "medicines"})(ctx, req, emit)
	}, broken("must not run")))
	if got := r.ask("open medicines"); got.last != "done" || !reflect.DeepEqual(got.actions, []string{`{"screen":"medicines","type":"open_screen"}`}) {
		t.Fatalf("%+v", got)
	}
	r = newRig(t, 4, call("open_sos", nil))
	if got := r.ask("something is very wrong"); !strings.Contains(got.text, "112") || len(got.actions) != 1 || got.actions[0] != `{"type":"sos"}` || got.last != "done" {
		t.Fatalf("%+v", got)
	}
}

func TestScreenButtonBelongsToThisMessage(t *testing.T) {
	screen := func(name string) provider { return call("open_screen", map[string]any{"screen": name}) }
	and := func(steps ...provider) provider {
		return func(ctx context.Context, req models.Request, emit func(models.Event) error) error {
			for _, s := range steps {
				if err := s(ctx, req, emit); err != nil {
					return err
				}
			}
			return nil
		}
	}
	answer := text("Your next visit is with Dr. Asha Rao.")
	records := []string{`{"screen":"records","type":"open_screen"}`}
	for name, c := range map[string]struct {
		steps []provider
		want  []string
		text  string
	}{
		"carried over":             {[]provider{call("get_visits", nil), and(answer, screen("records")), text("no")}, nil, "Your next visit is with Dr. Asha Rao."},
		"check fails":              {[]provider{call("get_visits", nil), and(answer, screen("records")), broken("")}, nil, "Your next visit is with Dr. Asha Rao."},
		"asked for another screen": {[]provider{screen("records"), screen("profile"), answer}, nil, "Your next visit is with Dr. Asha Rao."},
		"asked for":                {[]provider{and(screen("records"), call("get_visits", nil)), screen("records"), answer}, records, "Your next visit is with Dr. Asha Rao."},
		"matches the lookup":       {[]provider{and(screen("records"), call("get_records", nil)), text("You have one report.")}, records, "You have one report."},
		"promise without a button": {[]provider{and(text("You are welcome. The button is below."), screen("records")), text("no"), text("Anything else?")}, nil, "You are welcome. Anything else?"},
	} {
		r := newRig(t, 4, script(c.steps...))
		b, _ := json.Marshal(map[string]any{"requestId": "request-1", "conversationId": "cc_test", "language": "en-IN", "timeZone": "Asia/Kolkata", "now": time.Now().UnixMilli(), "pass": "pass",
			"turns": []map[string]string{{"role": "user", "text": "Open my records"}, {"role": "assistant", "text": "Tap the button below."}, {"role": "user", "text": "When is my next appointment?"}}})
		if got := read(r.post(context.Background(), b)); got.last != "done" || got.text != c.text || !reflect.DeepEqual(got.actions, c.want) {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestStop(t *testing.T) {
	want := `{"code":"stopped","retryable":false}`
	r := newRig(t, 4, call("get_visits", nil), text("must not run"))
	r.control.Tool = func(string, map[string]any) (int, any) { return 409, map[string]any{"stop": true} }
	if got := r.ask("my visits"); got.last != "error" || got.data != want || len(r.control.Turns()) != 0 {
		t.Fatalf("%+v", got)
	}
	r = newRig(t, 4, text("Hello there."))
	r.control.Save = func(int) int { return 409 }
	if got := r.ask("hi"); got.last != "error" || got.data != want {
		t.Fatalf("%+v", got)
	}
}

func TestSaveRetriesThenDone(t *testing.T) {
	r := newRig(t, 4, text("Hello there."))
	r.control.Save = func(n int) int {
		if n < 3 {
			return 503
		}
		return 200
	}
	if got := r.ask("hi"); got.last != "done" || len(r.control.Turns()) != 1 {
		t.Fatalf("%+v", got)
	}
	r = newRig(t, 4, script(func(ctx context.Context, req models.Request, emit func(models.Event) error) error {
		_ = emit(models.Event{Text: "Hello there."})
		return call("open_screen", map[string]any{"screen": "home"})(ctx, req, emit)
	}))
	r.control.Save = func(int) int { return 400 }
	if got := r.ask("hi"); got.data != `{"code":"interrupted","retryable":true}` || got.actions != nil {
		t.Fatalf("done or an action was sent for an unsaved reply: %+v", got)
	}
}

func TestSafetyInReply(t *testing.T) {
	r := newRig(t, 4, text("Sure. You have diab", "etes. Take 500", " mg of Metformin."))
	got := r.ask("what is wrong with me")
	if got.text != "Sure. I can't give medical advice here. A doctor can help you with this, and I can find a time for you." || got.last != "done" || r.control.Turns()[0].Text != got.text {
		t.Fatalf("%+v", got)
	}
	r = newRig(t, 4, text("Your visit is booked."))
	if got := r.ask("yes"); !strings.HasPrefix(got.text, "Nothing is final until you tap Confirm") {
		t.Fatalf("%+v", got)
	}
	dose := "Your list shows Metformin, 500 mg, Twice daily."
	r = newRig(t, 4, script(call("get_medicines", nil), text(dose)))
	if got := r.ask("my medicines"); got.text != dose {
		t.Fatalf("%+v", got)
	}
	r = newRig(t, 4, text(dose))
	if got := r.ask("my medicines"); strings.Contains(got.text, "500") {
		t.Fatalf("a dose passed without get_medicines: %+v", got)
	}
	r = newRig(t, 4, broken("Take 2 tablets. "), text("Hello."))
	if got := r.ask("hi"); got.text != "Hello." {
		t.Fatalf("a blocked draft leaked into the fallback: %+v", got)
	}
}

func TestEmergencySkipsTheModel(t *testing.T) {
	r := newRig(t, 4, broken("must not run"))
	for language, c := range map[string][2]string{
		"en-IN": {"I have chest pain", "This sounds urgent."},
		"hi-IN": {"मुझे सीने में दर्द है", "यह ज़रूरी लग रहा है।"},
		"te-IN": {"నాకు ఛాతీ నొప్పి", "ఇది అత్యవసరంగా"},
		"kn-IN": {"ನನಗೆ ಎದೆ ನೋವು", "ಇದು ತುರ್ತು"},
		"ta-IN": {"எனக்கு நெஞ்சு வலி", "இது அவசரமாகத்"},
		"hi-IN dictated in Urdu": {"میرے سینے میں درد ہے", "یہ ہنگامی"},
	} {
		language, _, _ := strings.Cut(language, " ")
		for _, app := range []string{language, "en-IN"} {
			got := read(r.post(context.Background(), body(c[0], app)))
			if !strings.HasPrefix(got.text, c[1]) || !strings.Contains(got.text, "112") || !reflect.DeepEqual(got.actions, []string{`{"type":"sos"}`}) || got.last != "done" {
				t.Errorf("%s: %+v", language, got)
			}
		}
	}
	if got := read(r.post(context.Background(), body("chest pain", "ta-IN"))); !strings.HasPrefix(got.text, "இது") {
		t.Errorf("English input must use the app language: %+v", got)
	}
	for _, turn := range r.control.Turns() {
		if turn.Outcome != "ok" || len(turn.Usage) != 0 || len(turn.Actions) != 1 {
			t.Fatalf("%+v", turn)
		}
	}
}

func TestHistoryAndPrompt(t *testing.T) {
	var got models.Request
	r := newRig(t, 4, func(ctx context.Context, req models.Request, emit func(models.Event) error) error {
		got = req
		return text("Okay.")(ctx, req, emit)
	})
	b, _ := json.Marshal(map[string]any{"requestId": "request-1", "conversationId": "cc_test", "language": "te-IN", "timeZone": "Asia/Kolkata", "now": 1798223400000, "pass": "pass",
		"turns": []map[string]string{{"role": "assistant", "text": "old"}, {"role": "user", "text": "a", "channel": "voice"}, {"role": "user", "text": "b"}, {"role": "assistant", "text": "c"}, {"role": "user", "text": "d"}}})
	if out := read(r.post(context.Background(), b)); out.last != "done" {
		t.Fatalf("%+v", out)
	}
	want := []models.Message{{Role: "user", Text: "a\nb"}, {Role: "assistant", Text: "c"}, {Role: "user", Text: "d"}}
	if !reflect.DeepEqual(got.Messages, want) || !strings.Contains(got.System, "Telugu (Telugu script)") || !strings.Contains(got.System, "(2026-12-26) and the time is 00:00") {
		t.Fatalf("%+v", got.Messages)
	}
}

func TestLogsHaveNoContent(t *testing.T) {
	r := newRig(t, 4, broken("Leaky answer. rest"))
	r.ask("PRIVATEQUESTION about Metformin")
	r2 := newRig(t, 4, script(call("SECRETTOOL", nil), call("get_medicines", nil), text("Leaky answer.")))
	r2.ask("PRIVATEQUESTION")
	eventually(t, "log", func() bool { return strings.Contains(r2.logs.String(), "reply finished") })
	logs := r.logs.String() + r2.logs.String()
	for _, secret := range []string{"PRIVATE", "Leaky", "Metformin", "PROVIDER-BODY", "SECRET", newKey} {
		if strings.Contains(logs, secret) {
			t.Errorf("logs contain %q: %s", secret, logs)
		}
	}
	for _, field := range []string{`"requestId":"request-1"`, `"conversationId":"cc_test"`, `"error":"server"`, `"provider":"fake0"`} {
		if !strings.Contains(logs, field) {
			t.Errorf("logs miss %s: %s", field, logs)
		}
	}
}

func TestReadiness(t *testing.T) {
	status := func(s *Server, path string) int {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w.Code
	}
	unset := New(nil, nil, 1, slog.New(slog.DiscardHandler))
	if status(unset, "/healthz") != 200 || status(unset, "/readyz") != 503 {
		t.Fatal("an unconfigured worker must be healthy but not ready")
	}
	r := newRig(t, 1, text("Hi."))
	if status(r.server, "/readyz") != 200 {
		t.Fatal("not ready")
	}
	r.server.Drain()
	if status(r.server, "/healthz") != 200 || status(r.server, "/readyz") != 503 {
		t.Fatal("a draining worker must be healthy but not ready")
	}
}
