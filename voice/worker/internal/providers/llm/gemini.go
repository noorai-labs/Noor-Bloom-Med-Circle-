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
	"strings"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

// Gemini streams generateContent over server-sent events with function calling.
type Gemini struct {
	Key string
	// ThinkingLevel for gemini-3* models: minimal, low, medium or high. Empty = model default.
	ThinkingLevel string
	Endpoint      string // override for tests
	HTTP          *http.Client
}

func (g *Gemini) Name() string { return "gemini_flash" }

// shortcut: fixed thinking allowance on top of the spoken-reply cap; tune from thoughtsTokenCount metrics.
const thinkingHeadroom = 2048

type gPart struct {
	Text             string         `json:"text,omitempty"`
	Thought          bool           `json:"thought,omitempty"`
	ThoughtSignature string         `json:"thoughtSignature,omitempty"`
	FunctionCall     *gFunctionCall `json:"functionCall,omitempty"`
	FunctionResponse *gFunctionResp `json:"functionResponse,omitempty"`
}
type gFunctionCall struct {
	Name string         `json:"name"`
	Args map[string]any `json:"args,omitempty"`
}
type gFunctionResp struct {
	Name     string         `json:"name"`
	Response map[string]any `json:"response"`
}
type gContent struct {
	Role  string  `json:"role,omitempty"`
	Parts []gPart `json:"parts"`
}

// skipSignature is Google's documented placeholder for a function call that Gemini 3
// did not produce (here: one from another provider earlier in the call). Without a
// signature Gemini 3 rejects the history with 400.
const skipSignature = "skip_thought_signature_validator"

func toGemini(msgs []Message) []gContent {
	var out []gContent
	add := func(role string, p gPart) {
		if n := len(out); n > 0 && out[n-1].Role == role {
			out[n-1].Parts = append(out[n-1].Parts, p)
			return
		}
		out = append(out, gContent{Role: role, Parts: []gPart{p}})
	}
	for _, m := range msgs {
		switch {
		case m.ToolCall != nil:
			sig := m.ToolCall.Signature
			if sig == "" {
				sig = skipSignature
			}
			add("model", gPart{FunctionCall: &gFunctionCall{Name: m.ToolCall.Name, Args: m.ToolCall.Args}, ThoughtSignature: sig})
		case m.ToolResult != nil:
			add("user", gPart{FunctionResponse: &gFunctionResp{Name: m.ToolResult.Name, Response: m.ToolResult.Content}})
		case m.Role == Assistant:
			if m.Text != "" {
				add("model", gPart{Text: m.Text})
			}
		default:
			add("user", gPart{Text: m.Text})
		}
	}
	return out
}

func (g *Gemini) body(req Request) ([]byte, error) {
	gen := map[string]any{"maxOutputTokens": req.MaxOutputTokens}
	switch {
	case strings.HasPrefix(req.Model, "gemini-3"):
		// Gemini 3: thinkingLevel replaces thinkingBudget; Google advises default temperature.
		// Thinking tokens count against maxOutputTokens, so leave room for them.
		gen["maxOutputTokens"] = req.MaxOutputTokens + thinkingHeadroom
		if g.ThinkingLevel != "" {
			gen["thinkingConfig"] = map[string]any{"thinkingLevel": g.ThinkingLevel}
		}
	case strings.Contains(req.Model, "flash"):
		gen["temperature"] = 0.3
		gen["thinkingConfig"] = map[string]any{"thinkingBudget": 0} // latency: no hidden reasoning tokens
	default:
		gen["temperature"] = 0.3
	}
	body := map[string]any{
		"systemInstruction": gContent{Parts: []gPart{{Text: req.System}}},
		"contents":          toGemini(req.Messages),
		"generationConfig":  gen,
	}
	if len(req.Tools) > 0 {
		decls := make([]map[string]any, 0, len(req.Tools))
		for _, t := range req.Tools {
			decls = append(decls, map[string]any{"name": t.Name, "description": t.Description, "parameters": t.Parameters})
		}
		body["tools"] = []map[string]any{{"functionDeclarations": decls}}
	}
	return json.Marshal(body)
}

func (g *Gemini) Stream(ctx context.Context, req Request, emit func(Event) error) (Usage, error) {
	var usage Usage
	payload, err := g.body(req)
	if err != nil {
		return usage, &providers.Error{Provider: "gemini_flash", Kind: providers.BadRequest, Err: err}
	}
	base := g.Endpoint
	if base == "" {
		base = "https://generativelanguage.googleapis.com/v1beta"
	}
	hreq, err := http.NewRequestWithContext(ctx, "POST", fmt.Sprintf("%s/models/%s:streamGenerateContent?alt=sse", base, req.Model), bytes.NewReader(payload))
	if err != nil {
		return usage, err
	}
	hreq.Header.Set("Content-Type", "application/json")
	hreq.Header.Set("x-goog-api-key", g.Key) // header, never the URL
	client := g.HTTP
	if client == nil {
		client = http.DefaultClient
	}
	res, err := client.Do(hreq)
	if err != nil {
		return usage, providers.Wrap("gemini_flash", ctx, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
		return usage, providers.FromStatus("gemini_flash", res.StatusCode, res.Header, errors.New(res.Status))
	}
	emitted := false
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		line := sc.Text()
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var chunk struct {
			Candidates []struct {
				Content      gContent `json:"content"`
				FinishReason string   `json:"finishReason"`
			} `json:"candidates"`
			UsageMetadata struct {
				PromptTokenCount     int64 `json:"promptTokenCount"`
				CandidatesTokenCount int64 `json:"candidatesTokenCount"`
				ThoughtsTokenCount   int64 `json:"thoughtsTokenCount"` // billed as output
			} `json:"usageMetadata"`
		}
		if err := json.Unmarshal([]byte(line[6:]), &chunk); err != nil {
			return usage, &providers.Error{Provider: "gemini_flash", Kind: providers.Server, Partial: emitted, Err: err}
		}
		if chunk.UsageMetadata.PromptTokenCount > 0 {
			u := chunk.UsageMetadata
			usage = Usage{InputTokens: u.PromptTokenCount, OutputTokens: u.CandidatesTokenCount + u.ThoughtsTokenCount}
		}
		for _, c := range chunk.Candidates {
			if c.FinishReason == "SAFETY" || c.FinishReason == "PROHIBITED_CONTENT" {
				return usage, &providers.Error{Provider: "gemini_flash", Kind: providers.BadRequest, Partial: emitted, Err: errors.New("blocked by provider safety")}
			}
			for i, p := range c.Content.Parts {
				if p.Thought {
					continue // reasoning summary, never spoken
				}
				ev := Event{Text: p.Text}
				if p.FunctionCall != nil {
					ev = Event{ToolCall: &ToolCall{ID: fmt.Sprintf("g%d", i), Name: p.FunctionCall.Name, Args: p.FunctionCall.Args, Signature: p.ThoughtSignature}}
				}
				if ev.Text == "" && ev.ToolCall == nil {
					continue
				}
				if err := emit(ev); err != nil {
					return usage, err
				}
				emitted = true
			}
		}
	}
	if err := sc.Err(); err != nil {
		e := providers.Wrap("gemini_flash", ctx, err).(*providers.Error)
		e.Partial = emitted
		return usage, e
	}
	return usage, nil
}

func (g *Gemini) Probe(ctx context.Context, model string) error {
	_, err := g.Stream(ctx, Request{Model: model, System: "Reply with OK.", Messages: []Message{{Role: User, Text: "ping"}}, MaxOutputTokens: 4},
		func(Event) error { return nil })
	return err
}
