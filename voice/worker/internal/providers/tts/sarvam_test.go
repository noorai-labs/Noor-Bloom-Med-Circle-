package tts

import (
	"context"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

func TestSarvamStreaming(t *testing.T) {
	const sharedPersona = "aditya_hi_conversational"
	for _, tc := range []struct {
		name, language, voice, text string
		kind                        providers.Kind
		frames                      int
	}{
		{"english", "en-IN", "simran_en_customer", "Hello", providers.Unknown, 2},
		{"hindi", "hi-IN", "aparna_hi_customer", "नमस्ते", providers.Unknown, 2},
		{"telugu", "te-IN", "kavitha_te_conversation", "తెలుగు", providers.Unknown, 2},
		{"kannada", "kn-IN", "chaitra_kn_conversation", "ನಮಸ್ಕಾರ", providers.Unknown, 2},
		{"tamil", "ta-IN", "gokul_ta_narration", "வணக்கம்", providers.Unknown, 2},
		{"shared-persona/en-IN", "en-IN", sharedPersona, "Hello", providers.Unknown, 2},
		{"shared-persona/hi-IN", "hi-IN", sharedPersona, "नमस्ते", providers.Unknown, 2},
		{"shared-persona/te-IN", "te-IN", sharedPersona, "తెలుగు", providers.Unknown, 2},
		{"shared-persona/kn-IN", "kn-IN", sharedPersona, "ನಮಸ್ಕಾರ", providers.Unknown, 2},
		{"shared-persona/ta-IN", "ta-IN", sharedPersona, "வணக்கம்", providers.Unknown, 2},
		{"partial", "te-IN", "kavitha_te_conversation", "తెలుగు", providers.Server, 1},
		{"empty", "en-IN", "simran_en_customer", "Hello", providers.Server, 0},
		{"truncated", "en-IN", "simran_en_customer", "Hello", providers.Server, 0},
		{"malformed-audio", "en-IN", "simran_en_customer", "Hello", providers.Server, 0},
		{"disconnect", "en-IN", "simran_en_customer", "Hello", providers.Server, 0},
		{"idle", "en-IN", "simran_en_customer", "Hello", providers.Timeout, 0},
		{"emit-error", "en-IN", "simran_en_customer", "Hello", providers.Unknown, 1},
		{"legacy-speaker", "en-IN", "shubh", "Hello", providers.BadRequest, 0},
		{"wrong-case", "en-IN", "Simran_en_customer", "Hello", providers.BadRequest, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			firstFrame := make(chan struct{})
			srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				q := r.URL.Query()
				if r.URL.Path != "/text-to-speech/ws" || q.Get("model") != "bulbul:v4-flash" || q.Get("send_completion_event") != "true" || r.Header.Get("Api-Subscription-Key") != "fake" {
					t.Error("invalid handshake")
				}
				conn, err := websocket.Accept(w, r, nil)
				if err != nil {
					t.Error(err)
					return
				}
				defer conn.CloseNow()
				for _, kind := range []string{"config", "text", "flush"} {
					var m struct {
						Type string
						Data map[string]any
					}
					if err := wsjson.Read(ctx, conn, &m); err != nil || m.Type != kind {
						t.Errorf("expected %s: %v", kind, err)
						return
					}
					if kind == "config" && (m.Data["speaker"] != tc.voice || m.Data["language_code"] != tc.language ||
						m.Data["speech_sample_rate"] != float64(24000) || m.Data["output_audio_codec"] != "linear16" ||
						m.Data["pace"] != 1.05 || m.Data["loudness"] != 1.2) {
						t.Errorf("invalid speech settings: %v", m.Data)
					}
					if kind == "config" {
						if _, ok := m.Data["model"]; ok {
							t.Error("model belongs in the handshake query")
						}
					}
					if kind == "text" && m.Data["text"] != tc.text {
						t.Error("wrong text")
					}
					if kind == "flush" && m.Data != nil {
						t.Error("unexpected flush data")
					}
				}
				write := func(kind string, data map[string]any) {
					if err := wsjson.Write(ctx, conn, map[string]any{"type": kind, "data": data}); err != nil {
						t.Error(err)
					}
				}
				if tc.frames > 0 || tc.name == "truncated" {
					pcm := make([]byte, FrameSamples+2)
					pcm[0], pcm[2], pcm[FrameSamples] = 4, 8, 10
					pcm[FrameSamples-4] = 12
					write("audio", map[string]any{"audio": pcm[:1], "content_type": "audio/pcm"})
					if tc.name != "truncated" {
						write("audio", map[string]any{"audio": pcm[1 : FrameSamples-1], "content_type": "audio/pcm"})
						write("audio", map[string]any{"audio": pcm[FrameSamples-1:], "content_type": "audio/pcm"})
					}
				}
				if tc.name == "english" {
					select {
					case <-firstFrame:
					case <-ctx.Done():
						t.Error("first 20 ms frame needed more than one sample of lookahead")
						return
					}
				}
				switch tc.name {
				case "disconnect":
					return
				case "partial":
					write("error", map[string]any{"code": 500, "message": "synthesis failed"})
				case "idle":
					write("error", map[string]any{"code": 408, "message": "idle timeout"})
				case "malformed-audio":
					write("audio", map[string]any{"audio": "invalid base64!", "content_type": "audio/pcm"})
				case "legacy-speaker", "wrong-case":
					write("error", map[string]any{"code": 422, "message": "invalid speaker"})
				case "emit-error":
					// Wait for the client to close after its callback fails.
				default:
					write("event", map[string]any{"event_type": "final"})
				}
				_, _, _ = conn.Read(ctx)
			}))
			defer srv.Close()
			provider := Sarvam{
				Key:       "fake",
				Endpoint:  "wss" + strings.TrimPrefix(srv.URL, "https") + "/text-to-speech/ws",
				transport: srv.Client().Transport,
			}
			var frames [][]int16
			emitErr := errors.New("audio sink failed")
			chars, err := provider.Synthesize(ctx, Request{Language: tc.language, Voice: tc.voice, Model: "bulbul:v4-flash", Text: tc.text}, func(frame []int16) error {
				if len(frame) != FrameSamples {
					t.Fatal(len(frame))
				}
				frames = append(frames, frame)
				if len(frames) == 1 {
					close(firstFrame)
				}
				if tc.name == "emit-error" {
					return emitErr
				}
				return nil
			})
			if chars != int64(len([]rune(tc.text))) || len(frames) != tc.frames {
				t.Fatalf("got %d characters, %d frames, error %v", chars, len(frames), err)
			}
			if tc.name == "emit-error" {
				if !errors.Is(err, emitErr) {
					t.Fatalf("expected emit error, got %v", err)
				}
				return
			}
			if tc.kind != providers.Unknown {
				if providers.KindOf(err) != tc.kind || providers.IsPartial(err) != (tc.frames > 0) {
					t.Fatalf("expected %s error, got %v (partial=%t)", tc.kind, err, providers.IsPartial(err))
				}
				return
			}
			if err != nil || frames[0][2] != 6 || frames[0][FrameSamples-2] != 6 ||
				frames[1][0] != 4 || frames[1][1] != 10 || frames[1][2] != 0 {
				t.Fatalf("audio conversion failed across split samples and the final padded frame: %v", err)
			}
		})
	}
}

func TestSarvamMidpointResponse(t *testing.T) {
	for _, tc := range []struct {
		hz   float64
		want float64
	}{
		{4000, 0.98714},
		{8000, 0.84375},
	} {
		const amplitude = 12000
		step := 2 * math.Pi * tc.hz / 24000
		sample := func(i int) int16 {
			return int16(math.Round(amplitude * math.Cos(step*float64(i))))
		}
		var input, cubic, linear float64
		for i := 0; i < 24; i++ {
			left, right := sample(i), sample(i+1)
			midPhase := math.Cos(step * (float64(i) + 0.5))
			input += float64(left) * math.Cos(step*float64(i))
			cubic += float64(sarvamMidpoint(sample(i-1), left, right, sample(i+2))) * midPhase
			linear += float64((int32(left)+int32(right))/2) * midPhase
		}
		gain, oldGain := (input+cubic)/(24*amplitude), (input+linear)/(24*amplitude)
		if math.Abs(gain-tc.want) > 0.001 || gain < oldGain+0.03 {
			t.Errorf("%.0f Hz gain: cubic %.5f, linear %.5f, want %.5f", tc.hz, gain, oldGain, tc.want)
		}
	}

	for _, tc := range []struct {
		before, center int16
	}{
		{-32768, 32000},
		{32767, -32000},
		{32767, 32767},
		{-32768, -32768},
	} {
		if got := sarvamMidpoint(tc.before, tc.center, tc.center, tc.before); got != tc.center {
			t.Errorf("midpoint of %d, %d, %d, %d = %d, want %d",
				tc.before, tc.center, tc.center, tc.before, got, tc.center)
		}
	}
}

func TestSarvamRequestValidation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("invalid request reached the server")
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	provider := Sarvam{Endpoint: srv.URL}
	for _, tc := range []struct{ model, voice string }{
		{"", "simran_en_customer"},
		{"bulbul:v3", "simran_en_customer"},
		{"bulbul:v4", "simran_en_customer"},
		{"bulbul:v4-flash", ""},
	} {
		err := provider.Probe(context.Background(), tc.model, tc.voice, "en-IN")
		if providers.KindOf(err) != providers.BadRequest {
			t.Errorf("model %q, voice %q: expected bad request, got %v", tc.model, tc.voice, err)
		}
	}
}

func TestSarvamHandshakeError(t *testing.T) {
	for _, tc := range []struct {
		status int
		kind   providers.Kind
		wait   time.Duration
	}{
		{http.StatusForbidden, providers.Auth, 0},
		{http.StatusTooManyRequests, providers.RateLimited, 2 * time.Second},
	} {
		t.Run(tc.kind.String(), func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.wait > 0 {
					w.Header().Set("Retry-After", "2")
				}
				w.WriteHeader(tc.status)
			}))
			defer srv.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			provider := Sarvam{Endpoint: srv.URL}
			err := provider.Probe(ctx, "bulbul:v4-flash", "simran_en_customer", "en-IN")
			var pe *providers.Error
			if !errors.As(err, &pe) || pe.Kind != tc.kind || pe.RetryAfter != tc.wait || pe.Partial {
				t.Fatalf("unexpected handshake error: %+v", err)
			}
		})
	}
}
