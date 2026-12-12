// Package providers holds what every ASR, LLM and TTS adapter shares: a
// classified error so the router can retry, fail over or open a circuit.
package providers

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
	Auth       // bad or revoked credentials: disable and alert
	Server     // 5xx or broken stream
	BadRequest // our fault: do not retry the same input
	Canceled   // barge-in or call end: not a provider failure
)

func (k Kind) String() string {
	return [...]string{"unknown", "timeout", "rate_limited", "auth", "server", "bad_request", "canceled"}[k]
}

type Error struct {
	Provider   string
	Kind       Kind
	RetryAfter time.Duration
	Partial    bool // output already reached the caller: never replay
	Err        error
}

func (e *Error) Error() string { return fmt.Sprintf("%s %s: %v", e.Provider, e.Kind, e.Err) }
func (e *Error) Unwrap() error { return e.Err }

// FromStatus classifies an HTTP or WebSocket handshake status.
func FromStatus(provider string, status int, header http.Header, err error) *Error {
	e := &Error{Provider: provider, Err: err}
	switch {
	case status == http.StatusTooManyRequests:
		e.Kind = RateLimited
		if s, convErr := strconv.Atoi(header.Get("Retry-After")); convErr == nil {
			e.RetryAfter = time.Duration(s) * time.Second
		}
	case status == http.StatusUnauthorized || status == http.StatusForbidden || status == http.StatusPaymentRequired:
		e.Kind = Auth
	case status >= 500:
		e.Kind = Server
	case status >= 400:
		e.Kind = BadRequest
	default:
		e.Kind = Unknown
	}
	return e
}

// Wrap classifies transport errors, keeping context cancellation distinct from timeouts.
func Wrap(provider string, ctx context.Context, err error) error {
	if err == nil {
		return nil
	}
	var pe *Error
	if errors.As(err, &pe) {
		return err
	}
	if ctx.Err() == context.Canceled {
		return &Error{Provider: provider, Kind: Canceled, Err: err}
	}
	if errors.Is(err, context.DeadlineExceeded) || ctx.Err() == context.DeadlineExceeded {
		return &Error{Provider: provider, Kind: Timeout, Err: err}
	}
	return &Error{Provider: provider, Kind: Server, Err: err}
}

// KindOf returns the error kind, or Unknown.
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

// IsPartial reports whether output already reached the caller.
func IsPartial(err error) bool {
	var pe *Error
	return errors.As(err, &pe) && pe.Partial
}
