package agent

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/control"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/models"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/safety"
)

const (
	maxRounds       = 5
	maxCallsInRound = 4
	maxActions      = 10
	maxOutputTokens = 1500
	maxReplyRunes   = 7000
)

type Turn struct {
	Role    string `json:"role"`
	Channel string `json:"channel"`
	Text    string `json:"text"`
}

type Request struct {
	RequestID      string `json:"requestId"`
	ConversationID string `json:"conversationId"`
	Language       string `json:"language"`
	TimeZone       string `json:"timeZone"`
	Now            int64  `json:"now"`
	Pass           string `json:"pass"`
	Turns          []Turn `json:"turns"`
}

type Sink interface {
	Send(event string, data any)
}

type Agent struct {
	Chain   *models.Chain
	Control *control.Client
	Log     *slog.Logger

	ReplyDeadline time.Duration
	SaveDeadline  time.Duration
}

type reply struct {
	*Agent
	req     Request
	sink    Sink
	started time.Time

	language  string
	text      strings.Builder
	firstText time.Duration
	blocked   []safety.Phrase
	facts     safety.Facts
	slots     []slot
	actions   []json.RawMessage
	urgent    bool
	attempts  []models.Attempt
	tools     []string
}

type slot struct {
	ProviderID string `json:"providerId"`
	Date       string `json:"date"`
	Time       string `json:"time"`
}

func (a *Agent) Reply(ctx context.Context, req Request, sink Sink) {
	r := &reply{Agent: a, req: req, sink: sink, started: time.Now(), actions: []json.RawMessage{}, attempts: []models.Attempt{}}
	last := req.Turns[len(req.Turns)-1].Text
	r.language = safety.LanguageOf(last, req.Language)
	ctx, cancel := context.WithDeadline(ctx, r.started.Add(a.SaveDeadline))
	defer cancel()

	var err error
	if safety.IsEmergency(last) {
		r.emergency()
	} else {
		rctx, stop := context.WithDeadline(ctx, r.started.Add(a.ReplyDeadline))
		err = r.run(rctx)
		stop()
	}
	seq := int64(0)
	if err == nil {
		seq, err = a.Control.Save(ctx, req.Pass, control.Turn{Outcome: "ok", Text: r.text.String(), Actions: r.actions, Usage: r.attempts})
	} else if !errors.Is(err, control.ErrStop) {
		_, saveErr := a.Control.Save(ctx, req.Pass, control.Turn{Outcome: "failed", Actions: []json.RawMessage{}, Usage: r.attempts})
		if errors.Is(saveErr, control.ErrStop) {
			err = saveErr
		}
	}
	outcome := "done"
	switch {
	case err == nil:
		for _, action := range r.actions {
			if !r.urgent {
				sink.Send("action", action)
			}
		}
		sink.Send("done", map[string]any{"seq": seq, "replay": false})
	case errors.Is(err, control.ErrStop):
		outcome = "stopped"
	case r.text.Len() > 0:
		outcome = "interrupted"
	default:
		outcome = "unavailable"
	}
	if err != nil {
		sink.Send("error", map[string]any{"code": outcome, "retryable": outcome != "stopped"})
	}
	r.log(outcome)
}

func (r *reply) log(outcome string) {
	providers := make([]any, 0, len(r.attempts))
	for _, a := range r.attempts {
		providers = append(providers, map[string]any{"provider": a.Provider, "model": a.Model, "outcome": a.Outcome, "error": a.Error,
			"firstTokenMs": a.FirstToken.Milliseconds(), "ms": a.Total.Milliseconds(), "inputTokens": a.InputTokens, "outputTokens": a.OutputTokens})
	}
	r.Log.Info("reply finished", "requestId", r.req.RequestID, "conversationId", r.req.ConversationID, "outcome", outcome, "language", r.language,
		"emergency", r.urgent, "blocked", len(r.blocked), "firstTextMs", r.firstText.Milliseconds(), "ms", time.Since(r.started).Milliseconds(), "tools", r.tools, "attempts", providers)
}

func (r *reply) emergency() {
	r.urgent = true
	r.actions = []json.RawMessage{json.RawMessage(`{"type":"sos"}`)}
	r.write(safety.Say(r.language, safety.Emergency))
	r.sink.Send("action", r.actions[0])
}

func (r *reply) write(text string) {
	if r.text.Len() == 0 {
		text = strings.TrimLeftFunc(text, unicode.IsSpace)
		r.firstText = time.Since(r.started)
	} else if first, _ := utf8.DecodeRuneInString(text); !unicode.IsSpace(first) {
		text = " " + text
	}
	r.text.WriteString(text)
	r.sink.Send("text", map[string]string{"text": text})
}

var markdown = regexp.MustCompile("\\*\\*|__|`|(?m:^\\s{0,3}#{1,6} )")

func (r *reply) say(sentence string) {
	sentence = markdown.ReplaceAllString(sentence, "")
	if strings.TrimSpace(sentence) == "" || utf8.RuneCountInString(r.text.String())+utf8.RuneCountInString(sentence) > maxReplyRunes {
		return
	}
	if reason, ok := safety.Check(sentence, &r.facts); !ok {
		if !slices.Contains(r.blocked, reason) {
			r.blocked = append(r.blocked, reason)
		}
		return
	}
	r.write(sentence)
}

func history(turns []Turn) []models.Message {
	var out []models.Message
	for _, t := range turns {
		role := models.Role(t.Role)
		if n := len(out); n > 0 && out[n-1].Role == role {
			out[n-1].Text += "\n" + t.Text
		} else if n > 0 || role == models.User {
			out = append(out, models.Message{Role: role, Text: t.Text})
		}
	}
	return out
}

func (r *reply) run(ctx context.Context) error {
	zone, err := time.LoadLocation(r.req.TimeZone)
	if err != nil || r.req.TimeZone == "" {
		zone = time.FixedZone("IST", 5*3600+1800)
	}
	req := models.Request{
		System:          systemPrompt(r.req.Turns[len(r.req.Turns)-1].Text, r.req.Language, time.UnixMilli(r.req.Now).In(zone)),
		Messages:        history(r.req.Turns),
		Tools:           toolSpecs,
		MaxOutputTokens: maxOutputTokens,
	}
	for round := 1; ; round++ {
		if round == maxRounds {
			req.Tools = nil
		}
		var split safety.Splitter
		var calls []*models.ToolCall
		blocked := len(r.blocked)
		attempts, err := r.Chain.Stream(ctx, req, func() bool { return r.text.Len() > 0 }, func() func(models.Event) error {
			split, calls, r.blocked = safety.Splitter{}, nil, r.blocked[:blocked]
			return func(ev models.Event) error {
				if ev.ToolCall != nil {
					calls = append(calls, ev.ToolCall)
				}
				for _, s := range split.Push(ev.Text) {
					r.say(s)
				}
				return nil
			}
		})
		r.attempts = append(r.attempts, attempts...)
		if err != nil {
			return err
		}
		r.say(split.Flush())
		if len(calls) == 0 || round == maxRounds {
			break
		}
		for i, call := range calls {
			call.ID = fmt.Sprintf("call_%d_%d", round, i)
			var result any = map[string]any{"error": "too many tool calls at once"}
			if i < maxCallsInRound {
				if result, err = r.tool(ctx, call); err != nil {
					return err
				}
			}
			if r.urgent {
				return nil
			}
			req.Messages = append(req.Messages,
				models.Message{Role: models.Assistant, ToolCall: call},
				models.Message{Role: models.Tool, ToolResult: &models.ToolResult{CallID: call.ID, Name: call.Name, Content: asObject(result)}})
		}
		if r.text.Len() > 0 && !slices.ContainsFunc(calls, func(c *models.ToolCall) bool { return c.Name != "open_screen" }) {
			break
		}
	}
	if slices.Contains(r.blocked, safety.Emergency) {
		r.emergency()
		return nil
	}
	for _, reason := range r.blocked {
		r.write(safety.Say(r.language, reason))
	}
	if r.text.Len() == 0 {
		return errors.New("no reply text")
	}
	return nil
}

func asObject(v any) map[string]any {
	switch v := v.(type) {
	case map[string]any:
		return v
	case json.RawMessage:
		var m map[string]any
		if json.Unmarshal(v, &m) == nil && m != nil {
			return m
		}
	}
	return map[string]any{"error": "unavailable"}
}

func (r *reply) tool(ctx context.Context, call *models.ToolCall) (any, error) {
	if !slices.ContainsFunc(toolSpecs, func(t models.ToolSpec) bool { return t.Name == call.Name }) {
		r.tools = append(r.tools, "unknown")
		return map[string]any{"error": "unsupported tool"}, nil
	}
	r.tools = append(r.tools, call.Name)
	str := func(key string) string { s, _ := call.Args[key].(string); return s }
	args := map[string]any{}
	switch call.Name {
	case "open_sos":
		r.emergency()
		return nil, nil
	case "open_screen":
		screen := str("screen")
		if !slices.Contains(screens, screen) {
			return map[string]any{"error": "unsupported screen"}, nil
		}
		action, _ := json.Marshal(map[string]string{"type": "open_screen", "screen": screen})
		r.addAction(action)
		return map[string]any{"status": "a button for the screen is shown below your reply"}, nil
	case "find_slots":
		if kind := str("providerKind"); kind == "Doctor" || kind == "Nurse" {
			args["providerKind"] = kind
		}
		if date := str("date"); date != "" {
			if _, err := time.Parse(time.DateOnly, date); err != nil {
				return map[string]any{"error": "date must be YYYY-MM-DD"}, nil
			}
			args["date"] = date
		}
	case "offer_visit":
		if !slices.Contains(r.slots, slot{str("providerId"), str("date"), str("time")}) {
			return map[string]any{"error": "not in a find_slots result for this message; call find_slots first"}, nil
		}
		for _, key := range []string{"providerId", "date", "time", "service"} {
			args[key] = str(key)
		}
	}
	out, err := r.Control.Tool(ctx, r.req.Pass, call.Name, args)
	if errors.Is(err, control.ErrStop) || ctx.Err() != nil {
		return nil, cmp.Or(err, ctx.Err())
	}
	if err != nil {
		return map[string]any{"error": "unavailable"}, nil
	}
	r.facts.Add(call.Name, out.Result)
	switch call.Name {
	case "find_slots":
		var found struct {
			Options []slot `json:"options"`
		}
		if json.Unmarshal(out.Result, &found) == nil {
			r.slots = append(r.slots, found.Options...)
		}
	case "offer_visit":
		var action struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(out.Action, &action) == nil && action.Type == "offer" {
			r.addAction(out.Action)
		}
	}
	return out.Result, nil
}

func (r *reply) addAction(action json.RawMessage) {
	if len(r.actions) < maxActions && !slices.ContainsFunc(r.actions, func(a json.RawMessage) bool { return string(a) == string(action) }) {
		r.actions = append(r.actions, action)
	}
}
