package router

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

var impl = map[string]map[string]bool{
	ASR: {"a1": true, "a2": true}, LLM: {"l1": true, "l2": true}, TTS: {"t1": true},
}

func cfg(t *testing.T, retries int) *Config {
	raw := `{"routes":{"en-IN":{"asr":[{"provider":"a1","model":"m","enabled":true}],
	"llm":[{"provider":"l1","model":"m","enabled":true},{"provider":"l2","model":"m","enabled":true}],
	"tts":[{"provider":"t1","model":"m","enabled":true,"maxConcurrent":1}]}},
	"policy":{"asr":{"timeoutMs":100,"maxRetries":1,"breakerFailures":2,"breakerCooldownMs":1000},
	"llm":{"timeoutMs":100,"maxRetries":` + string(rune('0'+retries)) + `,"breakerFailures":2,"breakerCooldownMs":1000},
	"tts":{"timeoutMs":100,"maxRetries":0,"breakerFailures":2,"breakerCooldownMs":1000}}}`
	c, err := Parse(1, []byte(raw), impl)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func serverErr(p string) error {
	return &providers.Error{Provider: p, Kind: providers.Server, Err: errors.New("x")}
}

func TestBreakerOpensAfterFailures(t *testing.T) {
	r, c := New(), cfg(t, 1)
	e := c.Routes["en-IN"][ASR][0]
	p := c.Policy[ASR]
	r.Report(ASR, e, p, serverErr("a1"))
	if !r.Available(ASR, e) {
		t.Fatal("opened after one failure")
	}
	r.Report(ASR, e, p, serverErr("a1"))
	if r.Available(ASR, e) {
		t.Fatal("not open after two failures")
	}
	// Canceled (barge-in) never counts against a provider.
	r2 := New()
	for i := 0; i < 5; i++ {
		r2.Report(ASR, e, p, &providers.Error{Kind: providers.Canceled})
	}
	if !r2.Available(ASR, e) {
		t.Fatal("cancellation opened the circuit")
	}
}

func TestRateLimitCooldownAndAuth(t *testing.T) {
	r, c := New(), cfg(t, 1)
	now := time.Unix(1000, 0)
	r.now = func() time.Time { return now }
	e := c.Routes["en-IN"][ASR][0]
	r.Report(ASR, e, c.Policy[ASR], &providers.Error{Kind: providers.RateLimited, RetryAfter: 30 * time.Second})
	b := r.br(key(ASR, e))
	if b.openUntil != now.Add(30*time.Second) {
		t.Fatalf("Retry-After not respected: %v", b.openUntil.Sub(now))
	}
	r.Report(ASR, e, c.Policy[ASR], &providers.Error{Kind: providers.Auth})
	probes := 0
	r.Probe = func(context.Context, string, Entry, string) error { probes++; return nil }
	now = now.Add(time.Hour)
	r.ProbeOpen(context.Background(), c)
	if probes != 0 || r.Available(ASR, e) {
		t.Fatal("auth-disabled provider was probed or reopened")
	}
}

func TestHalfOpenNeedsTwoProbes(t *testing.T) {
	r, c := New(), cfg(t, 1)
	now := time.Unix(1000, 0)
	r.now = func() time.Time { return now }
	e := c.Routes["en-IN"][ASR][0]
	r.Report(ASR, e, c.Policy[ASR], serverErr("a1"))
	r.Report(ASR, e, c.Policy[ASR], serverErr("a1"))
	r.Probe = func(context.Context, string, Entry, string) error { return nil }
	r.ProbeOpen(context.Background(), c)
	if r.Available(ASR, e) {
		t.Fatal("probed before cooldown")
	}
	now = now.Add(2 * time.Second)
	r.ProbeOpen(context.Background(), c)
	if r.Available(ASR, e) {
		t.Fatal("closed after a single probe")
	}
	r.ProbeOpen(context.Background(), c)
	if !r.Available(ASR, e) {
		t.Fatal("not closed after two probes")
	}
}

func TestFailoverAndSharedRetryBudget(t *testing.T) {
	r, c := New(), cfg(t, 1)
	var tried []string
	_, a, err := Run(context.Background(), r, c, "en-IN", LLM, func(_ context.Context, a Attempt) (int, error) {
		tried = append(tried, a.Entry.Provider)
		if a.Entry.Provider == "l1" {
			return 0, serverErr("l1")
		}
		return 7, nil
	})
	if err != nil || a.Entry.Provider != "l2" || !a.Fallback || len(tried) != 2 {
		t.Fatalf("failover: %v %+v %v", err, a, tried)
	}
	// MaxRetries 0: the switch itself would be a retry, so only one attempt.
	r2, c0 := New(), cfg(t, 0)
	n := 0
	_, _, err = Run(context.Background(), r2, c0, "en-IN", LLM, func(context.Context, Attempt) (int, error) { n++; return 0, serverErr("l") })
	if err == nil || n != 1 {
		t.Fatalf("retry budget not shared: %d attempts", n)
	}
}

func TestPartialNeverRetried(t *testing.T) {
	r, c := New(), cfg(t, 3)
	n := 0
	_, _, err := Run(context.Background(), r, c, "en-IN", LLM, func(context.Context, Attempt) (int, error) {
		n++
		return 0, &providers.Error{Kind: providers.Server, Partial: true, Err: errors.New("mid")}
	})
	if err == nil || n != 1 {
		t.Fatalf("partial retried: %d", n)
	}
}

func TestConcurrencyLimit(t *testing.T) {
	r, c := New(), cfg(t, 0)
	e := c.Routes["en-IN"][TTS][0]
	rel, ok := r.Acquire(TTS, e)
	if !ok {
		t.Fatal("first acquire failed")
	}
	if _, ok := r.Acquire(TTS, e); ok {
		t.Fatal("limit 1 allowed two")
	}
	_, _, err := Run(context.Background(), r, c, "en-IN", TTS, func(context.Context, Attempt) (int, error) { return 1, nil })
	if !errors.Is(err, ErrNoRoute) {
		t.Fatalf("want ErrNoRoute when full, got %v", err)
	}
	rel()
	if _, ok := r.Acquire(TTS, e); !ok {
		t.Fatal("slot not released")
	}
}

func TestStoreKeepsLastValid(t *testing.T) {
	var s Store
	good := `{"routes":{"en-IN":{"asr":[{"provider":"a1","model":"m","enabled":true}],"llm":[{"provider":"l1","model":"m","enabled":true}],"tts":[{"provider":"t1","model":"m","enabled":true}]}},"policy":{"asr":{"timeoutMs":1,"maxRetries":0,"breakerFailures":1,"breakerCooldownMs":1},"llm":{"timeoutMs":1,"maxRetries":0,"breakerFailures":1,"breakerCooldownMs":1},"tts":{"timeoutMs":1,"maxRetries":0,"breakerFailures":1,"breakerCooldownMs":1}}}`
	if err := s.Update(1, []byte(good), impl); err != nil {
		t.Fatal(err)
	}
	bad := `{"routes":{"en-IN":{"asr":[{"provider":"azure","model":"m","enabled":true}]}}}`
	if err := s.Update(2, []byte(bad), impl); err == nil {
		t.Fatal("unimplemented provider accepted")
	}
	if s.Get().Version != 1 {
		t.Fatal("bad update replaced the last valid config")
	}
}

// Primary fails: the same request moves to the secondary at once (no backoff), the
// primary's circuit opens so later turns start on the secondary, and after the cooldown
// two good probes put the primary back first.
func TestPrimaryFailsOverAtOnceAndComesBack(t *testing.T) {
	r, c := New(), cfg(t, 1)
	p := c.Policy[LLM]
	p.BreakerFailures = 1
	c.Policy[LLM] = p
	now := time.Unix(1000, 0)
	r.now = func() time.Time { return now }
	for i := 0; i < 20; i++ { // backoff is random: repeat so a sleep would show up
		r.breakers = map[string]*breaker{}
		start := time.Now()
		_, a, err := Run(context.Background(), r, c, "en-IN", LLM, func(_ context.Context, a Attempt) (int, error) {
			if a.Entry.Provider == "l1" {
				return 0, serverErr("l1")
			}
			return 1, nil
		})
		if err != nil || a.Entry.Provider != "l2" {
			t.Fatalf("failover: %v %+v", err, a)
		}
		if d := time.Since(start); d > 50*time.Millisecond {
			t.Fatalf("switching providers waited %v", d)
		}
	}
	if got := r.Candidates(c, "en-IN", LLM, nil); len(got) != 1 || got[0].Provider != "l2" {
		t.Fatalf("after one failure the next turn should start on the secondary: %v", got)
	}
	r.Probe = func(context.Context, string, Entry, string) error { return nil }
	now = now.Add(2 * time.Second)
	r.ProbeOpen(context.Background(), c)
	r.ProbeOpen(context.Background(), c)
	if got := r.Candidates(c, "en-IN", LLM, nil); len(got) != 2 || got[0].Provider != "l1" {
		t.Fatalf("primary should be back first: %v", got)
	}
}

// Both circuits open (primary out, then the fallback slow once): the caller still gets a try.
func TestAllCircuitsOpenStillTries(t *testing.T) {
	r, c := New(), cfg(t, 1)
	p := c.Policy[LLM]
	p.BreakerFailures = 1
	c.Policy[LLM] = p
	for _, e := range c.Routes["en-IN"][LLM] {
		r.Report(LLM, e, p, serverErr(e.Provider))
	}
	if len(r.Candidates(c, "en-IN", LLM, nil)) != 0 {
		t.Fatal("setup: both circuits should be open")
	}
	_, a, err := Run(context.Background(), r, c, "en-IN", LLM, func(_ context.Context, a Attempt) (int, error) { return 1, nil })
	if err != nil || a.Entry.Provider != "l1" {
		t.Fatalf("all-open should still try the primary: %v %+v", err, a)
	}
}

// Recovery needs two probe rounds even when several languages share the entry.
func TestProbeOncePerRound(t *testing.T) {
	raw := `{"routes":{"en-IN":{"asr":[{"provider":"a1","model":"m","enabled":true}],"llm":[{"provider":"l1","model":"m","enabled":true}],"tts":[{"provider":"t1","model":"m","enabled":true}]},
	"hi-IN":{"asr":[{"provider":"a1","model":"m","enabled":true}],"llm":[{"provider":"l1","model":"m","enabled":true}],"tts":[{"provider":"t1","model":"m","enabled":true}]}},
	"policy":{"asr":{"timeoutMs":100,"maxRetries":1,"breakerFailures":1,"breakerCooldownMs":1000},"llm":{"timeoutMs":100,"maxRetries":1,"breakerFailures":1,"breakerCooldownMs":1000},"tts":{"timeoutMs":100,"maxRetries":0,"breakerFailures":1,"breakerCooldownMs":1000}}}`
	c, err := Parse(1, []byte(raw), impl)
	if err != nil {
		t.Fatal(err)
	}
	r := New()
	now := time.Unix(1000, 0)
	r.now = func() time.Time { return now }
	e := c.Routes["en-IN"][LLM][0]
	r.Report(LLM, e, c.Policy[LLM], serverErr("l1"))
	probes := 0
	r.Probe = func(context.Context, string, Entry, string) error { probes++; return nil }
	now = now.Add(2 * time.Second)
	r.ProbeOpen(context.Background(), c)
	if probes != 1 || r.Available(LLM, e) {
		t.Fatalf("one round: %d probes, closed=%v; want 1 probe and still open", probes, r.Available(LLM, e))
	}
	r.ProbeOpen(context.Background(), c)
	if !r.Available(LLM, e) {
		t.Fatal("not closed after the second round")
	}
}
