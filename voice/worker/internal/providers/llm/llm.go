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
	Signature string `json:"signature,omitempty"`
}

type ToolResult struct {
	CallID  string         `json:"callId"`
	Name    string         `json:"name"`
	Content map[string]any `json:"content"`
}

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

type Event struct {
	Text     string
	ToolCall *ToolCall
}

type Provider interface {
	Name() string
	Stream(ctx context.Context, req Request, emit func(Event) error) (Usage, error)
	Probe(ctx context.Context, model string) error
}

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
	return int64(n/2) + 1
}
