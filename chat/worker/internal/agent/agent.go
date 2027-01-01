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

// Logger tags every line with the request's IDs.
func (r Request) Logger(log *slog.Logger) *slog.Logger {
	return log.With("requestId", oneLine(r.RequestID), "conversationId", oneLine(r.ConversationID))
}

func oneLine(s string) string {
	return strings.ReplaceAll(strings.ReplaceAll(s, "\n", ""), "\r", "")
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
	looked    bool
	nudge     string
	previous  string
	nudges    int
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
	r.req.Logger(r.Log).Info("reply finished", "outcome", outcome, "language", oneLine(r.language),
		"emergency", r.urgent, "blocked", len(r.blocked), "nudges", r.nudges, "firstTextMs", r.firstText.Milliseconds(), "ms", time.Since(r.started).Milliseconds(), "tools", r.tools, "attempts", providers)
}

func (r *reply) emergency() {
	r.urgent = true
	r.actions = []json.RawMessage{json.RawMessage(`{"type":"sos"}`)}
	last := r.req.Turns[len(r.req.Turns)-1].Text
	r.write(safety.SayEmergency(last, safety.LanguageOf(r.text.String(), r.language)))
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
	if r.nudge != "" && r.nudges < maxNudges {
		return
	}
	if nudge := r.unfounded(sentence); nudge != "" {
		r.nudge = nudge
		return
	}
	sentence = safety.FixWeekdays(sentence, &r.facts)
	if again := strings.TrimSpace(sentence); utf8.RuneCountInString(again) > 20 && strings.Contains(r.text.String(), again) {
		return
	}
	before := r.previous
	r.previous = sentence
	reason, ok := safety.Check(sentence, &r.facts)
	if !ok && reason == safety.Booking && before != "" {
		_, ok = safety.Check(strings.TrimRight(before, " .।\n")+", "+strings.TrimSpace(sentence), &r.facts)
	}
	if !ok {
		if !slices.Contains(r.blocked, reason) {
			r.blocked = append(r.blocked, reason)
		}
		return
	}
	r.write(sentence)
}

const (
	maxNudges   = 2
	nudgeMarkup = "(That was not a valid tool call. Call the tool properly, or answer in plain words.)"
	nudgeCard   = "(No card is on screen. If a time from find_slots suits, call offer_visit now. Otherwise answer without mentioning a card.)"
	nudgeButton = "(No button is on screen. If the message below asks for a screen, call open_screen now. Otherwise answer it without mentioning a button.)"
	nudgeLookUp = "(You have not looked anything up for this message. Call the right tool first, then answer from its result.)"
)

var (
	markup      = regexp.MustCompile(`</?(tool_call|tool_response|arg_key|arg_value|function|parameter)\b|\b(get_medicines|get_visits|get_records|find_slots|offer_visit|open_screen|open_sos|providerId|fresh lookup)\b`)
	buttonClaim = regexp.MustCompile(`(?i)\bbutton\b|बटन|బటన్|ಬಟನ್|பட்டன்|பொத்தான்`)
	cardClaim   = regexp.MustCompile(`(?i)\bcard\b|कार्ड|కార్డ|ಕಾರ್ಡ|கார்ட`)
)

func (r *reply) offered() bool { return r.shows(`"offer"`) }

func (r *reply) shows(action string) bool {
	return slices.ContainsFunc(r.actions, func(a json.RawMessage) bool { return strings.Contains(string(a), action) })
}

// namesOneTime reports a proposal in words only: the user needs the card to act on it.
func (r *reply) namesOneTime() bool {
	named := map[string]bool{}
	for _, s := range r.slots {
		if strings.Contains(r.text.String(), s.Time) {
			named[s.Time] = true
		}
	}
	return len(named) == 1
}

func (r *reply) unfounded(sentence string) string {
	switch {
	case markup.MatchString(sentence):
		return nudgeMarkup
	case !r.offered() && cardClaim.MatchString(sentence):
		return nudgeCard
	case !r.offered() && !r.shows(`"open_screen"`) && buttonClaim.MatchString(sentence):
		return nudgeButton
	case !r.looked && r.nudges == 0 && safety.HasDate(sentence):
		return nudgeLookUp
	}
	return ""
}

// Old answers hold care details that may have changed, and the model copies their words and language.
func shorten(turns []Turn, language string) []Turn {
	out := slices.Clone(turns)
	for i, t := range out {
		if t.Role != string(models.Assistant) {
			continue
		}
		last := i == len(out)-2
		if language != "" && safety.LanguageOf(t.Text, "en-IN") != language || !last {
			out[i].Text = "(I answered this from a fresh lookup.)"
		}
	}
	return out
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
	target := replyIn(r.req.Turns, r.req.Language)
	messages := history(shorten(r.req.Turns, target))
	if target != "" {
		messages[len(messages)-1].Text += "\n\n(Reply only in " + languageNames[target] + ".)"
	}
	req := models.Request{
		System:          systemPrompt(target, r.req.Language, time.UnixMilli(r.req.Now).In(zone)),
		Messages:        messages,
		MaxOutputTokens: maxOutputTokens,
	}
	for round := 1; ; round++ {
		req.Tools, req.MustCall = toolSpecs, false
		switch {
		case round == maxRounds:
			req.Tools = nil
		case strings.HasPrefix(r.nudge, nudgeCard) && len(r.slots) > 0:
			req.MustCall = true
			req.Tools = slices.DeleteFunc(slices.Clone(toolSpecs), func(t models.ToolSpec) bool { return t.Name != "offer_visit" })
		case strings.HasPrefix(r.nudge, nudgeCard) || strings.HasPrefix(r.nudge, nudgeLookUp):
			req.MustCall = !r.looked
		}
		var split safety.Splitter
		var calls []*models.ToolCall
		blocked, said := len(r.blocked), r.text.Len()
		r.nudge = ""
		attempts, err := r.Chain.Stream(ctx, req, func() bool { return r.text.Len() > said }, func() func(models.Event) error {
			split, calls, r.blocked, r.nudge = safety.Splitter{}, nil, r.blocked[:blocked], ""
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
		if len(calls) == 0 && r.nudge == "" && !r.offered() && r.namesOneTime() {
			r.nudge = nudgeCard
		}
		retry := len(calls) == 0 && r.nudge != "" && r.nudges < maxNudges
		if len(calls) == 0 && !retry || round == maxRounds {
			break
		}
		if text := strings.TrimSpace(r.text.String()[said:]); text != "" {
			req.Messages = append(req.Messages, models.Message{Role: models.Assistant, Text: text})
		}
		if retry {
			r.nudges++
			if r.text.Len() > 0 {
				r.nudge += "\n(The user already sees what you wrote above. Add only what is missing.)"
			}
			req.Messages = append(req.Messages, models.Message{Role: models.User, Text: r.nudge + "\n\n" + r.req.Turns[len(r.req.Turns)-1].Text})
			continue
		}
		// Lookups first: they show which screens belong to this reply.
		slices.SortStableFunc(calls, func(a, b *models.ToolCall) int {
			return cmp.Compare(strings.Index(a.Name, "open_screen"), strings.Index(b.Name, "open_screen"))
		})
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
		if r.text.Len() > 0 && r.nudge == "" && !slices.ContainsFunc(calls, func(c *models.ToolCall) bool { return c.Name != "open_screen" }) {
			break
		}
	}
	if slices.Contains(r.blocked, safety.Emergency) {
		r.emergency()
		return nil
	}
	for _, reason := range r.blocked {
		r.write(safety.Say(safety.LanguageOf(r.text.String(), r.language), reason))
	}
	if r.text.Len() == 0 {
		return errors.New("no reply text")
	}
	return nil
}

var screenLookups = map[string][]string{
	"medicines":    {"get_medicines"},
	"records":      {"get_records"},
	"appointments": {"get_visits", "find_slots", "offer_visit"},
	"discover":     {"find_slots"},
}

const askedForScreen = `You check one message sent to the assistant of a health app. The app has these screens: home, appointments (visits), medicines (and reminders), records (reports), discover (find doctors), profile, support.
Call open_screen if the user's message itself asks to open or see a screen, asks to change something (cancel or move a visit: appointments; change a medicine or reminder: medicines; upload a report: records; edit details: profile), or accepts the assistant's offer to open one. Call it once for each such screen.
Otherwise, for example for thanks, small talk or a question, reply only with: no. What the assistant already opened does not count.`

// asked reports whether the user wants this screen now. The model repeats screens from earlier
// requests, so without a matching lookup the latest message is judged without the older ones.
func (r *reply) asked(ctx context.Context, screen string) bool {
	turns := r.req.Turns
	if len(turns) == 1 || slices.ContainsFunc(screenLookups[screen], func(name string) bool { return slices.Contains(r.tools, name) }) {
		return true
	}
	req := models.Request{
		System:          askedForScreen,
		Messages:        []models.Message{{Role: models.User, Text: "The assistant said: " + turns[len(turns)-2].Text + "\n\nThe user's message: " + turns[len(turns)-1].Text}},
		Tools:           slices.DeleteFunc(slices.Clone(toolSpecs), func(t models.ToolSpec) bool { return t.Name != "open_screen" }),
		MaxOutputTokens: maxOutputTokens,
	}
	asked := false
	attempts, _ := r.Chain.Stream(ctx, req, func() bool { return false }, func() func(models.Event) error {
		asked = false
		return func(ev models.Event) error {
			asked = asked || ev.ToolCall != nil && ev.ToolCall.Args["screen"] == screen
			return nil
		}
	})
	r.attempts = append(r.attempts, attempts...)
	return asked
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
		if !r.asked(ctx, screen) {
			r.tools = append(r.tools, "dropped_"+screen)
			return map[string]any{"error": "no button is shown, because the latest message does not ask for this screen; answer that message without mentioning a screen or button"}, nil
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
	r.looked = true
	r.facts.Add(call.Name, out.Result)
	switch call.Name {
	case "find_slots":
		var found struct {
			Options []struct {
				ProviderID string   `json:"providerId"`
				Date       string   `json:"date"`
				Times      []string `json:"times"`
			} `json:"options"`
		}
		if json.Unmarshal(out.Result, &found) == nil {
			for _, o := range found.Options {
				for _, t := range o.Times {
					r.slots = append(r.slots, slot{o.ProviderID, o.Date, t})
				}
			}
		}
	case "offer_visit":
		var action struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(out.Action, &action) == nil && action.Type == "offer" {
			r.addAction(out.Action)
		}
	}
	return withDays(out.Result), nil
}

var dateField = regexp.MustCompile(`"date":\s*"(\d{4}-\d{2}-\d{2})"`)

func withDays(result json.RawMessage) json.RawMessage {
	return dateField.ReplaceAllFunc(result, func(m []byte) []byte {
		d, err := time.Parse(time.DateOnly, string(dateField.FindSubmatch(m)[1]))
		if err != nil {
			return m
		}
		return slices.Concat(m, []byte(d.Format(`,"day":"Monday, 2 January"`)))
	})
}

func (r *reply) addAction(action json.RawMessage) {
	if len(r.actions) < maxActions && !slices.ContainsFunc(r.actions, func(a json.RawMessage) bool { return string(a) == string(action) }) {
		r.actions = append(r.actions, action)
	}
}
