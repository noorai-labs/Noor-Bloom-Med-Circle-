package models

import (
	"context"
	"strings"
	"time"
)

type Mock struct {
	FirstToken time.Duration
	TokenGap   time.Duration
}

func (m *Mock) Stream(ctx context.Context, req Request, emit func(Event) error) (Usage, error) {
	usage := Usage{InputTokens: int64(len(req.System)/4 + 1)}
	wait := func(d time.Duration) error {
		select {
		case <-time.After(d):
			return nil
		case <-ctx.Done():
			return wrap("mock", ctx, ctx.Err())
		}
	}
	if err := wait(m.FirstToken); err != nil {
		return usage, err
	}
	last := req.Messages[len(req.Messages)-1]
	text := "Hello, I am Bloom. I can find a visit time or open a screen for you. What would you like to do?"
	if last.ToolResult != nil && last.ToolResult.Name == "find_slots" && len(req.Tools) > 0 {
		if options, _ := last.ToolResult.Content["options"].([]any); len(options) > 0 {
			o, _ := options[0].(map[string]any)
			times, _ := o["times"].([]any)
			if len(times) == 0 {
				return usage, errEmpty
			}
			args := map[string]any{"providerId": o["providerId"], "date": o["date"], "time": times[0], "service": "Online Consultation"}
			return usage, emit(Event{ToolCall: &ToolCall{Name: "offer_visit", Args: args}})
		}
	}
	if last.ToolResult != nil && last.ToolResult.Name == "offer_visit" {
		text = "I found a time for you. Please check the card and tap Confirm to send the request."
	} else if last.ToolResult != nil {
		text = "I have checked the app for you. The Medicines screen has the full list. Is there anything else you need?"
	} else if strings.Contains(strings.ToLower(last.Text), "medicine") && len(req.Tools) > 0 {
		usage.OutputTokens = 10
		return usage, emit(Event{ToolCall: &ToolCall{Name: "get_medicines"}})
	} else if strings.Contains(strings.ToLower(last.Text), "visit") && len(req.Tools) > 0 {
		return usage, emit(Event{ToolCall: &ToolCall{Name: "find_slots"}})
	}
	for _, w := range strings.SplitAfter(text, " ") {
		if err := emit(Event{Text: w}); err != nil {
			return usage, err
		}
		usage.OutputTokens++
		if err := wait(m.TokenGap); err != nil {
			return usage, err
		}
	}
	return usage, nil
}
