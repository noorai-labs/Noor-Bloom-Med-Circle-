package rtc

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/audio"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/pipeline"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/pion/interceptor"
	"github.com/pion/interceptor/pkg/nack"
	"github.com/pion/rtp"
	"github.com/pion/webrtc/v4"
	"github.com/pion/webrtc/v4/pkg/media"
)

type Codec struct {
	NewDecoder func() (audio.Decoder, error)
	NewEncoder func() (audio.Encoder, error)
}

type Server struct {
	WorkerID     string
	TicketKey    []byte
	Control      control.API
	Deps         pipeline.Deps
	Implemented  map[string]map[string]bool
	Codec        Codec
	MaxCalls     int
	PortMin      uint16
	PortMax      uint16
	PublicIP     string
	AllowOrigins []string
	Metrics      *observability.Metrics
	Log          *slog.Logger

	draining atomic.Bool
	mu       sync.Mutex
	calls    map[string]*pipeline.Call
	reserved int
	api      *webrtc.API
	once     sync.Once
}

func (s *Server) Drain()         { s.draining.Store(true) }
func (s *Server) Draining() bool { return s.draining.Load() }

func (s *Server) Active() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.calls) + s.reserved
}

func (s *Server) QueuePressure() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	worst := 0
	for _, c := range s.calls {
		worst = max(worst, c.QueuePressure())
	}
	return worst
}

func (s *Server) webrtcAPI() *webrtc.API {
	s.once.Do(func() {
		se := webrtc.SettingEngine{}
		if s.PortMin > 0 {
			_ = se.SetEphemeralUDPPortRange(s.PortMin, s.PortMax)
		}
		if s.PublicIP != "" {
			se.SetNAT1To1IPs([]string{s.PublicIP}, webrtc.ICECandidateTypeHost)
		}
		se.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4, webrtc.NetworkTypeUDP6})
		m := &webrtc.MediaEngine{}
		_ = m.RegisterCodec(webrtc.RTPCodecParameters{
			RTPCodecCapability: webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2, SDPFmtpLine: "minptime=10;useinbandfec=1", RTCPFeedback: []webrtc.RTCPFeedback{{Type: "nack"}}},
			PayloadType:        111,
		}, webrtc.RTPCodecTypeAudio)
		ir := &interceptor.Registry{}
		if err := webrtc.RegisterDefaultInterceptorsWithOptions(m, ir, webrtc.WithNackGeneratorOptions(
			nack.GeneratorInterval(40*time.Millisecond), nack.GeneratorMaxNacksPerPacket(8))); err != nil {
			s.Log.Error("audio resend setup failed", "err", err.Error())
		}
		s.api = webrtc.NewAPI(webrtc.WithMediaEngine(m), webrtc.WithInterceptorRegistry(ir), webrtc.WithSettingEngine(se))
	})
	return s.api
}

type sigMsg struct {
	Type      string                   `json:"type"`
	Ticket    string                   `json:"ticket,omitempty"`
	SDP       string                   `json:"sdp,omitempty"`
	Candidate *webrtc.ICECandidateInit `json:"candidate,omitempty"`
	Error     string                   `json:"error,omitempty"`
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/w/"+s.WorkerID+"/rtc" {
		http.NotFound(w, r)
		return
	}
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.AllowOrigins})
	if err != nil {
		return
	}
	ws.SetReadLimit(64 << 10)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	write := func(m sigMsg) error {
		wctx, c := context.WithTimeout(ctx, 3*time.Second)
		defer c()
		b, _ := json.Marshal(m)
		return ws.Write(wctx, websocket.MessageText, b)
	}
	reject := func(code string) {
		_ = write(sigMsg{Type: "error", Error: code})
		_ = ws.Close(websocket.StatusPolicyViolation, code)
	}

	actx, acancel := context.WithTimeout(ctx, 5*time.Second)
	_, data, err := ws.Read(actx)
	acancel()
	var first sigMsg
	if err != nil || json.Unmarshal(data, &first) != nil || first.Type != "auth" {
		reject("auth_required")
		return
	}
	ticket, err := control.VerifyTicket(s.TicketKey, first.Ticket, s.WorkerID, time.Now())
	if err != nil {
		s.Metrics.Inc("auth_rejected_total")
		reject("ticket_rejected")
		return
	}
	if !s.reserve() {
		reject("busy")
		return
	}
	reserved := true
	defer func() {
		if reserved {
			s.unreserve()
		}
	}()
	rctx, rcancel := context.WithTimeout(ctx, 5*time.Second)
	red, err := s.Control.Redeem(rctx, first.Ticket)
	rcancel()
	if err != nil || red.SessionID != ticket.SID || red.Generation != ticket.Gen {
		s.Metrics.Inc("redeem_rejected_total")
		reject("ticket_rejected")
		return
	}
	routes, err := router.Parse(red.RouteVersion, red.RouteConfig, s.Implemented)
	if err != nil {
		s.Log.Error("route config rejected", "session", red.SessionID, "err", err.Error())
		_ = s.Control.Release(context.Background(), red.SessionID, red.Generation)
		reject("unavailable")
		return
	}
	dec, derr := s.Codec.NewDecoder()
	enc, eerr := s.Codec.NewEncoder()
	if derr != nil || eerr != nil {
		_ = s.Control.Release(context.Background(), red.SessionID, red.Generation)
		reject("unavailable")
		return
	}

	pc, err := s.webrtcAPI().NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		_ = s.Control.Release(context.Background(), red.SessionID, red.Generation)
		reject("unavailable")
		return
	}
	defer pc.Close()
	track, err := webrtc.NewTrackLocalStaticSample(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2}, "bloom", "bloom-voice")
	if err != nil {
		reject("unavailable")
		return
	}
	sender, err := pc.AddTrack(track)
	if err != nil {
		reject("unavailable")
		return
	}
	go func() {
		buf := make([]byte, 1500)
		for {
			if _, _, err := sender.Read(buf); err != nil {
				return
			}
		}
	}()

	tr := &transport{track: track, enc: enc}
	params := pipeline.Params{
		SessionID: red.SessionID, Generation: red.Generation, Grant: red.Grant, Language: red.Language, Role: red.Role,
		DeadlineMs: red.DeadlineMs, LeaseExpires: red.LeaseExpiresMs, CheckpointSeq: red.CheckpointSeq,
		Limits: red.Limits, Routes: routes, SaveText: red.SaveText, Turns: red.Turns,
	}
	var call atomic.Pointer[pipeline.Call]
	started := make(chan struct{})
	var startOnce sync.Once
	start := func(dc *webrtc.DataChannel) {
		startOnce.Do(func() {
			tr.setDC(dc)
			c, err := pipeline.Start(context.Background(), s.Deps, params, tr)
			if err != nil {
				s.Log.Error("call start failed", "session", red.SessionID, "err", err.Error())
				return
			}
			call.Store(c)
			s.mu.Lock()
			if s.calls == nil {
				s.calls = map[string]*pipeline.Call{}
			}
			s.calls[red.SessionID] = c
			s.reserved--
			reserved = false
			s.mu.Unlock()
			s.Metrics.Inc("calls_started_total")
			close(started)
		})
	}
	cleanup := sync.OnceFunc(func() {
		startOnce.Do(func() {}) // waits for a call that is starting, and stops a later one
		if c := call.Load(); c != nil {
			s.finishCall(red.SessionID, c)
		} else {
			_ = s.Control.Release(context.Background(), red.SessionID, red.Generation)
		}
	})
	defer cleanup()
	pc.OnDataChannel(func(dc *webrtc.DataChannel) {
		if dc.Label() != "bloom" {
			_ = dc.Close()
			return
		}
		dc.OnOpen(func() { start(dc) })
		dc.OnMessage(func(m webrtc.DataChannelMessage) {
			if c := call.Load(); c != nil && m.IsString {
				c.ClientMessage(m.Data)
			}
		})
	})
	pc.OnTrack(func(remote *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		if remote.Kind() != webrtc.RTPCodecTypeAudio {
			return
		}
		pcm := make([]int16, 5760)
		play := func(pkt *rtp.Packet) {
			c := call.Load()
			if c == nil || len(pkt.Payload) == 0 {
				return
			}
			n, err := dec.Decode(pkt.Payload, pcm)
			if err != nil {
				return
			}
			for off := 0; off+audio.InFrame <= n; off += audio.InFrame {
				frame := make([]int16, audio.InFrame)
				copy(frame, pcm[off:off+audio.InFrame])
				c.PushAudio(frame)
			}
		}
		resend := slices.ContainsFunc(remote.Codec().RTCPFeedback, func(f webrtc.RTCPFeedback) bool { return f.Type == "nack" })
		order := &reorder{wait: reorderWait}
		if resend {
			order.wait = resendWait
		}
		var last time.Time
		var lastPkt *rtp.Packet
		for {
			pkt, _, err := remote.ReadRTP()
			if err != nil {
				s.Log.Info("caller audio ended", "session", red.SessionID, "lost_packets", order.lost, "recovered_packets", order.recovered, "err", err.Error())
				return
			}
			now := time.Now()
			if lastPkt == nil {
				s.Log.Info("caller audio started", "session", red.SessionID, "resend", resend)
			} else if gap := now.Sub(last); gap > 500*time.Millisecond {
				// Missing packets mean the network lost them. None missing means they came late, or the phone stopped sending.
				s.Log.Warn("caller audio gap", "session", red.SessionID, "ms", gap.Milliseconds(),
					"missing_packets", int16(pkt.SequenceNumber-lastPkt.SequenceNumber-1), "audio_ms", int32(pkt.Timestamp-lastPkt.Timestamp)/48)
			}
			last, lastPkt = now, pkt
			for _, p := range order.push(pkt, now) {
				play(p)
			}
		}
	})
	var lostTimer *time.Timer
	var lostMu sync.Mutex
	pc.OnConnectionStateChange(func(st webrtc.PeerConnectionState) {
		s.Log.Info("peer connection", "session", red.SessionID, "state", st.String())
		lostMu.Lock()
		defer lostMu.Unlock()
		switch st {
		case webrtc.PeerConnectionStateConnected:
			if lostTimer != nil {
				lostTimer.Stop()
				lostTimer = nil
			}
		case webrtc.PeerConnectionStateDisconnected:
			lostTimer = time.AfterFunc(5*time.Second, func() {
				if c := call.Load(); c != nil {
					c.PeerLost()
				}
				cancel()
			})
		case webrtc.PeerConnectionStateFailed, webrtc.PeerConnectionStateClosed:
			if c := call.Load(); c != nil {
				c.PeerLost()
			}
			cancel()
		}
	})
	pc.OnICECandidate(func(cand *webrtc.ICECandidate) {
		if cand != nil {
			init := cand.ToJSON()
			_ = write(sigMsg{Type: "candidate", Candidate: &init})
		}
	})
	if err := write(sigMsg{Type: "ready"}); err != nil {
		return
	}

	msgs := make(chan sigMsg, 8)
	go func() {
		defer close(msgs)
		for {
			_, data, err := ws.Read(ctx)
			if err != nil {
				return
			}
			var m sigMsg
			if json.Unmarshal(data, &m) == nil {
				select {
				case msgs <- m:
				case <-ctx.Done():
					return
				}
			}
		}
	}()
	setupDeadline := time.NewTimer(20 * time.Second)
	defer setupDeadline.Stop()
	for {
		var done <-chan struct{}
		if c := call.Load(); c != nil {
			done = c.Done()
		}
		select {
		case <-ctx.Done():
			return
		case <-done:
			cleanup() // closing the socket can take seconds: free the slot first
			_ = ws.Close(websocket.StatusNormalClosure, "ended")
			return
		case <-setupDeadline.C:
			if call.Load() == nil {
				cleanup() // the phone resumes as soon as it reads this error
				reject("setup_timeout")
				return
			}
		case <-started:
			started = nil
		case m, ok := <-msgs:
			if !ok {
				msgs = nil
				if call.Load() == nil {
					return
				}
				continue
			}
			switch m.Type {
			case "offer":
				if err := pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: m.SDP}); err != nil {
					reject("bad_offer")
					return
				}
				answer, err := pc.CreateAnswer(nil)
				if err != nil || pc.SetLocalDescription(answer) != nil {
					reject("bad_offer")
					return
				}
				_ = write(sigMsg{Type: "answer", SDP: answer.SDP})
			case "candidate":
				if m.Candidate != nil {
					_ = pc.AddICECandidate(*m.Candidate)
				}
			case "end":
				if c := call.Load(); c != nil {
					c.End("user_end")
				}
			}
		}
	}
}

func (s *Server) reserve() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.draining.Load() || len(s.calls)+s.reserved >= s.MaxCalls {
		return false
	}
	s.reserved++
	return true
}

func (s *Server) unreserve() {
	s.mu.Lock()
	s.reserved--
	s.mu.Unlock()
}

func (s *Server) finishCall(id string, c *pipeline.Call) {
	c.PeerLost()
	<-c.Done()
	s.mu.Lock()
	delete(s.calls, id)
	s.mu.Unlock()
}

type transport struct {
	track *webrtc.TrackLocalStaticSample
	enc   audio.Encoder
	mu    sync.Mutex
	dc    *webrtc.DataChannel
	buf   []byte
	level outboundLevel
}

func (t *transport) setDC(dc *webrtc.DataChannel) {
	t.mu.Lock()
	t.dc = dc
	t.mu.Unlock()
}

func (t *transport) SendEvent(ev map[string]any) {
	b, err := json.Marshal(ev)
	if err != nil {
		return
	}
	t.mu.Lock()
	dc := t.dc
	t.mu.Unlock()
	if dc != nil && dc.ReadyState() == webrtc.DataChannelStateOpen {
		_ = dc.SendText(string(b))
	}
}

func (t *transport) WriteAudio(frame []int16) error {
	if len(frame) != audio.InFrame {
		return errors.New("outbound Opus requires a 20 ms PCM frame")
	}
	t.mu.Lock()
	if t.buf == nil {
		t.buf = make([]byte, 1500)
	}
	n, err := t.enc.Encode(t.level.apply(frame), t.buf)
	if err != nil {
		t.mu.Unlock()
		return err
	}
	data := append([]byte(nil), t.buf[:n]...)
	t.mu.Unlock()
	return t.track.WriteSample(media.Sample{Data: data, Duration: audio.FrameMs * time.Millisecond})
}
