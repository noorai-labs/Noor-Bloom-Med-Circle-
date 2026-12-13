// Package llm defines provider-neutral chat messages and streaming adapters.
// History is kept in this neutral form so any provider can continue a call.
package llm

import "context"

type Role string

const (
	User      Role = "user"
	Assistant Role = "assistant"
	Tool      Role = "tool"
)

type ToolCall struct {
	ID   string         `json:"id"`
	Name string         `json:"name"`
	Args map[string]any `json:"args"`
	// Signature is Gemini 3's opaque thoughtSignature; it must be sent back unchanged.
	Signature string `json:"signature,omitempty"`
}

type ToolResult struct {
	CallID  string         `json:"callId"`
	Name    string         `json:"name"`
	Content map[string]any `json:"content"`
}

// Message is one history entry. Assistant text holds only what the caller heard.
type Message struct {
	Role       Role        `json:"role"`
	Text       string      `json:"text,omitempty"`
	ToolCall   *ToolCall   `json:"toolCall,omitempty"`
	ToolResult *ToolResult `json:"toolResult,omitempty"`
}

type ToolSpec struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
}

type Request struct {
	Model           string
	System          string
	Messages        []Message
	Tools           []ToolSpec
	MaxOutputTokens int
}

type Usage struct {
	InputTokens  int64
	OutputTokens int64
}

// Event is a streamed text delta or a complete tool call.
type Event struct {
	Text     string
	ToolCall *ToolCall
}

type Provider interface {
	Name() string
	// Stream calls emit for every delta. It returns measured usage even on error
	// when the provider reported it. emit returning an error stops the stream.
	Stream(ctx context.Context, req Request, emit func(Event) error) (Usage, error)
	Probe(ctx context.Context, model string) error
}

// EstimateTokens is a conservative upper bound used for cost reservations.
func EstimateTokens(req Request) int64 {
	n := len(req.System)
	for _, m := range req.Messages {
		n += len(m.Text) + 16
		if m.ToolCall != nil || m.ToolResult != nil {
			n += 200
		}
	}
	for _, t := range req.Tools {
		n += len(t.Description) + 200
	}
	// Devanagari and Latin both average well above 2 bytes per token.
	return int64(n/2) + 1
}
