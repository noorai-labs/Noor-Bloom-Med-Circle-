package llm

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

// Mock is a deterministic, rule-based stand-in for tests. It is not a language model.
type Mock struct {
	mu           sync.Mutex
	FirstToken   time.Duration
	TokenGap     time.Duration
	FailNext     int
	FailPartial  bool // fail after emitting one sentence
	Calls        int
	LastRequests []Request
}

func (m *Mock) Name() string { return "mock" }

func (m *Mock) Probe(ctx context.Context, model string) error { return nil }

func (m *Mock) reply(req Request) (text string, call *ToolCall) {
	// Directed lines: the app tells the model what happened; answer with a plain line.
	if _, what, ok := strings.Cut(req.System, "What is happening now (from the app, not the caller): "); ok {
		switch {
		case strings.Contains(what, "reports the appointment as Confirmed"):
			return "Your appointment is confirmed.", nil
		case strings.Contains(what, "waiting for the provider"):
			return "Your request has been sent.", nil
		case strings.Contains(what, "medical advice"):
			return "I can't advise on that, but I can book you a doctor.", nil
		}
		return "Okay.", nil
	}
	last := req.Messages[len(req.Messages)-1]
	if last.ToolResult != nil {
		switch last.ToolResult.Name {
		case "find_slots":
			n := 0
			switch opts := last.ToolResult.Content["options"].(type) {
			case []any:
				n = len(opts)
			case []map[string]any:
				n = len(opts)
			}
			if n > 0 {
				return "", &ToolCall{ID: "m2", Name: "propose_offer", Args: map[string]any{"option": float64(1), "service": "Online Consultation"}}
			}
			return "I could not find an open time this week. Would another week suit you?", nil
		case "propose_offer":
			return "Please check the details on screen, then say yes or no.", nil
		}
		return "Done.", nil
	}
	t := strings.ToLower(last.Text)
	switch {
	case strings.Contains(t, "book") || strings.Contains(t, "appointment") || strings.Contains(t, "बुक"):
		return "", &ToolCall{ID: "m1", Name: "find_slots", Args: map[string]any{}}
	case strings.Contains(t, "medicine") || strings.Contains(t, "दवा"):
		return "", &ToolCall{ID: "m3", Name: "navigate", Args: map[string]any{"destination": "medicines"}}
	case strings.Contains(t, "end the call"):
		return "Goodbye, take care.", &ToolCall{ID: "m5", Name: "end_call", Args: map[string]any{}}
	case strings.Contains(t, "in hindi"):
		return "", &ToolCall{ID: "m4", Name: "switch_language", Args: map[string]any{"language": "hi-IN"}}
	case strings.Contains(t, "story"):
		return "Here is a longer answer so that you can interrupt me. It keeps going for a while. And then a little more. And one final sentence.", nil
	}
	return "I can help you book a visit or open your medicines. What would you like to do?", nil
}

func (m *Mock) Stream(ctx context.Context, req Request, emit func(Event) error) (Usage, error) {
	m.mu.Lock()
	m.Calls++
	m.LastRequests = append(m.LastRequests, req)
	fail := m.FailNext > 0
	if fail {
		m.FailNext--
	}
	partial := m.FailPartial
	m.mu.Unlock()
	usage := Usage{InputTokens: EstimateTokens(req)}
	if fail && !partial {
		return usage, &providers.Error{Provider: "mock", Kind: providers.Server, Err: errors.New("injected failure")}
	}
	select {
	case <-time.After(m.FirstToken):
	case <-ctx.Done():
		return usage, providers.Wrap("mock", ctx, ctx.Err())
	}
	text, call := m.reply(req)
	if call != nil {
		usage.OutputTokens = 20
		if text != "" { // like Gemini: words first, then the call, in one response
			if err := emit(Event{Text: text}); err != nil {
				return usage, err
			}
		}
		return usage, emit(Event{ToolCall: call})
	}
	words := strings.SplitAfter(text, " ")
	for i, w := range words {
		if i > 0 {
			select {
			case <-time.After(m.TokenGap):
			case <-ctx.Done():
				return usage, providers.Wrap("mock", ctx, ctx.Err())
			}
		}
		if err := emit(Event{Text: w}); err != nil {
			return usage, err
		}
		usage.OutputTokens++
		if fail && partial && strings.HasSuffix(strings.TrimSpace(w), ".") {
			return usage, &providers.Error{Provider: "mock", Kind: providers.Server, Partial: true, Err: errors.New("injected mid-stream failure")}
		}
	}
	return usage, nil
}

// Requests returns a copy of every request seen, for tests.
func (m *Mock) Requests() []Request {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]Request(nil), m.LastRequests...)
}
