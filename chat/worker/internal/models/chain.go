package models

import (
	"context"
	"errors"
	"sync"
	"time"
)

type Entry struct {
	Provider string
	Model    string
	Client   Provider

	mu        sync.Mutex
	failures  int
	coolUntil time.Time
}

type Attempt struct {
	Provider     string `json:"provider"`
	Model        string `json:"model"`
	InputTokens  int64  `json:"inputTokens"`
	OutputTokens int64  `json:"outputTokens"`
	Outcome      string `json:"outcome"`

	Error      string        `json:"-"`
	FirstToken time.Duration `json:"-"`
	Total      time.Duration `json:"-"`
}

type Chain struct {
	Entries    []*Entry
	FirstToken time.Duration
	Total      time.Duration
}

const (
	failuresBeforeCoolDown = 3
	coolDown               = 30 * time.Second
	maxCoolDown            = 2 * time.Minute
	rateLimitPause         = 1500 * time.Millisecond
)

var errEmpty = errors.New("empty reply")

func (e *Entry) cooling(now time.Time) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return now.Before(e.coolUntil)
}

func (e *Entry) record(err error, now time.Time) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err == nil {
		e.failures, e.coolUntil = 0, time.Time{}
		return
	}
	kind := KindOf(err)
	if kind == Canceled || kind == BadRequest {
		return
	}
	e.failures++
	if e.failures < failuresBeforeCoolDown && kind != RateLimited && kind != Auth {
		return
	}
	wait := coolDown
	var pe *Error
	if errors.As(err, &pe) && pe.RetryAfter > 0 {
		wait = min(pe.RetryAfter, maxCoolDown)
	}
	if until := now.Add(wait); until.After(e.coolUntil) {
		e.coolUntil = until
	}
}

func (c *Chain) order() []*Entry {
	now := time.Now()
	var ready, cooling []*Entry
	for _, e := range c.Entries {
		if e.cooling(now) {
			cooling = append(cooling, e)
		} else {
			ready = append(ready, e)
		}
	}
	return append(ready, cooling...)
}

func (c *Chain) Stream(ctx context.Context, req Request, sent func() bool, begin func() func(Event) error) ([]Attempt, error) {
	var attempts []Attempt
	err := errors.New("no model configured")
	for pass := range 2 {
		for _, e := range c.order() {
			var a Attempt
			a, err = c.try(ctx, e, req, begin())
			attempts = append(attempts, a)
			if ctx.Err() == nil {
				e.record(err, time.Now())
			}
			if err == nil || sent() || ctx.Err() != nil {
				return attempts, err
			}
		}
		if pass > 0 || KindOf(err) != RateLimited {
			break
		}
		select {
		case <-time.After(rateLimitPause):
		case <-ctx.Done():
			return attempts, err
		}
	}
	return attempts, err
}

func (c *Chain) try(ctx context.Context, e *Entry, req Request, emit func(Event) error) (Attempt, error) {
	actx, cancel := context.WithTimeout(ctx, c.Total)
	defer cancel()
	started := time.Now()
	timer := time.AfterFunc(c.FirstToken, cancel)
	defer timer.Stop()
	a := Attempt{Provider: e.Provider, Model: e.Model, Outcome: "ok"}
	active, useful := false, false
	req.Model = e.Model
	usage, err := e.Client.Stream(actx, req, func(ev Event) error {
		if !active {
			active = true
			a.FirstToken = time.Since(started)
			timer.Stop()
		}
		if ev.Text == "" && ev.ToolCall == nil {
			return nil
		}
		useful = true
		return emit(ev)
	})
	if err != nil && !active && actx.Err() != nil && ctx.Err() == nil {
		err = &Error{Provider: e.Provider, Kind: Timeout, Err: errors.New("no first token in time")}
	}
	if err == nil && !useful {
		err = &Error{Provider: e.Provider, Kind: Server, Err: errEmpty}
	}
	a.InputTokens, a.OutputTokens, a.Total = usage.InputTokens, usage.OutputTokens, time.Since(started)
	if err != nil {
		a.Outcome, a.Error = "failed", KindOf(err).String()
	}
	return a, err
}
