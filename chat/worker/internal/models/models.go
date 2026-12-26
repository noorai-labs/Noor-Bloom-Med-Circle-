package models

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"
)

type Kind int

const (
	Unknown Kind = iota
	Timeout
	RateLimited
	Auth
	Server
	BadRequest
	Canceled
)

func (k Kind) String() string {
	return [...]string{"unknown", "timeout", "rate_limited", "auth", "server", "bad_request", "canceled"}[k]
}

type Error struct {
	Provider   string
	Kind       Kind
	RetryAfter time.Duration
	Err        error
}

func (e *Error) Error() string { return fmt.Sprintf("%s %s: %v", e.Provider, e.Kind, e.Err) }
func (e *Error) Unwrap() error { return e.Err }

func fromStatus(provider string, status int, header http.Header) *Error {
	e := &Error{Provider: provider, Err: fmt.Errorf("status %d", status)}
	switch {
	case status == http.StatusTooManyRequests:
		e.Kind = RateLimited
		if s, err := strconv.Atoi(header.Get("Retry-After")); err == nil {
			e.RetryAfter = time.Duration(s) * time.Second
		}
	case status == http.StatusUnauthorized || status == http.StatusForbidden || status == http.StatusPaymentRequired:
		e.Kind = Auth
	case status >= 500:
		e.Kind = Server
	case status >= 400:
		e.Kind = BadRequest
	}
	return e
}

func wrap(provider string, ctx context.Context, err error) error {
	kind := Server
	switch {
	case errors.Is(ctx.Err(), context.Canceled):
		kind = Canceled
	case errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded):
		kind = Timeout
	}
	return &Error{Provider: provider, Kind: kind, Err: err}
}

func KindOf(err error) Kind {
	var pe *Error
	if errors.As(err, &pe) {
		return pe.Kind
	}
	if errors.Is(err, context.Canceled) {
		return Canceled
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return Timeout
	}
	return Unknown
}

type Role string

const (
	User      Role = "user"
	Assistant Role = "assistant"
	Tool      Role = "tool"
)

type ToolCall struct {
	ID        string
	Name      string
	Args      map[string]any
	Signature string
}

type ToolResult struct {
	CallID  string
	Name    string
	Content map[string]any
}

type Message struct {
	Role       Role
	Text       string
	ToolCall   *ToolCall
	ToolResult *ToolResult
}

type ToolSpec struct {
	Name        string
	Description string
	Parameters  map[string]any
}

type Request struct {
	Model           string
	System          string
	Messages        []Message
	Tools           []ToolSpec
	MustCall        bool
	MaxOutputTokens int
}

type Usage struct {
	InputTokens  int64
	OutputTokens int64
}

type Event struct {
	Text     string
	ToolCall *ToolCall
}

type Provider interface {
	Stream(ctx context.Context, req Request, emit func(Event) error) (Usage, error)
}

const thinkingHeadroom = 2048
