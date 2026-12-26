package pipeline

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/safety"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/session"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
)

const helloReply = "I can help you book a visit or open your medicines. What would you like to do?"

func setup(t *testing.T, fn func(*Deps, *Params)) {
	testSetup = fn
	t.Cleanup(func() { testSetup = nil })
}

func messages(msgs []llm.Message) string {
	var out []string
	for _, m := range msgs {
		out = append(out, string(m.Role)+":"+m.Text)
	}
	return strings.Join(out, "|")
}

func TestFinishedTurnsAreSaved(t *testing.T) {
	setup(t, func(_ *Deps, p *Params) { p.SaveText = true })
	ctl := &fakeControl{}
	e := newEnv(t, []string{"hello there", "tell me a story", "what can you do"}, ctl, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	i = e.quiet(i)
	e.say(400 * time.Millisecond)
	_, i = e.wait(i, 5*time.Second, segmentText("Here is a longer answer so that you can interrupt me."))
	_, i = e.wait(i, 5*time.Second, typ("segment_end"))
	e.audio(true, 400*time.Millisecond)
	_, i = e.wait(i, 3*time.Second, typ("stop"))
	e.audio(false, 900*time.Millisecond)
	e.wait(i, 5*time.Second, typ("segment_end"))
	e.c.End("user_end")
	<-e.c.Done()

	got := ctl.saved()
	want := []control.Turn{
		{Role: "assistant", Text: safety.Say("en-IN", safety.Greeting)},
		{Role: "user", Text: "hello there"},
		{Role: "assistant", Text: helloReply},
		{Role: "user", Text: "tell me a story"},
		{Role: "assistant", Text: "Here is a longer answer so that you can interrupt me.", Interrupted: true},
		{Role: "user", Text: "what can you do"},
	}
	if len(got) < len(want) {
		t.Fatalf("saved %+v", got)
	}
	for n, w := range want {
		w.Key = fmt.Sprintf("g1-%d", n+1)
		if w.Interrupted && strings.HasPrefix(got[n].Text, w.Text) && !strings.Contains(got[n].Text, "And one final sentence.") {
			w.Text = got[n].Text
		}
		if got[n] != w {
			t.Errorf("turn %d\n got %+v\nwant %+v", n, got[n], w)
		}
	}
	if len(got) > len(want)+1 || (len(got) == len(want)+1 && !strings.HasPrefix(helloReply, got[len(want)].Text)) {
		t.Errorf("unexpected final turns %+v", got[len(want):])
	}
	if ctl.ends != 1 || ctl.savesAtEnd != len(ctl.saves) {
		t.Errorf("ends=%d, saves before end=%d of %d", ctl.ends, ctl.savesAtEnd, len(ctl.saves))
	}
}

func TestReplyIsFlushedAtTheEnd(t *testing.T) {
	setup(t, func(_ *Deps, p *Params) { p.SaveText = true })
	ctl := &fakeControl{}
	e := newEnv(t, nil, ctl, 20_000)
	e.wait(0, 5*time.Second, typ("segment_end"))
	time.Sleep(30 * time.Millisecond)
	e.c.PeerLost()
	<-e.c.Done()
	if got := ctl.saved(); len(got) != 1 || got[0].Text != safety.Say("en-IN", safety.Greeting) || got[0].Interrupted || ctl.releases != 1 {
		t.Fatalf("saved %+v, releases %d", got, ctl.releases)
	}
}

func TestSavingOffSendsNothing(t *testing.T) {
	ctl := &fakeControl{}
	e := newEnv(t, nil, ctl, 20_000)
	e.quiet(0)
	e.c.End("user_end")
	<-e.c.Done()
	if len(ctl.saves) != 0 {
		t.Fatalf("saved %+v", ctl.saves)
	}
}

func TestSaveFailureKeepsTheCall(t *testing.T) {
	setup(t, func(_ *Deps, p *Params) { p.SaveText = true })
	ctl := &fakeControl{onSave: func(ctx context.Context, _ int) (bool, error) {
		<-ctx.Done()
		return false, ctx.Err()
	}}
	e := newEnv(t, []string{"open my medicines"}, ctl, 20_000)
	i := e.quiet(0)
	e.say(400 * time.Millisecond)
	e.wait(i, 5*time.Second, typ("navigate"))
	start := time.Now()
	e.c.End("user_end")
	<-e.c.Done()
	if took := time.Since(start); took > saveFlush+time.Second || ctl.ends != 1 {
		t.Fatalf("ended in %v, ends=%d", took, ctl.ends)
	}
}

func saverCall(t *testing.T, ctl *fakeControl) *Call {
	c, _ := replyTestCall(t, ctl, &llm.Mock{}, &bytes.Buffer{})
	c.sealed = true
	c.saver = c.startSaver()
	return c
}

func TestSaveRetriesKeepKeysAndOrder(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctl := &fakeControl{onSave: func(_ context.Context, n int) (bool, error) {
			if n <= 3 {
				return false, errors.New("reply lost")
			}
			return false, nil
		}}
		c := saverCall(t, ctl)
		c.saveTurn(llm.User, "one", false)
		synctest.Wait()
		c.saveTurn(llm.Assistant, "two", true)
		c.saveTurn(llm.User, "three", false)
		c.flushTurns(true)
		var got []string
		for _, batch := range ctl.saves {
			var keys []string
			for _, turn := range batch {
				keys = append(keys, turn.Key+"="+turn.Text)
			}
			got = append(got, strings.Join(keys, ","))
		}
		want := "g0-1=one|g0-1=one|g0-1=one|g0-1=one|g0-2=two,g0-3=three"
		if strings.Join(got, "|") != want {
			t.Fatalf("got %q", got)
		}
	})
}

func TestSaveStops(t *testing.T) {
	for name, reply := range map[string]func(context.Context, int) (bool, error){
		"off":  func(context.Context, int) (bool, error) { return true, nil },
		"stop": func(context.Context, int) (bool, error) { return false, &control.Error{Status: 409, Stop: true} },
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				ctl := &fakeControl{onSave: reply}
				c := saverCall(t, ctl)
				c.saveTurn(llm.User, "one", false)
				synctest.Wait()
				c.saveTurn(llm.User, "two", false)
				c.flushTurns(true)
				if len(ctl.saves) != 1 || len(c.stopC) != 0 {
					t.Fatalf("saves %+v", ctl.saves)
				}
			})
		})
	}
}

func TestSaveQueueIsBounded(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctl := &fakeControl{onSave: func(ctx context.Context, _ int) (bool, error) {
			<-ctx.Done()
			return false, ctx.Err()
		}}
		c := saverCall(t, ctl)
		c.saveTurn(llm.User, "first", false)
		synctest.Wait()
		start := time.Now()
		for range saveQueue + 5 {
			c.saveTurn(llm.User, "more", false)
		}
		if n := c.d.Metrics.Counter("turn_save_dropped_total"); n != 5 || time.Since(start) != 0 {
			t.Fatalf("dropped %v after %v", n, time.Since(start))
		}
		c.flushTurns(true)
		if took := time.Since(start); took != saveFlush {
			t.Fatalf("flush took %v", took)
		}
		synctest.Wait()
		if n := c.d.Metrics.Counter("turn_save_failed_total"); n != saveQueue+1 {
			t.Fatalf("failed %v", n)
		}
	})
}

func TestLostLeaseDoesNotFlush(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctl := &fakeControl{onSave: func(ctx context.Context, _ int) (bool, error) {
			<-ctx.Done()
			return false, ctx.Err()
		}}
		c := saverCall(t, ctl)
		c.saveTurn(llm.User, "one", false)
		synctest.Wait()
		c.saveTurn(llm.User, "two", false)
		c.flushTurns(false)
		synctest.Wait()
		if len(ctl.saves) != 1 {
			t.Fatalf("saves %+v", ctl.saves)
		}
	})
}

func TestEarlierTurnsReachTheModel(t *testing.T) {
	setup(t, func(_ *Deps, p *Params) {
		p.Turns = []control.Turn{{Role: "user", Text: "मुझे डॉक्टर चाहिए"}, {Role: "assistant", Text: "Shall I send the request for Dr. Test at 10 AM?"}}
	})
	ctl := &fakeControl{}
	e := newEnv(t, []string{"yes"}, ctl, 20_000)
	_, i := e.wait(0, 3*time.Second, segmentText(safety.Say("en-IN", safety.Greeting)))
	i = e.quiet(i)
	e.say(400 * time.Millisecond)
	e.wait(i, 5*time.Second, segmentText("I can help you book a visit or open your medicines."))
	req := e.llm.Requests()[0]
	want := "user:मुझे डॉक्टर चाहिए|assistant:Shall I send the request for Dr. Test at 10 AM?|user:" + earlierNote +
		"|assistant:" + safety.Say("en-IN", safety.Greeting) + "|user:yes"
	if got := messages(req.Messages); got != want {
		t.Fatalf("history\n got %q\nwant %q", got, want)
	}
	if !strings.Contains(req.System, "EARLIER CONVERSATION") || !strings.Contains(req.System, "Reply in Indian English") || e.c.lang() != "en-IN" {
		t.Fatal("earlier turns were not marked or changed the language")
	}
	ctl.mu.Lock()
	defer ctl.mu.Unlock()
	if ctl.books != 0 {
		t.Fatal("yes confirmed an offer from an earlier conversation")
	}
}

func TestEarlierHistoryIsBounded(t *testing.T) {
	turns := make([]control.Turn, 30)
	for i := range turns {
		turns[i] = control.Turn{Role: "user", Text: fmt.Sprint(i)}
	}
	if got := earlierHistory(turns); len(got) != maxEarlierTurns+1 || got[0].Text != "10" || got[maxEarlierTurns].Text != earlierNote {
		t.Fatalf("%+v", got)
	}
	long := strings.Repeat("क", 3000)
	if got := earlierHistory([]control.Turn{{Role: "user", Text: long}, {Role: "user", Text: long}, {Role: "assistant", Text: long}}); len(got) != 3 {
		t.Fatalf("kept %d", len(got))
	}
	if earlierHistory([]control.Turn{{Role: "system", Text: "x"}, {Role: "user"}}) != nil {
		t.Fatal("kept an unusable turn")
	}
}

func TestReconnectUsesTurnsOnlyWithoutACheckpoint(t *testing.T) {
	turns := []control.Turn{{Role: "user", Text: "saved question"}, {Role: "assistant", Text: "saved answer"}}
	for _, tc := range []struct {
		name string
		want string
	}{
		{name: "no checkpoint", want: "user:saved question|assistant:saved answer|user:" + earlierNote},
		{name: "checkpoint", want: "user:checkpoint question|assistant:checkpoint answer"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &session.Memory{}
			if tc.name == "checkpoint" {
				_, _ = store.Save(context.Background(), &session.State{SessionID: sessionID, Generation: 1, Seq: 3, Language: "en-IN",
					History: []llm.Message{{Role: llm.User, Text: "checkpoint question"}, {Role: llm.Assistant, Text: "checkpoint answer"}}}, time.Minute)
			}
			setup(t, func(d *Deps, p *Params) {
				d.Store = store
				p.Generation, p.CheckpointSeq, p.SaveText, p.Turns = 2, 3, true, turns
			})
			ctl := &fakeControl{}
			e := newEnv(t, nil, ctl, 20_000)
			ev, i := e.wait(0, 3*time.Second, typ("resumed"))
			e.quiet(i)
			if got := messages(e.llm.Requests()[0].Messages); got != tc.want || ev["fresh"] != false {
				t.Fatalf("fresh=%v history %q", ev["fresh"], got)
			}
			e.c.End("user_end")
			<-e.c.Done()
			if got := ctl.saved(); len(got) != 1 || got[0].Key != "g2-1" || got[0].Text != "Okay." {
				t.Fatalf("saved %+v", got)
			}
			if len(ctl.checkpoints) == 0 || ctl.checkpoints[0] <= 3 {
				t.Fatalf("checkpoint sequence went backwards: %v", ctl.checkpoints)
			}
		})
	}
}

type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

type scriptedLLM struct {
	llm.Mock
	stream func(emit func(llm.Event) error) error
}

func (s *scriptedLLM) Stream(_ context.Context, _ llm.Request, emit func(llm.Event) error) (llm.Usage, error) {
	return llm.Usage{}, s.stream(emit)
}

func TestConversationTextStaysOutOfTheNormalLog(t *testing.T) {
	const marker, noise = "SYNTHETICMARKER", "علامةسرية"
	var log, opted lockedBuffer
	ctx, cancel := context.WithCancel(context.Background())
	model := &scriptedLLM{stream: func(emit func(llm.Event) error) error {
		for range 3 {
			_ = emit(llm.Event{Text: marker + " is one full sentence. "})
		}
		time.Sleep(5 * time.Millisecond)
		cancel()
		return ctx.Err()
	}}
	c, _ := replyTestCall(t, &fakeControl{}, model, &log)
	c.d.Transcripts = slog.New(slog.NewJSONHandler(&opted, nil))
	c.d.Store = &session.Memory{}
	c.turn, c.turnEndAt, c.sealed = vad.NewTurn(vad.DefaultTurnConfig()), map[int]time.Time{}, true
	c.saver = &turnSaver{q: make(chan control.Turn, saveQueue)}

	c.modelReply(ctx, 1, []llm.Message{{Role: llm.User, Text: marker}}, nil, nil)
	c.say(context.Background(), 1, 9, marker+" is booked", sayModel)
	c.runTools(context.Background(), 1, nil, nil, []*llm.ToolCall{{Name: "navigate", Args: map[string]any{"destination": marker}}})
	c.finals = []string{noise}
	c.endTurn(time.Now(), "silence")
	c.finals, c.interim = nil, marker
	c.bargePending = true
	c.endTurn(time.Now(), "flush_timeout")
	if c.held != marker {
		t.Fatalf("held %q", c.held)
	}
	c.processTurn("and "+marker, time.Now())
	if len(c.history) != 1 || len(c.saver.q) != 1 {
		t.Fatalf("the answered words were not saved once: history %d, queued %d", len(c.history), len(c.saver.q))
	}
	c.cancelReply()

	for _, site := range []string{"sentence skipped", "output blocked", "tool call", "turn skipped", "final missing, used partial"} {
		if !strings.Contains(log.String(), site) {
			t.Errorf("%q was not exercised", site)
		}
	}
	if s := log.String(); strings.Contains(s, marker) || strings.Contains(s, noise) {
		t.Errorf("conversation text reached the normal log:\n%s", s)
	}
	if s := opted.String(); !strings.Contains(s, marker) || !strings.Contains(s, noise) {
		t.Error("opt-in transcript log lost the text")
	}
}
