package tts

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

func mockFlux(t *testing.T, ctx context.Context, req Request, reply func(*websocket.Conn)) *Deepgram {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.URL.Path != "/v2/speak" || r.Header.Get("Authorization") != "Token fake" ||
			q.Get("model") != req.Voice || q.Get("encoding") != "linear16" || q.Get("sample_rate") != "48000" {
			t.Errorf("unexpected handshake %s", r.URL)
		}
		if strings.HasSuffix(req.Voice, "-hi") {
			if q.Get("expressivity") != "0" {
				t.Error("missing Hindi expressivity=0")
			}
		} else if q.Has("expressivity") {
			t.Error("unexpected expressivity")
		}
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer c.CloseNow()
		if err := wsjson.Write(ctx, c, map[string]string{"type": "Connected"}); err != nil {
			t.Error(err)
			return
		}
		for _, typ := range []string{"Speak", "Flush"} {
			var msg struct{ Type, Text string }
			if err := wsjson.Read(ctx, c, &msg); err != nil || msg.Type != typ || (typ == "Speak" && msg.Text != req.Text) {
				t.Errorf("expected %s, got %+v, %v", typ, msg, err)
				return
			}
		}
		reply(c)
	}))
	t.Cleanup(server.Close)
	return &Deepgram{Key: "fake", Endpoint: "ws" + strings.TrimPrefix(server.URL, "http") + "/v2/speak"}
}

func TestDeepgramFlux(t *testing.T) {
	for _, voice := range []string{"flux-nandini-en", "flux-shreya-hi", "flux-ajay-hi", "flux-manjunath-kn", "flux-kavya-ta", "flux-sravani-te"} {
		t.Run(voice, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			req := Request{Text: "Hello", Model: "flux", Voice: voice, Language: voice[len(voice)-2:] + "-IN"}
			d := mockFlux(t, ctx, req, func(c *websocket.Conn) {
				for _, typ := range []string{"Flushed", "SpeechStarted"} {
					if err := wsjson.Write(ctx, c, map[string]string{"type": typ}); err != nil {
						t.Error(err)
						return
					}
				}
				pcm := make([]byte, FrameSamples*2+2)
				pcm[0], pcm[1], pcm[len(pcm)-2] = 254, 255, 7
				for _, data := range [][]byte{pcm[:1], pcm[1:]} {
					if err := c.Write(ctx, websocket.MessageBinary, data); err != nil {
						t.Error(err)
						return
					}
				}
				if err := c.Write(ctx, websocket.MessageText, []byte(`{"type":"SpeechMetadata","billable_character_count":4}`)); err != nil {
					t.Error(err)
				}
			})
			var frames [][]int16
			n, err := d.Synthesize(ctx, req, func(f []int16) error {
				frames = append(frames, f)
				return nil
			})
			if err != nil || n != 4 || len(frames) != 2 || len(frames[0]) != FrameSamples || len(frames[1]) != FrameSamples ||
				frames[0][0] != -2 || frames[1][0] != 7 || frames[1][1] != 0 {
				t.Fatalf("chars=%d frames=%d err=%v", n, len(frames), err)
			}
		})
	}
}

func TestDeepgramFailures(t *testing.T) {
	for _, mode := range []string{"partial", "cancel", "odd", "empty", "disconnect"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			req := Request{Text: "OK", Model: "flux", Voice: "flux-shreya-hi", Language: "hi-IN"}
			d := mockFlux(t, ctx, req, func(c *websocket.Conn) {
				switch mode {
				case "partial", "cancel":
					if err := c.Write(ctx, websocket.MessageBinary, make([]byte, FrameSamples*2)); err != nil {
						t.Error(err)
						return
					}
					if mode == "cancel" {
						_, _, _ = c.Read(ctx)
						return
					}
					_ = wsjson.Write(ctx, c, map[string]string{"type": "Error"})
				case "odd", "empty":
					if mode == "odd" {
						_ = c.Write(ctx, websocket.MessageBinary, []byte{1})
					}
					_ = wsjson.Write(ctx, c, map[string]string{"type": "SpeechMetadata"})
				}
			})
			_, err := d.Synthesize(ctx, req, func([]int16) error {
				if mode == "cancel" {
					cancel()
				}
				return nil
			})
			var pe *providers.Error
			if !errors.As(err, &pe) || pe.Partial != (mode == "partial" || mode == "cancel") ||
				(mode == "cancel" && pe.Kind != providers.Canceled) {
				t.Fatalf("unexpected error %v", err)
			}
		})
	}
}

func TestDeepgramRejectsInvalidRoute(t *testing.T) {
	d := Deepgram{Endpoint: "://invalid"}
	for _, req := range []Request{
		{Model: "flux", Language: "hi-IN", Voice: "flux-sravani-te"},
		{Model: "flux", Language: "fr-IN", Voice: "flux-test-fr"},
		{Model: "flux", Language: "hi-IN", Voice: "shreya"},
		{Model: "other", Language: "hi-IN", Voice: "flux-shreya-hi"},
	} {
		err := d.Probe(context.Background(), req.Model, req.Voice, req.Language)
		var pe *providers.Error
		if !errors.As(err, &pe) || pe.Kind != providers.BadRequest {
			t.Errorf("%+v: %v", req, err)
		}
	}
}
