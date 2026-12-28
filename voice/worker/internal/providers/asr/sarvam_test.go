package asr

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

type sarvamPeer struct {
	t     *testing.T
	ctx   context.Context
	conn  *websocket.Conn
	query url.Values
}

func (p *sarvamPeer) expect(events ...string) (audio []byte) {
	for _, want := range events {
		var msg struct {
			Event string
			Audio []byte
		}
		if err := wsjson.Read(p.ctx, p.conn, &msg); err != nil || msg.Event != want {
			p.t.Errorf("expected %s, got %q: %v", want, msg.Event, err)
		}
		audio = msg.Audio
	}
	return audio
}

func (p *sarvamPeer) send(frames ...string) {
	for _, frame := range frames {
		if err := p.conn.Write(p.ctx, websocket.MessageText, []byte(frame)); err != nil {
			p.t.Error(err)
		}
	}
}

const sarvamBegin = `{"event":"session.begin","request_id":"r","config":{"sample_rate":16000}}`

func sarvamServer(t *testing.T, serve func(*sarvamPeer)) (context.Context, *Sarvam) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Api-Subscription-Key") != "fake" {
			t.Error("missing key header")
		}
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.CloseNow()
		serve(&sarvamPeer{t: t, ctx: ctx, conn: conn, query: r.URL.Query()})
	}))
	t.Cleanup(server.Close)
	return ctx, &Sarvam{Key: "fake", Endpoint: "ws" + strings.TrimPrefix(server.URL, "http")}
}

func expectResult(t *testing.T, ctx context.Context, s Stream, want Result) {
	t.Helper()
	select {
	case got, ok := <-s.Results():
		if !ok || got != want {
			t.Fatalf("got %+v, open=%t, want %+v", got, ok, want)
		}
	case <-ctx.Done():
		t.Fatalf("timed out waiting for %+v", want)
	}
}

func TestSarvamHandshake(t *testing.T) {
	for _, tc := range []struct {
		language, model, wantLanguage, wantModel string
		auto                                     bool
	}{
		{"hi", "", "auto", "saaras:v4", true},
		{"", "saaras:v4", "auto", "saaras:v4", false},
		{"hi", "saaras:v3", "hi-IN", "saaras:v3-realtime", false},
	} {
		queries := make(chan url.Values, 1)
		ctx, p := sarvamServer(t, func(peer *sarvamPeer) {
			queries <- peer.query
			peer.send(sarvamBegin)
			_, _, _ = peer.conn.Read(peer.ctx)
		})
		p.AutoDetect = tc.auto
		if err := p.Probe(ctx, tc.language, tc.model); err != nil {
			t.Fatal(err)
		}
		want := url.Values{"model": {tc.wantModel}, "language_code": {tc.wantLanguage}, "mode": {"transcribe"}, "endpointing": {"manual"},
			"encoding": {"linear16"}, "sample_rate": {"16000"}, "stream_type": {"fast"}}
		if got := <-queries; got.Encode() != want.Encode() {
			t.Errorf("handshake %v, want %v", got, want)
		}
	}
}

func TestSarvamStream(t *testing.T) {
	ctx, p := sarvamServer(t, func(peer *sarvamPeer) {
		peer.send(sarvamBegin)
		if audio := peer.expect("speech_start", "audio_input"); len(audio) != 640 || audio[0] != 127 {
			t.Error("invalid audio frame")
		}
		peer.send(
			`{"event":"error","code":"chunk_too_large","is_fatal":false,"message":"private details"}`,
			`{"event":"transcript.partial","utterance_idx":0,"text":""}`,
			`{"event":"transcript.partial","utterance_idx":0,"text":"नम"}`,
		)
		peer.expect("audio_input", "speech_end")
		peer.send(
			`{"event":"transcript.final","utterance_idx":0,"text":"नमस्ते"}`,
			`{"event":"error","code":"rate_limited","is_fatal":true,"status_code":429,"message":"private details"}`,
		)
		_ = peer.conn.Close(websocket.StatusUnsupportedData, "private details")
	})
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
	expectResult(t, ctx, s, Result{Text: "नम"})
	if err := errors.Join(s.Send(pcm), s.Finalize()); err != nil {
		t.Fatal(err)
	}
	expectResult(t, ctx, s, Result{Text: "नमस्ते", Final: true})
	if _, ok := <-s.Results(); ok {
		t.Fatal("expected closed results")
	}
	if err := s.Send(pcm); providers.KindOf(err) != providers.RateLimited {
		t.Fatalf("send after a fatal error returned %v", err)
	}
	ms, err := s.Close()
	if ms != 40 || providers.KindOf(err) != providers.RateLimited || strings.Contains(err.Error(), "private details") {
		t.Fatalf("close returned %d, %v", ms, err)
	}
}

func TestSarvamResumeAfterFinalize(t *testing.T) {
	for _, tc := range []struct {
		name   string
		late   bool
		second string
		want   []Result
	}{
		{"final before resume", false, "tomorrow", []Result{{"book a doctor", true}, {"tom", false}, {"tomorrow", true}}},
		{"final after second finalize", true, "tomorrow", []Result{{"tom", false}, {"book a doctor", false}, {"book a doctor tomorrow", true}}},
		{"late final then silence", true, "", []Result{{"tom", false}, {"book a doctor", false}, {"book a doctor", true}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			first := `{"event":"transcript.final","utterance_idx":0,"text":"book a doctor"}`
			ctx, p := sarvamServer(t, func(peer *sarvamPeer) {
				peer.send(sarvamBegin)
				peer.expect("speech_start", "audio_input", "speech_end")
				if !tc.late {
					peer.send(first)
				}
				peer.expect("speech_start", "audio_input")
				peer.send(`{"event":"transcript.partial","utterance_idx":1,"text":"tom"}`)
				peer.expect("speech_end")
				if tc.late {
					peer.send(first)
				}
				peer.send(`{"event":"transcript.final","utterance_idx":1,"text":"` + tc.second + `"}`)
				_, _, _ = peer.conn.Read(peer.ctx)
			})
			s, err := p.Open(ctx, "en-IN", "")
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			if err := errors.Join(s.Send(make([]byte, 640)), s.Finalize()); err != nil {
				t.Fatal(err)
			}
			want := tc.want
			if !tc.late {
				expectResult(t, ctx, s, want[0])
				want = want[1:]
			}
			if err := s.Send(make([]byte, 640)); err != nil {
				t.Fatal(err)
			}
			expectResult(t, ctx, s, want[0])
			if err := s.Finalize(); err != nil {
				t.Fatal(err)
			}
			for _, r := range want[1:] {
				expectResult(t, ctx, s, r)
			}
		})
	}
}

func TestSarvamRejectedOpen(t *testing.T) {
	for _, tc := range []struct {
		name  string
		frame string
		kind  providers.Kind
	}{
		{"auth", `{"event":"error","code":"invalid_subscription_key","is_fatal":true,"status_code":401,"message":"private details"}`, providers.Auth},
		{"rate limit", `{"event":"error","code":"rate_limited","is_fatal":true,"status_code":429,"message":"private details"}`, providers.RateLimited},
		{"close only", "", providers.Server},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, p := sarvamServer(t, func(peer *sarvamPeer) {
				if tc.frame != "" {
					peer.send(tc.frame)
				}
				_ = peer.conn.Close(websocket.StatusUnsupportedData, "private details")
			})
			err := p.Probe(ctx, "en-IN", "")
			if providers.KindOf(err) != tc.kind || strings.Contains(err.Error(), "private details") {
				t.Fatalf("expected %s, got %v", tc.kind, err)
			}
		})
	}
}

func TestSarvamOpenTimesOutWithoutSession(t *testing.T) {
	ctx, p := sarvamServer(t, func(peer *sarvamPeer) { _, _, _ = peer.conn.Read(peer.ctx) })
	if _, err := OpenWithTimeout(ctx, p, "en-IN", "", 100*time.Millisecond); providers.KindOf(err) != providers.Timeout {
		t.Fatalf("expected timeout, got %v", err)
	}
}

func TestSarvamProbeAuth(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer server.Close()
	p := Sarvam{Endpoint: "ws" + strings.TrimPrefix(server.URL, "http")}
	err := p.Probe(context.Background(), "en-IN", "saaras:v4")
	var pe *providers.Error
	if !errors.As(err, &pe) || pe.Kind != providers.Auth {
		t.Fatalf("expected auth error, got %v", err)
	}
}
