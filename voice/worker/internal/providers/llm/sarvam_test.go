package llm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

func sarvamServer(t *testing.T, status int, sse string, body *map[string]any, header *http.Header) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if body != nil {
			_ = json.NewDecoder(r.Body).Decode(body)
		}
		if header != nil {
			*header = r.Header.Clone()
		}
		w.WriteHeader(status)
		w.Write([]byte(sse))
	}))
}

func TestSarvamErrorOmitsProviderBody(t *testing.T) {
	srv := sarvamServer(t, 400, `{"error":"bad input: SYNTHETIC-MARKER"}`, nil, nil)
	defer srv.Close()
	_, _, _, err := collect(t, &Sarvam{Key: "k", Endpoint: srv.URL}, Request{Model: "m", Messages: []Message{{Role: User, Text: "SYNTHETIC-MARKER"}}})
	if err == nil || strings.Contains(err.Error(), "SYNTHETIC-MARKER") || providers.KindOf(err) != providers.BadRequest {
		t.Fatalf("got %v", err)
	}
}

func collect(t *testing.T, s *Sarvam, req Request) (string, []*ToolCall, Usage, error) {
	t.Helper()
	var text strings.Builder
	var calls []*ToolCall
	u, err := s.Stream(context.Background(), req, func(e Event) error {
		if e.ToolCall != nil {
			calls = append(calls, e.ToolCall)
		}
		text.WriteString(e.Text)
		return nil
	})
	return text.String(), calls, u, err
}

func TestSarvamStreamsText(t *testing.T) {
	sse := `data: {"choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"thinking"}}]}

data: {"choices":[{"index":0,"delta":{"content":"नमस्ते, "}}]}

data: {"choices":[{"index":0,"delta":{"content":"मैं ब्लूम हूँ।"}}]}

data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":14,"total_tokens":134}}

data: [DONE]
`
	var body map[string]any
	var hdr http.Header
	srv := sarvamServer(t, 200, sse, &body, &hdr)
	defer srv.Close()
	text, calls, u, err := collect(t, &Sarvam{Key: "k", Endpoint: srv.URL}, Request{Model: "sarvam-105b", System: "sys", MaxOutputTokens: 300, Messages: []Message{{Role: User, Text: "hi"}}})
	if err != nil || text != "नमस्ते, मैं ब्लूम हूँ।" || len(calls) != 0 || u.InputTokens != 120 || u.OutputTokens != 14 {
		t.Fatalf("err=%v text=%q calls=%v usage=%+v", err, text, calls, u)
	}
	if hdr.Get("api-subscription-key") != "k" {
		t.Fatal("key must go in the api-subscription-key header")
	}
	if body["reasoning_effort"] != "none" {
		t.Fatalf("reasoning_effort should be \"none\" (off) by default: %v", body["reasoning_effort"])
	}
	if body["stream"] != true || body["max_tokens"].(float64) != 300 || body["tools"] != nil {
		t.Fatalf("body: %v", body)
	}
	msgs := body["messages"].([]any)
	if msgs[0].(map[string]any)["role"] != "system" || msgs[1].(map[string]any)["content"] != "hi" {
		t.Fatalf("messages: %v", msgs)
	}
}

func TestSarvamStreamedToolCall(t *testing.T) {
	sse := `data: {"choices":[{"index":0,"delta":{"content":"Let me check."}}]}

data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"find_slots","arguments":""}}]}}]}

data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"date\":\"2026-"}}]}}]}

data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"12-14\"}"}}]}}]}

data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"call_2","type":"function","function":{"name":"end_call","arguments":"{}"}}]}}]}

data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}

data: [DONE]
`
	var body map[string]any
	srv := sarvamServer(t, 200, sse, &body, nil)
	defer srv.Close()
	tools := []ToolSpec{{Name: "find_slots", Description: "d", Parameters: map[string]any{"type": "object"}}}
	text, calls, _, err := collect(t, &Sarvam{Key: "k", Endpoint: srv.URL}, Request{Model: "sarvam-105b", Tools: tools, Messages: []Message{{Role: User, Text: "x"}}})
	if err != nil || text != "Let me check." || len(calls) != 2 {
		t.Fatalf("err=%v text=%q calls=%v", err, text, calls)
	}
	if calls[0].ID != "call_1" || calls[0].Name != "find_slots" || calls[0].Args["date"] != "2026-12-14" || calls[1].Name != "end_call" {
		t.Fatalf("calls: %+v %+v", calls[0], calls[1])
	}
	tl := body["tools"].([]any)[0].(map[string]any)
	if tl["type"] != "function" || tl["function"].(map[string]any)["name"] != "find_slots" || body["tool_choice"] != "auto" {
		t.Fatalf("tools: %v", body["tools"])
	}
}

func TestSarvamToolHistory(t *testing.T) {
	msgs := toSarvam("sys", []Message{
		{Role: User, Text: "book"},
		{Role: Assistant, ToolCall: &ToolCall{ID: "g0", Name: "find_slots", Args: map[string]any{"date": "2026-12-14"}}},
		{Role: Tool, ToolResult: &ToolResult{CallID: "g0", Name: "find_slots", Content: map[string]any{"options": []any{}}}},
		{Role: Assistant, Text: "Nothing is free."},
	})
	if len(msgs) != 5 {
		t.Fatalf("got %d messages", len(msgs))
	}
	call, res := msgs[2], msgs[3]
	if call.Role != "assistant" || call.Content != nil || call.ToolCalls[0].ID != "g0" || call.ToolCalls[0].Function.Arguments != `{"date":"2026-12-14"}` {
		t.Fatalf("call message: %+v", call)
	}
	if res.Role != "tool" || res.ToolCallID != "g0" || *res.Content != `{"options":[]}` {
		t.Fatalf("tool message: %+v", res)
	}
	b, _ := json.Marshal(call)
	if !strings.Contains(string(b), `"content":null`) {
		t.Fatalf("assistant tool-call content must be null: %s", b)
	}
}

func TestSarvamErrors(t *testing.T) {
	for _, tc := range []struct {
		status int
		kind   providers.Kind
	}{{403, providers.KindOf(providers.FromStatus("x", 401, nil, nil))}, {429, providers.KindOf(providers.FromStatus("x", 429, nil, nil))}, {503, providers.KindOf(providers.FromStatus("x", 503, nil, nil))}} {
		srv := sarvamServer(t, tc.status, `{"error":{"message":"m","code":"c"}}`, nil, nil)
		_, _, _, err := collect(t, &Sarvam{Key: "k", Endpoint: srv.URL}, Request{Model: "sarvam-105b", Messages: []Message{{Role: User, Text: "x"}}})
		srv.Close()
		if providers.KindOf(err) != tc.kind {
			t.Fatalf("status %d: kind %v, want %v (%v)", tc.status, providers.KindOf(err), tc.kind, err)
		}
	}
}

func TestSarvamReasoningEffort(t *testing.T) {
	var body map[string]any
	srv := sarvamServer(t, 200, "data: [DONE]\n", &body, nil)
	defer srv.Close()
	if _, _, _, err := collect(t, &Sarvam{Key: "k", ReasoningEffort: "low", Endpoint: srv.URL}, Request{Model: "sarvam-105b", MaxOutputTokens: 100, Messages: []Message{{Role: User, Text: "x"}}}); err != nil {
		t.Fatal(err)
	}
	if body["reasoning_effort"] != "low" || body["max_tokens"].(float64) != 100+thinkingHeadroom {
		t.Fatalf("body: %v", body)
	}
}
