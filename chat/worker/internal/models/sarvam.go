package models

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
)

type Sarvam struct {
	Key             string
	ReasoningEffort string
	Endpoint        string
	HTTP            *http.Client
}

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

func callID(id string, i int) string {
	if id != "" {
		return id
	}
	return fmt.Sprintf("call_%d", i)
}

func (s *Sarvam) body(req Request) ([]byte, error) {
	body := map[string]any{
		"model":            req.Model,
		"messages":         toSarvam(req.System, req.Messages),
		"stream":           true,
		"stream_options":   map[string]any{"include_usage": true},
		"temperature":      0.6,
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
		if req.MustCall {
			body["tool_choice"] = "required"
		}
	}
	return json.Marshal(body)
}

func (s *Sarvam) Stream(ctx context.Context, req Request, emit func(Event) error) (Usage, error) {
	var usage Usage
	payload, err := s.body(req)
	if err != nil {
		return usage, &Error{Provider: "sarvam", Kind: BadRequest, Err: err}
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
	res, err := s.HTTP.Do(hreq)
	if err != nil {
		return usage, wrap("sarvam", ctx, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
		return usage, fromStatus("sarvam", res.StatusCode, res.Header)
	}

	calls := map[int]*sToolCall{}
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
				CompletionTokens int64 `json:"completion_tokens"`
			} `json:"usage"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			return usage, &Error{Provider: "sarvam", Kind: Server, Err: err}
		}
		if chunk.Usage != nil {
			usage = Usage{InputTokens: chunk.Usage.PromptTokens, OutputTokens: chunk.Usage.CompletionTokens}
		}
		for _, c := range chunk.Choices {
			if c.FinishReason == "content_filter" {
				return usage, &Error{Provider: "sarvam", Kind: BadRequest, Err: errors.New("blocked by provider safety")}
			}
			if c.Delta.Content != "" {
				if err := emit(Event{Text: c.Delta.Content}); err != nil {
					return usage, err
				}
			}
			if len(c.Delta.ToolCalls) > 0 {
				if err := emit(Event{}); err != nil {
					return usage, err
				}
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
		return usage, wrap("sarvam", ctx, err)
	}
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
				return usage, &Error{Provider: "sarvam", Kind: Server, Err: errors.New("invalid tool arguments")}
			}
		}
		if err := emit(Event{ToolCall: &ToolCall{ID: tc.ID, Name: tc.Function.Name, Args: args}}); err != nil {
			return usage, err
		}
	}
	return usage, nil
}
