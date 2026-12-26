package server

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/agent"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/control"
)

const (
	maxBody      = 256 << 10
	maxTurns     = 20
	maxTurnRunes = 8000
	maxPass      = 8 << 10
	keepAlive    = 10 * time.Second
	writeTimeout = 5 * time.Second
)

var (
	requestID      = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
	conversationID = regexp.MustCompile(`^cc_[A-Za-z0-9_-]{1,80}$`)
	languages      = map[string]bool{"en-IN": true, "hi-IN": true, "te-IN": true, "kn-IN": true, "ta-IN": true}
)

type Server struct {
	agent    *agent.Agent
	secrets  []string
	log      *slog.Logger
	slots    chan struct{}
	draining atomic.Bool
	mux      *http.ServeMux
}

func New(a *agent.Agent, secrets []string, maxReplies int, log *slog.Logger) *Server {
	s := &Server{agent: a, secrets: secrets, log: log, slots: make(chan struct{}, maxReplies), mux: http.NewServeMux()}
	s.mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "ok") })
	s.mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, _ *http.Request) {
		if s.agent == nil || s.draining.Load() {
			refuse(w, http.StatusServiceUnavailable, "unavailable")
			return
		}
		_, _ = io.WriteString(w, "ready")
	})
	s.mux.HandleFunc("POST /v1/reply", s.reply)
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) { s.mux.ServeHTTP(w, r) }

func (s *Server) Drain() { s.draining.Store(true) }

func refuse(w http.ResponseWriter, status int, reason string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"reason": reason})
}

func (s *Server) reply(w http.ResponseWriter, r *http.Request) {
	if s.agent == nil {
		refuse(w, http.StatusServiceUnavailable, "unavailable")
		return
	}
	ts := r.Header.Get("X-Chat-Timestamp")
	if !control.Fresh(ts, time.Now()) {
		refuse(w, http.StatusUnauthorized, "signature")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		refuse(w, http.StatusBadRequest, "body")
		return
	}
	if !control.Verify(s.secrets, r.Method, r.RequestURI, ts, r.Header.Get("X-Chat-Signature"), body) {
		refuse(w, http.StatusUnauthorized, "signature")
		return
	}
	var req agent.Request
	if json.Unmarshal(body, &req) != nil || !valid(req) {
		refuse(w, http.StatusBadRequest, "body")
		return
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		s.log.Warn("reply refused", "requestId", req.RequestID, "reason", "busy")
		refuse(w, http.StatusServiceUnavailable, "busy")
		return
	}
	defer func() {
		if recover() != nil {
			s.log.Error("reply panicked", "requestId", req.RequestID, "conversationId", req.ConversationID)
		}
	}()

	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	out := &stream{w: w, rc: http.NewResponseController(w)}
	out.write([]byte(": ok\n\n"))
	stop := make(chan struct{})
	var ticking sync.WaitGroup
	ticking.Go(func() {
		tick := time.NewTicker(keepAlive)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				out.write([]byte(": keep-alive\n\n"))
			case <-stop:
				return
			}
		}
	})
	defer ticking.Wait()
	defer close(stop)
	s.agent.Reply(context.WithoutCancel(r.Context()), req, out)
}

func valid(req agent.Request) bool {
	n := len(req.Turns)
	if !requestID.MatchString(req.RequestID) || !conversationID.MatchString(req.ConversationID) || !languages[req.Language] ||
		req.Now <= 0 || req.Pass == "" || len(req.Pass) > maxPass || n == 0 || n > maxTurns || req.Turns[n-1].Role != "user" {
		return false
	}
	runes := 0
	for _, t := range req.Turns {
		if t.Role != "user" && t.Role != "assistant" || t.Text == "" {
			return false
		}
		runes += utf8.RuneCountInString(t.Text)
	}
	return runes <= maxTurnRunes
}

type stream struct {
	mu   sync.Mutex
	w    http.ResponseWriter
	rc   *http.ResponseController
	gone bool
}

func (s *stream) Send(event string, data any) {
	body, err := json.Marshal(data)
	if err != nil {
		return
	}
	s.write([]byte("event: " + event + "\ndata: " + string(body) + "\n\n"))
}

func (s *stream) write(b []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gone {
		return
	}
	_ = s.rc.SetWriteDeadline(time.Now().Add(writeTimeout))
	if _, err := s.w.Write(b); err != nil || s.rc.Flush() != nil {
		s.gone = true
	}
}
