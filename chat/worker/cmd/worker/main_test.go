package main

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/control"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/control/controltest"
)

var key = strings.Repeat("k", 32)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestLoad(t *testing.T) {
	base := map[string]string{"CHAT_CONTROL_URL": "https://api.example.com/", "CHAT_WORKER_SECRETS": key + ", short," + key, "SARVAM_API_KEY": "a", "GEMINI_API_KEY": "b"}
	c := load(env(base))
	if len(c.problems) != 0 || len(c.entries) != 2 || c.entries[0].Model != "sarvam-105b" || c.listen != ":8460" || c.maxReplies != 32 || len(c.secrets) != 2 || c.controlURL != "https://api.example.com" {
		t.Fatalf("%+v", c)
	}
	for name, change := range map[string][2]string{
		"plain http":  {"CHAT_CONTROL_URL", "http://api.example.com"},
		"no secret":   {"CHAT_WORKER_SECRETS", "short"},
		"mock":        {"CHAT_MODELS", "mock:mock"},
		"bad model":   {"CHAT_MODELS", "sarvam:sarvam-105b,other:x"},
		"bad replies": {"CHAT_MAX_REPLIES", "0"},
	} {
		m := map[string]string{}
		for k, v := range base {
			m[k] = v
		}
		m[change[0]] = change[1]
		if c := load(env(m)); len(c.problems) == 0 {
			t.Errorf("%s accepted", name)
		}
	}
	delete(base, "SARVAM_API_KEY")
	if c := load(env(base)); len(c.problems) != 0 || len(c.entries) != 1 || !slices.Equal(c.skipped, []string{"sarvam"}) {
		t.Fatalf("%+v", c)
	}
}

func TestShutdownFinishesRunningReplies(t *testing.T) {
	fake := &controltest.Server{Secrets: []string{key}}
	ctrl := httptest.NewServer(fake)
	defer ctrl.Close()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	cfg := load(env(map[string]string{"CHAT_CONTROL_URL": ctrl.URL, "CHAT_WORKER_SECRETS": key, "CHAT_MODELS": "mock:mock", "CHAT_ALLOW_MOCK": "true"}))
	ctx, stop := context.WithCancel(context.Background())
	finished := make(chan error, 1)
	go func() { finished <- serve(ctx, cfg, ln, 50*time.Millisecond, slog.New(slog.DiscardHandler)) }()

	url := "http://" + ln.Addr().String()
	body := []byte(`{"requestId":"request-1","conversationId":"cc_1","language":"en-IN","timeZone":"Asia/Kolkata","now":1798223400000,"pass":"pass","turns":[{"role":"user","channel":"chat","text":"hi"}]}`)
	req, _ := http.NewRequest("POST", url+"/v1/reply", bytes.NewReader(body))
	control.SetHeaders(req, key, body)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	stop()
	time.Sleep(150 * time.Millisecond)
	if _, err := net.DialTimeout("tcp", ln.Addr().String(), time.Second); err == nil {
		t.Error("still accepting connections while draining")
	}
	select {
	case <-finished:
		t.Fatal("stopped before the reply finished")
	default:
	}
	out, _ := io.ReadAll(res.Body)
	if !strings.Contains(string(out), "event: done") {
		t.Fatalf("reply cut: %s", out)
	}
	if err := <-finished; err != nil || len(fake.Turns()) != 1 {
		t.Fatalf("%v %d", err, len(fake.Turns()))
	}
}
