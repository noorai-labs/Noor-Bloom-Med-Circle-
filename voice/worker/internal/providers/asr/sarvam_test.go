package asr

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

func TestSarvamStream(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.Header.Get("Api-Subscription-Key") != "fake" || q.Get("model") != "saaras:v3" ||
			q.Get("language-code") != "unknown" || q.Get("mode") != "transcribe" ||
			q.Get("input_audio_codec") != "pcm_s16le" || q.Get("sample_rate") != "16000" || q.Get("flush_signal") != "true" {
			t.Error("unexpected handshake")
		}
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer c.CloseNow()
		var msg struct {
			Audio struct {
				Data       []byte
				Encoding   string
				SampleRate string `json:"sample_rate"`
			}
		}
		if err := wsjson.Read(ctx, c, &msg); err != nil || len(msg.Audio.Data) != 640 ||
			msg.Audio.Data[0] != 127 || msg.Audio.Encoding != "audio/wav" || msg.Audio.SampleRate != "16000" {
			t.Errorf("invalid audio frame: %v", err)
			return
		}
		var flush struct{ Type string }
		if err := wsjson.Read(ctx, c, &flush); err != nil || flush.Type != "flush" {
			t.Errorf("invalid flush: %v", err)
			return
		}
		for _, frame := range []string{
			`{"type":"events","data":{"signal_type":"START_SPEECH"}}`,
			`{"type":"data","data":{"transcript":"नमस्ते"}}`,
			`{"type":"error","data":{"message":"private details"}}`,
		} {
			if err := c.Write(ctx, websocket.MessageText, []byte(frame)); err != nil {
				t.Error(err)
				return
			}
		}
		_, _, _ = c.Read(ctx)
	}))
	defer server.Close()
	p := Sarvam{Key: "fake", Endpoint: "ws" + strings.TrimPrefix(server.URL, "http"), AutoDetect: true}
	s, err := p.Open(ctx, "hi", "")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	pcm := make([]byte, 640)
	pcm[0] = 127
	if err := s.Send(pcm); err != nil {
		t.Fatal(err)
	}
	if err := s.Finalize(); err != nil {
		t.Fatal(err)
	}
	if got := <-s.Results(); got != (Result{Text: "नमस्ते", Final: true}) {
		t.Fatalf("unexpected result %+v", got)
	}
	if _, ok := <-s.Results(); ok {
		t.Fatal("expected closed results")
	}
	ms, err := s.Close()
	if ms != 20 || err == nil || strings.Contains(err.Error(), "private details") {
		t.Fatalf("close returned %d, %v", ms, err)
	}
}

func TestSarvamProbeAuth(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer server.Close()
	p := Sarvam{Endpoint: "ws" + strings.TrimPrefix(server.URL, "http")}
	err := p.Probe(context.Background(), "en-IN", "saaras:v3")
	var pe *providers.Error
	if !errors.As(err, &pe) || pe.Kind != providers.Auth {
		t.Fatalf("expected auth error, got %v", err)
	}
}
