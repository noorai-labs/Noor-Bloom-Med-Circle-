package pipeline

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
)

func replyTestCall(t *testing.T, ctl control.API, model llm.Provider, log io.Writer) (*Call, *tts.Mock) {
	t.Helper()
	voice := &tts.Mock{FirstAudio: 15 * time.Millisecond}
	c := &Call{
		ctx: context.Background(), p: Params{Routes: routes(t, 0), SessionID: sessionID},
		t: &fakeTransport{}, out: newPump(nil, nil, nil), replyIn: make(chan replyMsg, 16),
		d: Deps{
			Control: ctl, Router: router.New(), Metrics: observability.NewMetrics(),
			Log: slog.New(slog.NewTextHandler(log, nil)),
			Providers: Providers{
				LLM: map[string]llm.Provider{"mock": model},
				TTS: map[string]tts.Provider{"mock": voice},
			},
		},
	}
	lang := "en-IN"
	c.language.Store(&lang)
	return c, voice
}

type timedReplyModel struct{ llm.Mock }

func (*timedReplyModel) Stream(_ context.Context, _ llm.Request, emit func(llm.Event) error) (llm.Usage, error) {
	time.Sleep(10 * time.Millisecond)
	if err := emit(llm.Event{Text: "How can "}); err != nil {
		return llm.Usage{}, err
	}
	time.Sleep(20 * time.Millisecond)
	if err := emit(llm.Event{Text: "I help?"}); err != nil {
		return llm.Usage{}, err
	}
	time.Sleep(time.Second)
	return llm.Usage{InputTokens: 10, OutputTokens: 6}, emit(llm.Event{Text: "Let me know"})
}

func TestReplyLatencyFirstFrameBeforeStreamEnd(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var log bytes.Buffer
		ctl := &fakeControl{delay: 50 * time.Millisecond}
		c, voice := replyTestCall(t, ctl, &timedReplyModel{}, &log)
		start := time.Now()
		go c.modelReply(c.ctx, 1, nil, nil, nil)
		frame := <-c.out.q
		// Three concurrent holds, two model deltas, then the first TTS frame.
		if elapsed := time.Since(start); elapsed != 95*time.Millisecond || len(frame.pcm) == 0 {
			t.Fatalf("first PCM after %v, want 50 + 30 + 15 ms", elapsed)
		}
		synctest.Wait()
		if len(voice.Texts) != 1 || voice.Texts[0] != "How can I help?" || ctl.settles != 0 {
			t.Fatalf("premature split or settlement: %v, %d", voice.Texts, ctl.settles)
		}
		time.Sleep(2 * time.Second)
		synctest.Wait()
		if len(voice.Texts) != 2 || voice.Texts[1] != "Let me know" || ctl.reserves != 3 || ctl.settles != 3 {
			t.Fatalf("speech %v, reservations %d, settlements %d", voice.Texts, ctl.reserves, ctl.settles)
		}
		if !strings.Contains(log.String(), "reserve_ms=50 first_sentence_ms=30") {
			t.Fatalf("missing latency breakdown: %s", log.String())
		}
	})
}

type delayedTTSControl struct{ fakeControl }

func (f *delayedTTSControl) Reserve(ctx context.Context, r control.Reservation) error {
	if r.Stage == "tts" {
		time.Sleep(100 * time.Millisecond)
		return &control.Error{Status: 402, Reason: "budget"}
	}
	return f.fakeControl.Reserve(ctx, r)
}

func TestReplyLatencyFailedPrefetchWithBlockedOutput(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctl := &delayedTTSControl{}
		c, voice := replyTestCall(t, ctl, unsafeLLM{}, io.Discard)
		c.modelReply(c.ctx, 1, nil, nil, nil)
		synctest.Wait()
		if len(voice.Texts) != 0 || ctl.settles != 2 {
			t.Fatalf("blocked output reached TTS or incorrect settlement count: %v, %d", voice.Texts, ctl.settles)
		}
	})
}

func TestReplyLatencyCompoundLanguageRequestKeepsFollowUp(t *testing.T) {
	model := &llm.Mock{}
	c, voice := replyTestCall(t, &fakeControl{}, model, io.Discard)
	history := []llm.Message{{Role: llm.User, Text: "Reply in Hindi and tell me what you can do."}}
	c.modelReply(c.ctx, 1, history, nil, nil)
	reqs := model.Requests()
	if len(reqs) != 2 || len(reqs[1].Messages) != 3 || c.lang() != "hi-IN" {
		t.Fatalf("expected a follow-up in Hindi, got %d rounds and %s", len(reqs), c.lang())
	}
	result := reqs[1].Messages[2].ToolResult
	if result == nil || result.Name != "switch_language" || len(voice.Texts) != 1 || voice.Texts[0] != "Done." {
		t.Fatalf("missing tool result or follow-up speech: %v, %v", result, voice.Texts)
	}
}
