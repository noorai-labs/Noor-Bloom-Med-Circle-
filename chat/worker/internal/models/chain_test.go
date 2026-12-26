package models

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

type fake func(ctx context.Context, emit func(Event) error) error

func (f fake) Stream(ctx context.Context, _ Request, emit func(Event) error) (Usage, error) {
	return Usage{InputTokens: 3, OutputTokens: 2}, f(ctx, emit)
}

func say(s string) fake {
	return func(_ context.Context, emit func(Event) error) error { return emit(Event{Text: s}) }
}

func fail(kind Kind) fake {
	return func(context.Context, func(Event) error) error { return &Error{Kind: kind, Err: errors.New("x")} }
}

func chain(fakes ...fake) *Chain {
	c := &Chain{FirstToken: 50 * time.Millisecond, Total: 150 * time.Millisecond}
	for i, f := range fakes {
		c.Entries = append(c.Entries, &Entry{Provider: string(rune('a' + i)), Model: "m", Client: f})
	}
	return c
}

func stream(c *Chain) (string, []Attempt, error) {
	var out strings.Builder
	attempts, err := c.Stream(context.Background(), Request{}, func() bool { return out.Len() > 0 }, func() func(Event) error {
		return func(ev Event) error { out.WriteString(ev.Text); return nil }
	})
	return out.String(), attempts, err
}

func TestFirstTokenTimeoutFallsBack(t *testing.T) {
	hang := func(ctx context.Context, _ func(Event) error) error { <-ctx.Done(); return wrap("a", ctx, ctx.Err()) }
	text, attempts, err := stream(chain(hang, say("hi")))
	if err != nil || text != "hi" || len(attempts) != 2 || attempts[0].Error != "timeout" || attempts[0].Outcome != "failed" || attempts[0].InputTokens != 3 || attempts[1].Outcome != "ok" {
		t.Fatalf("%q %+v %v", text, attempts, err)
	}
}

func TestToolProgressStopsFirstTokenTimer(t *testing.T) {
	slow := func(ctx context.Context, emit func(Event) error) error {
		_ = emit(Event{})
		select {
		case <-time.After(90 * time.Millisecond):
			return emit(Event{Text: "late"})
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if text, _, err := stream(chain(slow)); err != nil || text != "late" {
		t.Fatalf("%q %v", text, err)
	}
}

func TestTotalTimeoutAfterTextDoesNotFallBack(t *testing.T) {
	stuck := func(ctx context.Context, emit func(Event) error) error {
		_ = emit(Event{Text: "part"})
		<-ctx.Done()
		return wrap("a", ctx, ctx.Err())
	}
	text, attempts, err := stream(chain(stuck, say("other")))
	if KindOf(err) != Timeout || text != "part" || len(attempts) != 1 {
		t.Fatalf("%q %+v %v", text, attempts, err)
	}
}

func TestEmptyReplyFallsBack(t *testing.T) {
	empty := func(context.Context, func(Event) error) error { return nil }
	if text, _, err := stream(chain(empty, say("ok"))); err != nil || text != "ok" {
		t.Fatalf("%q %v", text, err)
	}
}

func TestCoolDown(t *testing.T) {
	c := chain(fail(Server), say("ok"))
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() { _, _, _ = stream(c) })
	}
	wg.Wait()
	if _, attempts, _ := stream(c); len(attempts) != 1 || attempts[0].Provider != "b" {
		t.Fatalf("failing provider still tried first: %+v", attempts)
	}
	c.Entries[0].coolUntil = time.Now().Add(-time.Second)
	c.Entries[0].Client = say("back")
	if text, _, _ := stream(c); text != "back" || c.Entries[0].failures != 0 {
		t.Fatal("provider did not recover")
	}
	c = chain(fail(BadRequest), say("ok"))
	for range 5 {
		_, _, _ = stream(c)
	}
	if c.Entries[0].cooling(time.Now()) {
		t.Fatal("a rejected message must not cool the provider down")
	}
	e := &Entry{}
	e.record(fromStatus("a", 429, http.Header{"Retry-After": {"5"}}), time.Now())
	if !e.cooling(time.Now().Add(4*time.Second)) || e.cooling(time.Now().Add(6*time.Second)) {
		t.Fatal("Retry-After not used")
	}
	c = chain(fail(Auth))
	_, _, _ = stream(c)
	if _, attempts, _ := stream(c); len(attempts) != 1 {
		t.Fatal("the last provider must still be tried while cooling")
	}
}

func TestRateLimitWaitsAndRetriesOnce(t *testing.T) {
	calls := 0
	c := chain(func(ctx context.Context, emit func(Event) error) error {
		if calls++; calls == 1 {
			return fail(RateLimited)(ctx, emit)
		}
		return say("hello")(ctx, emit)
	})
	if got, attempts, err := stream(c); err != nil || got != "hello" || len(attempts) != 2 {
		t.Fatalf("%q %v %v", got, attempts, err)
	}
}
