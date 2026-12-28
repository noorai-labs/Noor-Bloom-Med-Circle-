package controltest

import (
	"encoding/json"
	"io"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/control"
)

type Server struct {
	Secrets []string
	Delay   time.Duration
	Tool    func(name string, args map[string]any) (status int, reply any)
	Save    func(attempt int) (status int)

	mu    sync.Mutex
	saves int
	turns []control.Turn
	tools []string
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	ts := r.Header.Get("X-Chat-Timestamp")
	if !control.Fresh(ts, time.Now()) || !control.Verify(s.Secrets, r.Method, r.RequestURI, ts, r.Header.Get("X-Chat-Signature"), body) {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	time.Sleep(s.Delay)
	status, reply := http.StatusConflict, any(map[string]any{"stop": true})
	switch {
	case !strings.HasPrefix(r.Header.Get("X-Chat-Pass"), "pass"):
	case r.URL.Path == "/v1/chat/worker/turn":
		status, reply = s.save(body)
	default:
		status, reply = s.tool(path.Base(r.URL.Path), body)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(reply)
}

func (s *Server) save(body []byte) (int, any) {
	var turn control.Turn
	if json.Unmarshal(body, &turn) != nil || turn.Usage == nil || turn.Actions == nil {
		return http.StatusBadRequest, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.saves++
	if s.Save != nil {
		if status := s.Save(s.saves); status != http.StatusOK {
			return status, nil
		}
	}
	s.turns = append(s.turns, turn)
	if turn.Outcome != "ok" {
		return http.StatusOK, map[string]any{"released": true}
	}
	return http.StatusOK, map[string]any{"seq": 12}
}

func (s *Server) tool(name string, body []byte) (int, any) {
	var in struct{ Args map[string]any }
	_ = json.Unmarshal(body, &in)
	s.mu.Lock()
	s.tools = append(s.tools, name)
	s.mu.Unlock()
	if s.Tool != nil {
		return s.Tool(name, in.Args)
	}
	return http.StatusOK, Reply(name)
}

func Reply(name string) any {
	replies := map[string]string{
		"get_medicines": `{"result":{"date":"2026-12-26","medicines":[{"name":"Metformin","dosage":"500 mg","frequency":"Twice daily","today":[{"time":"08:00","status":"Taken"}]}]}}`,
		"get_visits":    `{"result":{"upcoming":[{"date":"2026-12-28","time":"10:30","service":"Online Consultation","providerName":"Dr. Asha Rao","status":"Confirmed"}],"recent":[]}}`,
		"get_records":   `{"result":{"access":true,"records":[]}}`,
		"find_slots":    `{"result":{"options":[{"providerId":"p1","name":"Dr. Asha Rao","kind":"Doctor","specialty":"General Medicine","date":"2026-12-28","times":["10:30","14:00"],"services":["Online Consultation"],"feeMinor":50000,"currency":"INR"}]}}`,
		"offer_visit":   `{"result":{"offered":true},"action":{"type":"offer","offer":{"id":"co_1"}}}`,
	}
	return json.RawMessage(replies[name])
}

func (s *Server) Turns() []control.Turn {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]control.Turn(nil), s.turns...)
}

func (s *Server) Tools() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.tools...)
}
