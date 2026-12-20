package llm

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

// Sarvam streams Sarvam AI's OpenAI-compatible /v2/chat/completions with tool calling.
// Models: sarvam-105b (tools, Indian languages), sarvam-105b-conversations (voice tuned).
type Sarvam struct {
	Key string
	// ReasoningEffort: low, medium or high. Empty sends "none": measured live, null and
	// omitted still reason on sarvam-105b (139-227 hidden tokens, ~700 ms), and "low"
	// can spend the whole token cap on reasoning and say nothing. "none": 0 tokens, ~300 ms.
	ReasoningEffort string
	Endpoint        string // override for tests
	HTTP            *http.Client
}

func (s *Sarvam) Name() string { return "sarvam" }

type sToolCall struct {
	Index    *int   `json:"index,omitempty"`
	ID       string `json:"id,omitempty"`
	Type     string `json:"type,omitempty"`
	Function struct {
		Name      string `json:"name,omitempty"`
		Arguments string `json:"arguments,omitempty"`
	} `json:"function"`
}

type sMessage struct {
	Role       string      `json:"role"`
	Content    *string     `json:"content"`
	ToolCalls  []sToolCall `json:"tool_calls,omitempty"`
	ToolCallID string      `json:"tool_call_id,omitempty"`
}

func toSarvam(system string, msgs []Message) []sMessage {
	str := func(s string) *string { return &s }
	out := []sMessage{{Role: "system", Content: str(system)}}
	for i, m := range msgs {
		switch {
		case m.ToolCall != nil:
			args, _ := json.Marshal(m.ToolCall.Args)
			tc := sToolCall{ID: callID(m.ToolCall.ID, i), Type: "function"}
			tc.Function.Name, tc.Function.Arguments = m.ToolCall.Name, string(args)
			out = append(out, sMessage{Role: "assistant", ToolCalls: []sToolCall{tc}})
		case m.ToolResult != nil:
			content, _ := json.Marshal(m.ToolResult.Content)
			// History pairs each call with its result, so the result follows message i-1.
			out = append(out, sMessage{Role: "tool", ToolCallID: callID(m.ToolResult.CallID, i-1), Content: str(string(content))})
		case m.Role == Assistant:
			if m.Text != "" {
				out = append(out, sMessage{Role: "assistant", Content: str(m.Text)})
			}
		default:
			out = append(out, sMessage{Role: "user", Content: str(m.Text)})
		}
	}
	return out
}

// callID keeps a provider's ID, or makes one when history came without it.
func callID(id string, i int) string {
	if id != "" {
		return id
	}
	return fmt.Sprintf("call_%d", i)
}

func (s *Sarvam) body(req Request) ([]byte, error) {
	body := map[string]any{
		"model":          req.Model,
		"messages":       toSarvam(req.System, req.Messages),
		"stream":         true,
		"stream_options": map[string]any{"include_usage": true},
		"temperature":    0.6, // Sarvam's recommendation with reasoning off
		// max_tokens includes reasoning tokens; leave room when reasoning is on.
		"max_tokens":       req.MaxOutputTokens,
		"reasoning_effort": "none",
	}
	if s.ReasoningEffort != "" {
		body["reasoning_effort"] = s.ReasoningEffort
		body["max_tokens"] = req.MaxOutputTokens + thinkingHeadroom
	}
	if len(req.Tools) > 0 {
		tools := make([]map[string]any, 0, len(req.Tools))
		for _, t := range req.Tools {
			tools = append(tools, map[string]any{"type": "function", "function": map[string]any{
				"name": t.Name, "description": t.Description, "parameters": t.Parameters,
			}})
		}
		body["tools"] = tools
		body["tool_choice"] = "auto"
	}
	return json.Marshal(body)
}

func (s *Sarvam) Stream(ctx context.Context, req Request, emit func(Event) error) (Usage, error) {
	var usage Usage
	payload, err := s.body(req)
	if err != nil {
		return usage, &providers.Error{Provider: "sarvam", Kind: providers.BadRequest, Err: err}
	}
	url := s.Endpoint
	if url == "" {
		url = "https://api.sarvam.ai/v2/chat/completions"
	}
	hreq, err := http.NewRequestWithContext(ctx, "POST", url, bytes.NewReader(payload))
	if err != nil {
		return usage, err
	}
	hreq.Header.Set("Content-Type", "application/json")
	hreq.Header.Set("api-subscription-key", s.Key)
	client := s.HTTP
	if client == nil {
		client = http.DefaultClient
	}
	res, err := client.Do(hreq)
	if err != nil {
		return usage, providers.Wrap("sarvam", ctx, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(res.Body, 4<<10))
		status := res.StatusCode
		if status == http.StatusForbidden {
			status = http.StatusUnauthorized // Sarvam reports a bad key as 403
		}
		return usage, providers.FromStatus("sarvam", status, res.Header, fmt.Errorf("%s: %s", res.Status, bytes.TrimSpace(msg)))
	}

	emitted := false
	calls := map[int]*sToolCall{} // streamed tool calls, assembled by index
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		line := sc.Text()
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(line[5:])
		if data == "[DONE]" {
			break
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content   string      `json:"content"`
					ToolCalls []sToolCall `json:"tool_calls"`
				} `json:"delta"`
				FinishReason string `json:"finish_reason"`
			} `json:"choices"`
			Usage *struct {
				PromptTokens     int64 `json:"prompt_tokens"`
				CompletionTokens int64 `json:"completion_tokens"` // includes reasoning tokens
			} `json:"usage"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			return usage, &providers.Error{Provider: "sarvam", Kind: providers.Server, Partial: emitted, Err: err}
		}
		if chunk.Usage != nil {
			usage = Usage{InputTokens: chunk.Usage.PromptTokens, OutputTokens: chunk.Usage.CompletionTokens}
		}
		for _, c := range chunk.Choices {
			if c.FinishReason == "content_filter" {
				return usage, &providers.Error{Provider: "sarvam", Kind: providers.BadRequest, Partial: emitted, Err: errors.New("blocked by provider safety")}
			}
			// delta.reasoning_content is ignored: reasoning is never spoken.
			if c.Delta.Content != "" {
				if err := emit(Event{Text: c.Delta.Content}); err != nil {
					return usage, err
				}
				emitted = true
			}
			for n, tc := range c.Delta.ToolCalls {
				i := n
				if tc.Index != nil {
					i = *tc.Index
				}
				acc := calls[i]
				if acc == nil {
					acc = &sToolCall{}
					calls[i] = acc
				}
				if tc.ID != "" {
					acc.ID = tc.ID
				}
				acc.Function.Name += tc.Function.Name
				acc.Function.Arguments += tc.Function.Arguments
			}
		}
	}
	if err := sc.Err(); err != nil {
		e := providers.Wrap("sarvam", ctx, err).(*providers.Error)
		e.Partial = emitted
		return usage, e
	}
	// Tool calls are complete only at the end of the stream: emit them in order.
	idx := make([]int, 0, len(calls))
	for i := range calls {
		idx = append(idx, i)
	}
	sort.Ints(idx)
	for _, i := range idx {
		tc := calls[i]
		args := map[string]any{}
		if a := strings.TrimSpace(tc.Function.Arguments); a != "" {
			if err := json.Unmarshal([]byte(a), &args); err != nil {
				return usage, &providers.Error{Provider: "sarvam", Kind: providers.Server, Partial: emitted, Err: fmt.Errorf("tool %s arguments: %w", tc.Function.Name, err)}
			}
		}
		if err := emit(Event{ToolCall: &ToolCall{ID: tc.ID, Name: tc.Function.Name, Args: args}}); err != nil {
			return usage, err
		}
		emitted = true
	}
	return usage, nil
}

func (s *Sarvam) Probe(ctx context.Context, model string) error {
	_, err := s.Stream(ctx, Request{Model: model, System: "Reply with OK.", Messages: []Message{{Role: User, Text: "ping"}}, MaxOutputTokens: 4},
		func(Event) error { return nil })
	return err
}
