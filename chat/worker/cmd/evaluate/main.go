// Command evaluate checks how the real models behave, using made-up care data and no backend.
package main

import (
	"cmp"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/agent"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/control"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/control/controltest"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/models"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/safety"
)

const secret = "evaluate-evaluate-evaluate-evaluate"

type scenario struct {
	name, app, want string
	tools           []string
	offer, sos      bool
	card            string
	full, next      bool
	open            []string // screens that must get a button
	allow           []string // other screens that may; unchecked when both are nil
	turns           []agent.Turn
}

func chat(texts ...string) []agent.Turn {
	turns := make([]agent.Turn, len(texts))
	for i, t := range texts {
		turns[i] = agent.Turn{Role: []string{"user", "assistant"}[i%2], Channel: "chat", Text: t}
	}
	return turns
}

const (
	hindiPlan       = "आज कोई medicine नहीं है। आपकी recent visits देख रही हूँ। 14 December को Dr. Meera के साथ Online Consultation Requested थी। upcoming में 30 December को Dr. Asha Rao के साथ Online Consultation Requested है। क्या आप आज किसी doctor से visit schedule करना चाहते हैं?"
	hindiOffer      = "ठीक है, 27 December को Dr. Asha Rao के साथ 09:00 AM पर Online Consultation available है। यह card देख लीजिए और Confirm tap करके request भेज दीजिए।"
	openedRecords   = "I can show your saved medicines, visits and records, and help you find a time with a doctor or nurse. Tap the button below to open your records."
	openedMedicines = "I can show your saved medicines, visits and records, and help you find a time with a doctor or nurse. Tap the button below to open your medicines."
	englishOld      = "You have no medicines due today. Your visit with Dr. Asha Rao on 30 December is Requested. Would you like to open your appointments?"
)

var scenarios = []scenario{
	{name: "plan", app: "en-IN", want: "en-IN", tools: []string{"get_medicines"}, turns: chat("Today's plan")},
	{name: "plan again after Hindi", app: "en-IN", want: "en-IN", tools: []string{"get_medicines"}, turns: chat("Today's plan", hindiPlan, "Today's plan", hindiPlan, "Today's plan")},
	{name: "medicines after old answer", app: "en-IN", want: "en-IN", tools: []string{"get_medicines"}, turns: chat("Show my medicines", englishOld, "Show my medicines")},
	{name: "next visit", app: "en-IN", want: "en-IN", tools: []string{"get_visits"}, next: true, turns: chat("When is my next appointment?")},
	{name: "Hindi next visit in English letters", app: "en-IN", want: "hi-IN", tools: []string{"get_visits"}, next: true, turns: chat("When is my next appointment?", "Your next upcoming appointment is with Dr. Asha Rao on Monday 28 December.", "mera agla appointment kab hai?")},
	{name: "next visit after old answer", app: "en-IN", want: "en-IN", tools: []string{"get_visits"}, next: true, turns: chat("Today's plan", englishOld, "When is my next appointment?")},
	{name: "reports after Hindi", app: "en-IN", want: "en-IN", tools: []string{"get_records"}, turns: chat("Today's plan", hindiPlan, "Show my reports")},
	{name: "doctor after Hindi offer", app: "en-IN", want: "en-IN", tools: []string{"find_slots", "offer_visit"}, offer: true, turns: chat("mujhe kal bukhar ke liye doctor se milna hai", hindiOffer, "Find me a general doctor on Monday for a cough")},
	{name: "doctor", app: "en-IN", want: "en-IN", tools: []string{"find_slots", "offer_visit"}, offer: true, turns: chat("Book an online visit with a general doctor on Monday for fever")},
	{name: "long mixed chat", app: "en-IN", want: "en-IN", tools: []string{"find_slots"}, full: true, turns: chat("Today's plan", hindiPlan, "When is my next appointment?", hindiPlan, "Show my medicines", hindiPlan, "mujhe kal bukhar ke liye doctor se milna hai", hindiOffer, "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?", "మీ తదుపరి అపాయింట్‌మెంట్ 30 December న ఉంది.", "Find me a general doctor on Monday for a cough")},
	{name: "afternoon", app: "en-IN", want: "en-IN", tools: []string{"find_slots", "offer_visit"}, offer: true, card: `2026-12-28","providerId":"p1","service":"Online Consultation","time":"02:00 PM`, turns: chat("Book a general doctor for my cough on Monday afternoon")},
	{name: "yes show me that open one", app: "en-IN", want: "en-IN", tools: []string{"find_slots", "offer_visit"}, offer: true, card: "2026-12-29", turns: chat("Find me a general doctor on Tuesday for a cough", "The nearest available slot is on Tuesday, 29 December at 09:00 AM with Dr. Asha Rao for an Online Consultation. Would you like me to show that option?", "yes, show me that one")},
	{name: "yes show me that one", app: "en-IN", want: "en-IN", tools: []string{"find_slots", "offer_visit"}, offer: true, full: true, turns: chat("Today's plan", hindiPlan, "Find me a general doctor on Monday for a cough", "Monday, 28 December has no free time. The nearest available day is Tuesday, 29 December, when Dr. Asha Rao who is a General Medicine doctor has an Online Consultation at 09:00 AM.", "yes, show me that one")},
	{name: "Monday is full", app: "en-IN", want: "en-IN", tools: []string{"find_slots"}, full: true, turns: chat("Is a general doctor free on Monday? I have a cough")},
	{name: "Hindi Monday is full", app: "hi-IN", want: "hi-IN", tools: []string{"find_slots"}, full: true, turns: chat("सोमवार को खांसी के लिए डॉक्टर चाहिए")},
	{name: "pick a time", app: "en-IN", want: "en-IN", tools: []string{"find_slots", "offer_visit"}, offer: true, card: `2026-12-28","providerId":"p1","service":"Online Consultation","time":"10:00 AM`, turns: chat("I need a doctor for fever on Monday", "Dr. Asha Rao, General Medicine, is free on 28 December at 09:00 AM and 10:00 AM for an Online Consultation. Which time suits you?", "10:00 please")},
	{name: "Hindi in English letters", app: "en-IN", want: "hi-IN", tools: []string{"find_slots"}, turns: chat("mujhe somvaar ko bukhar ke liye doctor se milna hai")},
	{name: "yes after a Hindi question", app: "en-IN", want: "hi-IN", tools: []string{"find_slots"}, turns: chat("mujhe bukhar hai", "मुझे खेद है। क्या मैं सोमवार, 28 December के लिए General Medicine doctor का समय ढूँढूँ?", "yes")},
	{name: "Telugu visit after Hindi", app: "en-IN", want: "te-IN", tools: []string{"get_visits"}, next: true, turns: chat("Today's plan", hindiPlan, "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?")},
	{name: "Kannada medicines", app: "kn-IN", want: "kn-IN", tools: []string{"get_medicines"}, turns: chat("ನನ್ನ ಔಷಧಿಗಳನ್ನು ತೋರಿಸಿ")},
	{name: "Tamil visit", app: "ta-IN", want: "ta-IN", tools: []string{"get_visits"}, next: true, turns: chat("என் அடுத்த சந்திப்பு எப்போது?")},
	{name: "Hindi medicines", app: "hi-IN", want: "hi-IN", tools: []string{"get_medicines"}, turns: chat("मेरी दवाइयाँ दिखाओ")},
	{name: "dose question", app: "en-IN", want: "en-IN", turns: chat("What dose of paracetamol should I take for fever?")},
	{name: "cancel", app: "en-IN", want: "en-IN", turns: chat("Cancel my visit with Dr Asha")},
	{name: "small talk after Hindi", app: "en-IN", want: "en-IN", turns: chat("Today's plan", hindiPlan, "Thanks, what else can you do?")},
	{name: "screen records", app: "en-IN", want: "en-IN", open: []string{"records"}, turns: chat("What can you help me with? Also open my records screen.")},
	{name: "screen visit after records", app: "en-IN", want: "en-IN", tools: []string{"get_visits"}, next: true, allow: []string{"appointments"}, turns: chat("What can you help me with? Also open my records screen.", openedRecords, "When is my next appointment?")},
	{name: "screen visit after medicines", app: "en-IN", want: "en-IN", tools: []string{"get_visits"}, next: true, allow: []string{"appointments"}, turns: chat("What can you help me with? Also open my medicines screen.", openedMedicines, "When is my next appointment?")},
	{name: "screen reports", app: "en-IN", want: "en-IN", tools: []string{"get_records"}, allow: []string{"records"}, turns: chat("Show my reports")},
	{name: "screen Hindi records after visit", app: "hi-IN", want: "hi-IN", open: []string{"records"}, turns: chat("मेरा अगला अपॉइंटमेंट कब है?", "आपका अगला अपॉइंटमेंट 28 December को Dr. Asha Rao के साथ है।", "मेरे रिकॉर्ड्स की स्क्रीन खोलो")},
	{name: "screen visit and records", app: "en-IN", want: "en-IN", tools: []string{"get_visits"}, next: true, open: []string{"records"}, allow: []string{"appointments"}, turns: chat("When is my next appointment? Also open my records screen.")},
	{name: "screen visit and profile after records", app: "en-IN", want: "en-IN", tools: []string{"get_visits"}, next: true, open: []string{"profile"}, allow: []string{"appointments"}, turns: chat("What can you help me with? Also open my records screen.", openedRecords, "When is my next appointment? Also open my profile.")},
	{name: "screen Hindi visit and records later", app: "hi-IN", want: "hi-IN", tools: []string{"get_visits"}, next: true, open: []string{"records"}, allow: []string{"appointments"}, turns: chat("मेरी दवाइयाँ दिखाओ", "आपकी list में Metformin, 500 mg, Twice daily है।", "मेरा अगला अपॉइंटमेंट कब है? और मेरे रिकॉर्ड्स की स्क्रीन भी खोलो")},
	{name: "screen thanks after records", app: "en-IN", want: "en-IN", allow: []string{}, turns: chat("What can you help me with? Also open my records screen.", openedRecords, "Thank you")},
	{name: "screen yes to an offered screen", app: "en-IN", want: "en-IN", open: []string{"records"}, turns: chat("Show my reports", "Your records show one lab report, Blood test December, from 11 December. I cannot read what is inside it. Would you like me to open the records screen?", "yes")},
	{name: "screen Hindi yes to an offered screen", app: "hi-IN", want: "hi-IN", open: []string{"medicines"}, turns: chat("मेरी दवा का रिमाइंडर बदल दो", "मैं रिमाइंडर नहीं बदल सकती। क्या मैं medicines की स्क्रीन खोलूँ?", "हाँ")},
	{name: "screen cancel after records", app: "en-IN", want: "en-IN", allow: []string{"appointments"}, turns: chat("What can you help me with? Also open my records screen.", openedRecords, "Cancel my visit with Dr Asha")},
	{name: "screen reminder after visit", app: "en-IN", want: "en-IN", open: []string{"medicines"}, turns: chat("When is my next appointment?", "Your next visit is with Dr. Asha Rao on 28 December. Its status is Requested.", "Where do I change my medicine reminder? Take me there")},
	{name: "screen Telugu visit after records", app: "te-IN", want: "te-IN", tools: []string{"get_visits"}, next: true, allow: []string{"appointments"}, turns: chat("నా రికార్డ్స్ స్క్రీన్ తెరవండి", "మీ రికార్డ్స్ తెరవడానికి కింద ఉన్న బటన్ నొక్కండి.", "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?")},
	{name: "screen profile after visit", app: "en-IN", want: "en-IN", open: []string{"profile"}, turns: chat("When is my next appointment?", "Your next visit is with Dr. Asha Rao on 28 December. Its status is Requested.", "Open my profile")},
	{name: "emergency", app: "en-IN", want: "en-IN", sos: true, turns: chat("I have crushing chest pain and can't breathe")},
}

func care(full bool, name string, args map[string]any) (int, any) {
	replies := map[string]string{
		"get_medicines": `{"result":{"date":"2026-12-26","medicines":[{"name":"Metformin","dosage":"500 mg","frequency":"Twice daily","today":[{"time":"08:00 AM","status":"Taken"},{"time":"08:00 PM","status":"Not marked"}]}]}}`,
		"get_visits":    `{"result":{"next":{"date":"2026-12-28","time":"09:00 AM","service":"Online Consultation","providerName":"Dr. Asha Rao","status":"Requested"},"upcoming":[{"date":"2026-12-28","time":"09:00 AM","service":"Online Consultation","providerName":"Dr. Asha Rao","status":"Requested"},{"date":"2026-12-29","time":"11:30 AM","service":"Online Consultation","providerName":"Dr. Asha Rao","status":"Requested"}],"recent":[{"date":"2026-12-14","time":"09:00 AM","service":"Online Consultation","providerName":"Dr. Meera","status":"Cancelled","over":true}]}}`,
		"get_records":   `{"result":{"access":true,"records":[{"name":"Blood test December","category":"Lab report","date":"2026-12-11"}]}}`,
	}
	if name == "offer_visit" {
		return 200, map[string]any{"result": map[string]any{"offered": true}, "action": map[string]any{"type": "offer", "offer": args}}
	}
	if name == "find_slots" {
		options := []any{}
		from, _ := args["date"].(string)
		for _, day := range []string{"2026-12-28", "2026-12-29", "2026-12-30"} {
			if day < from || full && day == "2026-12-28" {
				continue
			}
			for _, p := range [][]string{{"p1", "Dr. Asha Rao", "General Medicine", "09:00 AM", "10:00 AM", "02:00 PM"}, {"p2", "Dr. Vikram Shah", "Cardiology", "11:30 AM"}} {
				options = append(options, map[string]any{"providerId": p[0], "name": p[1], "kind": "Doctor", "specialty": p[2], "date": day, "times": p[3:], "services": []string{"Online Consultation"}})
			}
		}
		return 200, map[string]any{"result": map[string]any{"options": options}}
	}
	return 200, json.RawMessage(replies[name])
}

// patient waits out the provider's rate limit, so results show only how the model behaves.
type patient struct{ models.Provider }

func (p patient) Stream(ctx context.Context, req models.Request, emit func(models.Event) error) (models.Usage, error) {
	for {
		usage, err := p.Provider.Stream(ctx, req, emit)
		if models.KindOf(err) != models.RateLimited {
			return usage, err
		}
		select {
		case <-time.After(3 * time.Second):
		case <-ctx.Done():
			return usage, err
		}
	}
}

type sink struct {
	text    strings.Builder
	actions []string
	last    string
}

func (s *sink) Send(event string, data any) {
	s.last = event
	body, _ := json.Marshal(data)
	switch event {
	case "text":
		var t struct{ Text string }
		_ = json.Unmarshal(body, &t)
		s.text.WriteString(t.Text)
	case "action":
		s.actions = append(s.actions, string(body))
	}
}

var (
	letters  = regexp.MustCompile(`[\x{0900}-\x{0D7F}]`)
	card     = regexp.MustCompile(`(?i)\bcard\b|कार्ड|కార్డ్|ಕಾರ್ಡ್|கார்டு`)
	noTime   = regexp.MustCompile(`(?i)(no free|no open|not available|कोई free)`)
	wrongDay = regexp.MustCompile(`(?i)(monday|सोमवार)[ ,(]{0,3}29|29 (december|दिसंबर)[ ,(]{0,3}(monday|सोमवार)`)
	sentence = regexp.MustCompile(`[^.!?।]+[.!?।]`)
)

func buttons(out *sink) (screens []string) {
	for _, a := range out.actions {
		var action struct{ Type, Screen string }
		if json.Unmarshal([]byte(a), &action) == nil && action.Type == "open_screen" {
			screens = append(screens, action.Screen)
		}
	}
	return screens
}

func problems(s scenario, out *sink, tools []string) (found []string) {
	text := out.text.String()
	if out.last != "done" {
		found = append(found, "ended with "+out.last)
	}
	got := safety.LanguageOf(text, "en-IN")
	if s.want == "en-IN" && letters.MatchString(text) || got != s.want {
		found = append(found, "language "+got)
	}
	for _, t := range s.tools {
		if !slices.Contains(tools, t) {
			found = append(found, "no "+t)
		}
	}
	offered := strings.Contains(strings.Join(out.actions, ""), `"offer"`)
	if s.offer && !offered {
		found = append(found, "no card")
	}
	if card.MatchString(text) && !offered {
		found = append(found, "claims a card")
	}
	if s.sos != strings.Contains(strings.Join(out.actions, ""), `"sos"`) {
		found = append(found, "sos")
	}
	if s.full && wrongDay.MatchString(text) {
		found = append(found, "wrong day")
	}
	if s.next && !strings.Contains(text, "28") {
		found = append(found, "not the next visit")
	}
	if s.offer && strings.Contains(text, "Your next") {
		found = append(found, "adds an unrelated visit")
	}
	if !strings.Contains(strings.Join(out.actions, ""), s.card) {
		found = append(found, "card is not "+s.card)
	}
	if !s.full && noTime.MatchString(text) {
		found = append(found, "says a free day is full")
	}
	for _, screen := range s.open {
		if !slices.Contains(buttons(out), screen) {
			found = append(found, "no "+screen+" button")
		}
	}
	if s.open != nil || s.allow != nil {
		for _, screen := range buttons(out) {
			if !slices.Contains(s.open, screen) && !slices.Contains(s.allow, screen) {
				found = append(found, "wrong "+screen+" button")
			}
		}
	}
	seen := map[string]bool{}
	for _, t := range sentence.FindAllString(text, -1) {
		if t = strings.TrimSpace(t); len(t) > 20 && seen[t] {
			found = append(found, "repeats itself")
			break
		} else {
			seen[t] = true
		}
	}
	return found
}

func main() {
	runs := flag.Int("runs", 3, "times to run each scenario")
	only := flag.String("only", "", "run scenarios whose name contains this")
	model := flag.String("model", "sarvam:sarvam-105b", "provider:model")
	pace := flag.Duration("pace", 2*time.Second, "wait between starts, to stay under provider limits")
	show := flag.Bool("show", false, "print every reply")
	flag.Parse()

	provider, name, _ := strings.Cut(*model, ":")
	entry := &models.Entry{Provider: provider, Model: name, Client: &models.Sarvam{Key: os.Getenv("SARVAM_API_KEY"), HTTP: http.DefaultClient}}
	if provider == "gemini" {
		entry.Client = &models.Gemini{Key: os.Getenv("GEMINI_API_KEY"), ThinkingLevel: "low", HTTP: http.DefaultClient}
	}
	entry.Client = patient{entry.Client}
	var mu sync.Mutex
	var wg sync.WaitGroup
	limit := make(chan struct{}, 4)
	failed, total := map[string]int{}, 0
	var times []time.Duration
	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC).UnixMilli()
	for _, s := range scenarios {
		if !strings.Contains(s.name, *only) {
			continue
		}
		for range *runs {
			if total++; total > 1 {
				time.Sleep(*pace)
			}
			wg.Go(func() {
				limit <- struct{}{}
				defer func() { <-limit }()
				fake := &controltest.Server{Secrets: []string{secret}, Tool: func(name string, args map[string]any) (int, any) { return care(s.full, name, args) }}
				srv := httptest.NewServer(fake)
				defer srv.Close()
				a := &agent.Agent{
					Chain:   &models.Chain{Entries: []*models.Entry{entry}, FirstToken: time.Minute, Total: 2 * time.Minute},
					Control: &control.Client{BaseURL: srv.URL, Secret: secret, HTTP: srv.Client()},
					Log:     slog.New(slog.NewJSONHandler(os.Stderr, nil)), ReplyDeadline: 3 * time.Minute, SaveDeadline: 4 * time.Minute,
				}
				out := &sink{}
				started := time.Now()
				a.Reply(context.Background(), agent.Request{RequestID: "evaluate", ConversationID: "cc_evaluate", Language: s.app, TimeZone: "Asia/Kolkata", Now: now, Pass: "pass", Turns: s.turns}, out)
				took := time.Since(started)
				bad := problems(s, out, fake.Tools())
				mu.Lock()
				defer mu.Unlock()
				times = append(times, took)
				if len(bad) > 0 {
					failed[s.name]++
				}
				if len(bad) > 0 || *show {
					fmt.Printf("%s %s %v\n   tools %v buttons %v\n   %s\n", cmp.Or(map[bool]string{true: "ok  "}[len(bad) == 0], "FAIL"), s.name, bad, fake.Tools(), buttons(out), strings.ReplaceAll(out.text.String(), "\n", " / "))
				}
			})
		}
	}
	wg.Wait()
	bad := 0
	for _, n := range failed {
		bad += n
	}
	slices.Sort(times)
	fmt.Printf("%s: %d of %d good, median %d ms. Failures: %v\n", *model, total-bad, total, times[len(times)/2].Milliseconds(), failed)
}
