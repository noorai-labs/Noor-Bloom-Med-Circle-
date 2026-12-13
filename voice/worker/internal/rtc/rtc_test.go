package rtc

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/audio"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/pipeline"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/session"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
	"github.com/pion/webrtc/v4"
)

// Fake codec: not Opus, just enough bytes for the RTP path. Both ends are ours.
type fakeDec struct{}
type fakeEnc struct{}

func (fakeDec) Decode(p []byte, pcm []int16) (int, error) {
	return copy(pcm, make([]int16, audio.InFrame)), nil
}
func (fakeEnc) Encode(pcm []int16, out []byte) (int, error) { return copy(out, make([]byte, 40)), nil }

var fakeCodec = Codec{
	NewDecoder: func() (audio.Decoder, error) { return fakeDec{}, nil },
	NewEncoder: func() (audio.Encoder, error) { return fakeEnc{}, nil },
}

const routeJSON = `{"routes":{"en-IN":{"asr":[{"provider":"mock","model":"m","enabled":true}],"llm":[{"provider":"mock","model":"m","enabled":true}],"tts":[{"provider":"mock","model":"m","enabled":true}]}},
"policy":{"asr":{"timeoutMs":2000,"maxRetries":1,"breakerFailures":3,"breakerCooldownMs":5000},"llm":{"timeoutMs":2000,"maxRetries":1,"breakerFailures":3,"breakerCooldownMs":5000},"tts":{"timeoutMs":2000,"maxRetries":1,"breakerFailures":3,"breakerCooldownMs":5000}}}`

type fakeControl struct {
	mu       sync.Mutex
	redeems  int
	releases int
	ends     int
}

func (f *fakeControl) Heartbeat(context.Context, control.Heartbeat) (control.HeartbeatReply, error) {
	return control.HeartbeatReply{}, nil
}
func (f *fakeControl) Redeem(_ context.Context, ticket string) (*control.Redemption, error) {
	f.mu.Lock()
	f.redeems++
	f.mu.Unlock()
	now := time.Now()
	return &control.Redemption{
		Grant: "grant", SessionID: "vs_testsession_000000", Generation: 1, Language: "en-IN",
		DeadlineMs: now.Add(10 * time.Minute).UnixMilli(), LeaseExpiresMs: now.Add(20 * time.Second).UnixMilli(),
		RouteVersion: 1, RouteConfig: json.RawMessage(routeJSON),
		Limits: control.Limits{LeaseTTLMs: 20000, IdleTimeoutMs: 60000, MaxSessionMs: 600000},
	}, nil
}
func (f *fakeControl) Renew(context.Context, string, int) (*control.Lease, error) {
	return &control.Lease{LeaseExpiresMs: time.Now().Add(20 * time.Second).UnixMilli()}, nil
}
func (f *fakeControl) Release(context.Context, string, int) error {
	f.mu.Lock()
	f.releases++
	f.mu.Unlock()
	return nil
}
func (f *fakeControl) End(context.Context, string, int, string) error {
	f.mu.Lock()
	f.ends++
	f.mu.Unlock()
	return nil
}
func (f *fakeControl) Checkpoint(context.Context, string, int, int) error { return nil }
func (f *fakeControl) Reserve(context.Context, control.Reservation) error { return nil }
func (f *fakeControl) Settle(context.Context, control.Settlement) error   { return nil }
func (f *fakeControl) Tool(context.Context, string, string, string, int, map[string]any, any) error {
	return &control.Error{Status: 503}
}
func (f *fakeControl) counts() (int, int, int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.redeems, f.releases, f.ends
}

func ticket(t *testing.T, priv ed25519.PrivateKey, wid string, exp time.Time) string {
	t.Helper()
	body, _ := json.Marshal(control.Ticket{Aud: "bloom-voice-worker", SID: "vs_testsession_000000", Gen: 1, WID: wid, UID: "u", Space: "s", Lang: "en-IN", Nonce: "n", Exp: exp.UnixMilli()})
	b := base64.RawURLEncoding.EncodeToString(body)
	return b + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(priv, []byte(b)))
}

func newServer(t *testing.T, maxCalls int) (*Server, *fakeControl, ed25519.PrivateKey, string) {
	t.Helper()
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	der, _ := x509.MarshalPKIXPublicKey(pub)
	fc := &fakeControl{}
	m := observability.NewMetrics()
	log := observability.NewLogger(io.Discard)
	s := &Server{
		WorkerID: "mum-1", TicketKey: der, Control: fc, Codec: fakeCodec, MaxCalls: maxCalls, Metrics: m, Log: log,
		Implemented: map[string]map[string]bool{router.ASR: {"mock": true}, router.LLM: {"mock": true}, router.TTS: {"mock": true}},
		Deps: pipeline.Deps{
			Control: fc, Router: router.New(), VAD: vad.Energy{Threshold: 0.02}, Store: &session.Memory{}, Metrics: m, Log: log, Turn: vad.DefaultTurnConfig(),
			Providers: pipeline.Providers{
				ASR: map[string]asr.Provider{"mock": &asr.Mock{}},
				LLM: map[string]llm.Provider{"mock": &llm.Mock{}},
				TTS: map[string]tts.Provider{"mock": &tts.Mock{}},
			},
		},
	}
	hs := httptest.NewServer(s)
	t.Cleanup(hs.Close)
	return s, fc, priv, "ws" + strings.TrimPrefix(hs.URL, "http") + "/w/mum-1/rtc"
}

func dial(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ws.CloseNow() })
	return ws
}

func send(t *testing.T, ws *websocket.Conn, m sigMsg) {
	b, _ := json.Marshal(m)
	if err := ws.Write(context.Background(), websocket.MessageText, b); err != nil {
		t.Fatal(err)
	}
}

func recv(t *testing.T, ws *websocket.Conn) sigMsg {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, data, err := ws.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var m sigMsg
	_ = json.Unmarshal(data, &m)
	return m
}

func TestAuthMustComeFirst(t *testing.T) {
	_, fc, _, url := newServer(t, 2)
	ws := dial(t, url)
	send(t, ws, sigMsg{Type: "offer", SDP: "v=0"})
	if m := recv(t, ws); m.Error != "auth_required" {
		t.Fatalf("got %+v", m)
	}
	if r, _, _ := fc.counts(); r != 0 {
		t.Fatal("redeemed without auth")
	}
}

func TestBadTicketRejectedBeforeMedia(t *testing.T) {
	_, fc, _, url := newServer(t, 2)
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	for _, tk := range []string{ticket(t, other, "mum-1", time.Now().Add(time.Minute)), "garbage"} {
		ws := dial(t, url)
		send(t, ws, sigMsg{Type: "auth", Ticket: tk})
		if m := recv(t, ws); m.Error != "ticket_rejected" {
			t.Fatalf("got %+v", m)
		}
	}
	if r, _, _ := fc.counts(); r != 0 {
		t.Fatal("control plane contacted for a forged ticket")
	}
}

func TestExpiredAndWrongWorkerTickets(t *testing.T) {
	_, _, priv, url := newServer(t, 2)
	for _, tk := range []string{ticket(t, priv, "mum-1", time.Now().Add(-time.Second)), ticket(t, priv, "mum-2", time.Now().Add(time.Minute))} {
		ws := dial(t, url)
		send(t, ws, sigMsg{Type: "auth", Ticket: tk})
		if m := recv(t, ws); m.Error != "ticket_rejected" {
			t.Fatalf("got %+v", m)
		}
	}
}

func TestBusyWhenFullOrDraining(t *testing.T) {
	s, _, priv, url := newServer(t, 0)
	ws := dial(t, url)
	send(t, ws, sigMsg{Type: "auth", Ticket: ticket(t, priv, "mum-1", time.Now().Add(time.Minute))})
	if m := recv(t, ws); m.Error != "busy" {
		t.Fatalf("got %+v", m)
	}
	s.MaxCalls = 5
	s.Drain()
	ws = dial(t, url)
	send(t, ws, sigMsg{Type: "auth", Ticket: ticket(t, priv, "mum-1", time.Now().Add(time.Minute))})
	if m := recv(t, ws); m.Error != "busy" {
		t.Fatalf("draining: got %+v", m)
	}
}

// Full lifecycle: auth, SDP and ICE, data channel events, then the peer goes away.
func TestCallLifecycle(t *testing.T) {
	s, fc, priv, url := newServer(t, 2)
	ws := dial(t, url)
	send(t, ws, sigMsg{Type: "auth", Ticket: ticket(t, priv, "mum-1", time.Now().Add(time.Minute))})
	if m := recv(t, ws); m.Type != "ready" {
		t.Fatalf("got %+v", m)
	}

	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pc.AddTransceiverFromKind(webrtc.RTPCodecTypeAudio, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionSendrecv}); err != nil {
		t.Fatal(err)
	}
	dc, err := pc.CreateDataChannel("bloom", nil)
	if err != nil {
		t.Fatal(err)
	}
	events := make(chan map[string]any, 64)
	dc.OnMessage(func(m webrtc.DataChannelMessage) {
		var ev map[string]any
		if json.Unmarshal(m.Data, &ev) == nil {
			select {
			case events <- ev:
			default:
			}
		}
	})
	var wsMu sync.Mutex
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c != nil {
			init := c.ToJSON()
			wsMu.Lock()
			send(t, ws, sigMsg{Type: "candidate", Candidate: &init})
			wsMu.Unlock()
		}
	})
	offer, _ := pc.CreateOffer(nil)
	if err := pc.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	wsMu.Lock()
	send(t, ws, sigMsg{Type: "offer", SDP: offer.SDP})
	wsMu.Unlock()
	var gotAnswer atomic.Bool
	go func() {
		for {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			_, data, err := ws.Read(ctx)
			cancel()
			if err != nil {
				return
			}
			var m sigMsg
			_ = json.Unmarshal(data, &m)
			switch m.Type {
			case "answer":
				_ = pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: m.SDP})
				gotAnswer.Store(true)
			case "candidate":
				for !gotAnswer.Load() {
					time.Sleep(5 * time.Millisecond)
				}
				_ = pc.AddICECandidate(*m.Candidate)
			}
		}
	}()

	// The greeting arrives over the data channel once it opens.
	deadline := time.After(15 * time.Second)
	for got := false; !got; {
		select {
		case ev := <-events:
			got = ev["type"] == "segment"
		case <-deadline:
			t.Fatal("no greeting segment over the data channel")
		}
	}
	if s.Active() != 1 {
		t.Fatalf("active = %d", s.Active())
	}

	// The peer disappears without saying goodbye: the lease is released for resume.
	_ = pc.Close()
	for start := time.Now(); ; time.Sleep(100 * time.Millisecond) {
		if _, rel, _ := fc.counts(); rel > 0 {
			break
		}
		if time.Since(start) > 40*time.Second {
			t.Fatal("peer loss did not release the session")
		}
	}
	for start := time.Now(); s.Active() != 0; time.Sleep(50 * time.Millisecond) {
		if time.Since(start) > 5*time.Second {
			t.Fatalf("seat not freed: active = %d", s.Active())
		}
	}
	if _, _, ends := fc.counts(); ends != 0 {
		t.Fatal("a lost peer must release, not end, so the caller can resume")
	}
}
