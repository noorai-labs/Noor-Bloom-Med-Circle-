package tts

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Request shape per docs.cartesia.ai (Cartesia-Version 2026-08-14).
func TestCartesiaRequest(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer k" || r.Header.Get("Cartesia-Version") != "2026-08-14" {
			t.Errorf("headers: %v", r.Header)
		}
		_ = json.NewDecoder(r.Body).Decode(&got)
		_, _ = w.Write(make([]byte, FrameSamples*2+10))
	}))
	defer srv.Close()
	c := &Cartesia{Key: "k", Version: "2026-08-14", Emotion: "calm", Endpoint: srv.URL}
	frames := 0
	chars, err := c.Synthesize(context.Background(), Request{Text: "नमस्ते", Model: "sonic-3.6", Voice: "v1", Language: "hi-IN"},
		func([]int16) error { frames++; return nil })
	if err != nil || chars != 6 || frames != 2 {
		t.Fatalf("err=%v chars=%d frames=%d", err, chars, frames)
	}
	voice, _ := got["voice"].(map[string]any)
	gc, _ := got["generation_config"].(map[string]any)
	if got["model_id"] != "sonic-3.6" || got["language"] != "hi" || voice["id"] != "v1" || voice["mode"] != nil || gc["emotion"] != "calm" {
		t.Fatalf("body: %v", got)
	}
}
