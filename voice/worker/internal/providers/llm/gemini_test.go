package llm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Gemini 3: thinkingLevel, no temperature, thought parts skipped, thoughtSignature round-trips,
// thinking tokens billed as output.
func TestGemini3Thinking(t *testing.T) {
	var bodies []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		bodies = append(bodies, b)
		w.Write([]byte(`data: {"candidates":[{"content":{"role":"model","parts":[{"text":"plan","thought":true},{"functionCall":{"name":"find_doctor","args":{"q":"x"}},"thoughtSignature":"SIG"}]}}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":5,"thoughtsTokenCount":7}}` + "\n\n"))
	}))
	defer srv.Close()
	g := &Gemini{Key: "k", ThinkingLevel: "medium", Endpoint: srv.URL}
	var calls []*ToolCall
	var texts []string
	u, err := g.Stream(context.Background(), Request{Model: "gemini-3.1-flash-lite", MaxOutputTokens: 100, Messages: []Message{{Role: User, Text: "hi"}}},
		func(e Event) error {
			if e.ToolCall != nil {
				calls = append(calls, e.ToolCall)
			} else {
				texts = append(texts, e.Text)
			}
			return nil
		})
	if err != nil || u.OutputTokens != 12 || len(texts) != 0 || len(calls) != 1 || calls[0].Signature != "SIG" {
		t.Fatalf("err=%v usage=%+v texts=%v calls=%v", err, u, texts, calls)
	}
	gen := bodies[0]["generationConfig"].(map[string]any)
	if gen["temperature"] != nil || gen["thinkingConfig"].(map[string]any)["thinkingLevel"] != "medium" || gen["maxOutputTokens"].(float64) != 100+thinkingHeadroom {
		t.Fatalf("generationConfig: %v", gen)
	}
	// Next turn sends the signature back on the functionCall part.
	_, _ = g.Stream(context.Background(), Request{Model: "gemini-3.1-flash-lite", Messages: []Message{
		{Role: User, Text: "hi"}, {Role: Assistant, ToolCall: calls[0]},
		{Role: Tool, ToolResult: &ToolResult{CallID: calls[0].ID, Name: "find_doctor", Content: map[string]any{"ok": true}}},
	}}, func(Event) error { return nil })
	raw, _ := json.Marshal(bodies[1]["contents"])
	if !strings.Contains(string(raw), `"thoughtSignature":"SIG"`) {
		t.Fatalf("signature not echoed: %s", raw)
	}
}

// A tool call from another provider has no thoughtSignature; Gemini 3 needs one.
func TestGeminiPlaceholderSignature(t *testing.T) {
	out := toGemini([]Message{{Role: Assistant, ToolCall: &ToolCall{ID: "call_1", Name: "find_slots"}}})
	if out[0].Parts[0].ThoughtSignature != skipSignature {
		t.Fatalf("got %q", out[0].Parts[0].ThoughtSignature)
	}
}
