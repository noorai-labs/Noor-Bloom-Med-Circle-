package pipeline

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
)

func TestSarvamPartialInterruptsBeforePause(t *testing.T) {
	testInterrupt = vad.InterruptConfig{MinWords: 3, Sensitivity: 4, HardWords: vad.DefaultHardWords}
	defer func() { testInterrupt = vad.InterruptConfig{} }()
	var streams atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.CloseNow()
		interrupting := streams.Add(1) > 1
		_ = wsjson.Write(r.Context(), conn, map[string]any{"event": "session.begin"})
		for {
			var msg struct{ Event string }
			if wsjson.Read(r.Context(), conn, &msg) != nil {
				return
			}
			switch {
			case msg.Event == "audio_input" && interrupting:
				_ = wsjson.Write(r.Context(), conn, map[string]any{"event": "transcript.partial", "utterance_idx": 0, "text": "I need another doctor"})
			case msg.Event == "speech_end" && !interrupting:
				_ = wsjson.Write(r.Context(), conn, map[string]any{"event": "transcript.final", "utterance_idx": 0, "text": "tell me a story"})
			}
		}
	}))
	defer server.Close()
	e := newEnv(t, nil, &fakeControl{}, 20_000)
	i := e.quiet(0)
	e.c.d.Providers.ASR["mock"] = &asr.Sarvam{Endpoint: "ws" + strings.TrimPrefix(server.URL, "http")}
	e.say(400 * time.Millisecond)
	_, i = e.wait(i, 5*time.Second, typ("segment_end"))
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); {
		e.audio(true, 100*time.Millisecond)
		for _, ev := range e.tr.snapshot()[i:] {
			if ev["type"] == "stop" {
				return
			}
		}
	}
	t.Fatal("partial text did not interrupt Bloom while the caller was still speaking")
}
