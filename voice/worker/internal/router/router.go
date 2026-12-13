// Package router picks a provider for each stage from the versioned routing map,
// and keeps each provider's circuit breaker and concurrency limit.
package router

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"sync"
	"sync/atomic"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

const (
	ASR = "asr"
	LLM = "llm"
	TTS = "tts"
)

type Entry struct {
	Provider      string `json:"provider"`
	Model         string `json:"model"`
	Voice         string `json:"voice,omitempty"`
	Enabled       bool   `json:"enabled"`
	MaxConcurrent int    `json:"maxConcurrent,omitempty"`
}

type StagePolicy struct {
	TimeoutMs         int `json:"timeoutMs"`
	MaxRetries        int `json:"maxRetries"`
	BreakerFailures   int `json:"breakerFailures"`
	BreakerCooldownMs int `json:"breakerCooldownMs"`
}

type Config struct {
	Version int                           `json:"-"`
	Routes  map[string]map[string][]Entry `json:"routes"`
	Policy  map[string]StagePolicy        `json:"policy"`
}

// Parse validates a config from the control plane. Unknown or unimplemented
// enabled providers are rejected here too: the worker does not trust the API blindly.
func Parse(version int, raw []byte, implemented map[string]map[string]bool) (*Config, error) {
	var c Config
	if err := json.Unmarshal(raw, &c); err != nil {
		return nil, err
	}
	c.Version = version
	for lang, stages := range c.Routes {
		for _, stage := range []string{ASR, LLM, TTS} {
			list := stages[stage]
			ok := false
			for _, e := range list {
				if e.Enabled && !implemented[stage][e.Provider] {
					return nil, fmt.Errorf("%s.%s: provider %q is not available on this worker", lang, stage, e.Provider)
				}
				ok = ok || e.Enabled
			}
			if !ok {
				return nil, fmt.Errorf("%s.%s has no enabled provider", lang, stage)
			}
		}
	}
	for _, stage := range []string{ASR, LLM, TTS} {
		p, ok := c.Policy[stage]
		if !ok || p.TimeoutMs <= 0 || p.MaxRetries < 0 || p.BreakerFailures <= 0 || p.BreakerCooldownMs <= 0 {
			return nil, fmt.Errorf("policy.%s is incomplete", stage)
		}
	}
	return &c, nil
}

// Store holds the latest valid config. A bad update keeps the last valid version.
type Store struct{ cur atomic.Pointer[Config] }

func (s *Store) Get() *Config { return s.cur.Load() }

func (s *Store) Update(version int, raw []byte, implemented map[string]map[string]bool) error {
	c, err := Parse(version, raw, implemented)
	if err != nil {
		return err
	}
	s.cur.Store(c)
	return nil
}

// ---- Circuit breaker per provider+model+stage.

type state int

const (
	closed state = iota
	open
	halfOpen
)

type breaker struct {
	mu        sync.Mutex
	st        state
	failures  int
	openUntil time.Time
	cooldown  time.Duration
	successes int  // consecutive successful probes while half-open
	disabled  bool // invalid credentials: stays open until restart or config change
}

// ProbeLock lets only one worker in the fleet probe a provider at a time.
type ProbeLock interface {
	TryLock(ctx context.Context, key string, ttl time.Duration) bool
}

type localLock struct{}

func (localLock) TryLock(context.Context, string, time.Duration) bool { return true }

// Prober runs a tiny synthetic request against one provider entry.
type Prober func(ctx context.Context, stage string, e Entry, language string) error

type Router struct {
	mu       sync.Mutex
	breakers map[string]*breaker
	sems     map[string]chan struct{}
	Lock     ProbeLock
	Probe    Prober
	OnChange func(key, state string) // metrics and alerts; never includes secrets
	now      func() time.Time
}

func New() *Router {
	return &Router{breakers: map[string]*breaker{}, sems: map[string]chan struct{}{}, Lock: localLock{}, now: time.Now}
}

func key(stage string, e Entry) string { return stage + "|" + e.Provider + "|" + e.Model }

func (r *Router) br(k string) *breaker {
	r.mu.Lock()
	defer r.mu.Unlock()
	b := r.breakers[k]
	if b == nil {
		b = &breaker{}
		r.breakers[k] = b
	}
	return b
}

// Available reports whether the circuit lets real traffic through.
func (r *Router) Available(stage string, e Entry) bool {
	b := r.br(key(stage, e))
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.st == closed && !b.disabled
}

// Candidates returns enabled entries in priority order whose circuits are closed.
func (r *Router) Candidates(c *Config, language, stage string, exclude map[string]bool) []Entry {
	var out []Entry
	for _, e := range c.Routes[language][stage] {
		if e.Enabled && !exclude[e.Provider] && r.Available(stage, e) {
			out = append(out, e)
		}
	}
	return out
}

// Acquire takes a concurrency slot for the provider, or reports false when full.
func (r *Router) Acquire(stage string, e Entry) (release func(), ok bool) {
	if e.MaxConcurrent <= 0 {
		return func() {}, true
	}
	k := key(stage, e)
	r.mu.Lock()
	sem := r.sems[k]
	if sem == nil || cap(sem) != e.MaxConcurrent {
		sem = make(chan struct{}, e.MaxConcurrent)
		r.sems[k] = sem
	}
	r.mu.Unlock()
	select {
	case sem <- struct{}{}:
		return func() { <-sem }, true
	default:
		return nil, false
	}
}

// Report records the outcome of a real request.
func (r *Router) Report(stage string, e Entry, p StagePolicy, err error) {
	k := key(stage, e)
	b := r.br(k)
	b.mu.Lock()
	defer b.mu.Unlock()
	kind := providers.KindOf(err)
	switch {
	case err == nil:
		b.failures = 0
		return
	case kind == providers.Canceled || kind == providers.BadRequest:
		return // not the provider's fault
	case kind == providers.Auth:
		b.disabled = true
		b.st = open
		r.changed(k, "disabled_auth")
		return
	case kind == providers.RateLimited:
		var pe *providers.Error
		wait := time.Duration(p.BreakerCooldownMs) * time.Millisecond
		if errors.As(err, &pe) && pe.RetryAfter > wait {
			wait = pe.RetryAfter
		}
		b.trip(r.now(), wait)
		r.changed(k, "open_rate_limited")
		return
	}
	b.failures++
	if b.failures >= p.BreakerFailures {
		b.trip(r.now(), time.Duration(p.BreakerCooldownMs)*time.Millisecond)
		r.changed(k, "open")
	}
}

func (b *breaker) trip(now time.Time, cooldown time.Duration) {
	b.st = open
	b.cooldown = cooldown
	b.openUntil = now.Add(cooldown)
	b.successes = 0
}

func (r *Router) changed(k, s string) {
	if r.OnChange != nil {
		r.OnChange(k, s)
	}
}

// ProbeOpen runs one synthetic probe for every open circuit past its cooldown.
// Two consecutive successes close it; a failure reopens with doubled cooldown.
func (r *Router) ProbeOpen(ctx context.Context, c *Config) {
	if c == nil || r.Probe == nil {
		return
	}
	seen := map[string]bool{} // languages share entries: one probe per breaker per round
	for lang, stages := range c.Routes {
		for stage, list := range stages {
			for _, e := range list {
				k := key(stage, e)
				if !e.Enabled || seen[k] {
					continue
				}
				seen[k] = true
				b := r.br(k)
				b.mu.Lock()
				due := (b.st == open || b.st == halfOpen) && !b.disabled && !r.now().Before(b.openUntil)
				if due {
					b.st = halfOpen
				}
				cooldown := b.cooldown
				b.mu.Unlock()
				if !due || !r.Lock.TryLock(ctx, "voice:probe:"+k, cooldown) {
					continue
				}
				pctx, cancel := context.WithTimeout(ctx, time.Duration(c.Policy[stage].TimeoutMs)*time.Millisecond)
				err := r.Probe(pctx, stage, e, lang)
				cancel()
				b.mu.Lock()
				if err != nil {
					next := min(b.cooldown*2, 5*time.Minute)
					b.trip(r.now(), next)
					b.mu.Unlock()
					r.changed(k, "probe_failed")
					continue
				}
				b.successes++
				if b.successes >= 2 {
					b.st, b.failures = closed, 0
					b.mu.Unlock()
					r.changed(k, "closed")
					continue
				}
				b.openUntil = r.now() // probe again on the next tick
				b.mu.Unlock()
			}
		}
	}
}

// ErrNoRoute means no approved provider is available for the stage.
var ErrNoRoute = errors.New("no eligible provider")

// Attempt describes one try, for cost accounting and logs.
type Attempt struct {
	Entry    Entry
	N        int  // 0 for the first try
	Fallback bool // a provider other than the first choice
}

// Run tries fn across eligible providers in priority order. Retries, including
// after a provider switch, share one budget: 1 + MaxRetries attempts in total.
// A partial failure (output already reached the caller) is never retried.
func Run[T any](ctx context.Context, r *Router, c *Config, language, stage string, fn func(ctx context.Context, a Attempt) (T, error)) (T, Attempt, error) {
	var zero T
	p := c.Policy[stage]
	exclude := map[string]bool{}
	first := ""
	var last error = ErrNoRoute
	for n := 0; n <= p.MaxRetries; n++ {
		cands := r.Candidates(c, language, stage, exclude)
		if len(cands) == 0 {
			// Every circuit is open: a live caller still gets a try rather than silence.
			for _, e := range c.Routes[language][stage] {
				if e.Enabled && !exclude[e.Provider] {
					cands = append(cands, e)
				}
			}
		}
		var e Entry
		var release func()
		for _, cand := range cands {
			if rel, ok := r.Acquire(stage, cand); ok {
				e, release = cand, rel
				break
			}
		}
		if release == nil {
			return zero, Attempt{}, fmt.Errorf("%s: %w (last error: %v)", stage, ErrNoRoute, last)
		}
		if first == "" {
			first = e.Provider
		}
		a := Attempt{Entry: e, N: n, Fallback: e.Provider != first}
		v, err := fn(ctx, a)
		release()
		r.Report(stage, e, p, err)
		if err == nil {
			return v, a, nil
		}
		last = err
		kind := providers.KindOf(err)
		if kind == providers.Canceled || ctx.Err() != nil || providers.IsPartial(err) || kind == providers.BadRequest {
			return zero, a, err
		}
		// A provider that just failed is skipped for the rest of this request.
		exclude[e.Provider] = true
		switching := len(r.Candidates(c, language, stage, exclude)) > 0
		if !switching {
			delete(exclude, e.Provider) // only one option: retry it after backoff
		}
		// Switching to another provider happens at once; only a same-provider retry backs off.
		if n < p.MaxRetries && !switching {
			if err := sleep(ctx, Backoff(n)); err != nil {
				return zero, a, err
			}
		}
	}
	return zero, Attempt{}, last
}

// Backoff is exponential with full jitter, capped at 800 ms: calls are live.
func Backoff(n int) time.Duration {
	ceiling := min(100*time.Millisecond<<n, 800*time.Millisecond)
	return time.Duration(rand.Int64N(int64(ceiling)) + 1)
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-t.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
