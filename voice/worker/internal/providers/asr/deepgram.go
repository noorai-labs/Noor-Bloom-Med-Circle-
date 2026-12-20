package asr

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

// Deepgram live streaming (wss://api.deepgram.com/v1/listen). The key stays on
// the worker; the app never sees it.
type Deepgram struct {
	Key      string
	Endpoint string // override for tests
}

func (d *Deepgram) Name() string { return "deepgram" }

func (d *Deepgram) url(language, model string) string {
	base := d.Endpoint
	if base == "" {
		base = "wss://api.deepgram.com/v1/listen"
	}
	q := url.Values{}
	q.Set("model", model)
	// nova-3 takes en-IN but only the base code for other languages (hi, not hi-IN: 400).
	if base, _, _ := strings.Cut(language, "-"); base != "en" {
		language = base
	}
	q.Set("language", language)
	q.Set("encoding", "linear16")
	q.Set("sample_rate", "16000")
	q.Set("channels", "1")
	q.Set("interim_results", "true")
	q.Set("punctuate", "true")
	q.Set("endpointing", "300")
	q.Set("mip_opt_out", "true") // opt out of Deepgram model-improvement retention
	return base + "?" + q.Encode()
}

type dgStream struct {
	conn    *websocket.Conn
	ctx     context.Context
	cancel  context.CancelFunc
	results chan Result
	mu      sync.Mutex
	sentMs  int64
	closed  bool
	done    chan struct{}
	err     error
}

func (d *Deepgram) Open(ctx context.Context, language, model string) (Stream, error) {
	ctx, cancel := context.WithCancel(ctx)
	conn, res, err := websocket.Dial(ctx, d.url(language, model), &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": {"Token " + d.Key}},
	})
	if err != nil {
		cancel()
		if res != nil {
			return nil, providers.FromStatus("deepgram", res.StatusCode, res.Header, err)
		}
		return nil, providers.Wrap("deepgram", ctx, err)
	}
	conn.SetReadLimit(1 << 20)
	s := &dgStream{conn: conn, ctx: ctx, cancel: cancel, results: make(chan Result, 32), done: make(chan struct{})}
	go s.read()
	go s.keepAlive()
	return s, nil
}

func (s *dgStream) read() {
	defer close(s.done)
	defer close(s.results)
	for {
		_, data, err := s.conn.Read(s.ctx)
		if err != nil {
			s.mu.Lock()
			if !s.closed {
				s.err = providers.Wrap("deepgram", s.ctx, err)
			}
			s.mu.Unlock()
			return
		}
		var msg struct {
			Type    string `json:"type"`
			IsFinal bool   `json:"is_final"`
			Channel struct {
				Alternatives []struct {
					Transcript string `json:"transcript"`
				} `json:"alternatives"`
			} `json:"channel"`
		}
		if json.Unmarshal(data, &msg) != nil || msg.Type != "Results" || len(msg.Channel.Alternatives) == 0 {
			continue
		}
		r := Result{Text: msg.Channel.Alternatives[0].Transcript, Final: msg.IsFinal}
		if r.Text == "" && !r.Final {
			continue
		}
		select {
		case s.results <- r:
		case <-s.ctx.Done():
			return
		}
	}
}

// Deepgram closes idle sockets after ~10 s; we only send audio during turns.
func (s *dgStream) keepAlive() {
	t := time.NewTicker(4 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-t.C:
			if s.write([]byte(`{"type":"KeepAlive"}`), websocket.MessageText) != nil {
				return
			}
		case <-s.done:
			return
		}
	}
}

func (s *dgStream) write(b []byte, typ websocket.MessageType) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return errors.New("stream closed")
	}
	wctx, cancel := context.WithTimeout(s.ctx, 2*time.Second)
	defer cancel()
	if err := s.conn.Write(wctx, typ, b); err != nil {
		return providers.Wrap("deepgram", s.ctx, err)
	}
	return nil
}

func (s *dgStream) Send(pcm []byte) error {
	if err := s.write(pcm, websocket.MessageBinary); err != nil {
		return err
	}
	s.mu.Lock()
	s.sentMs += int64(len(pcm)) / 32 // 16 kHz * 2 bytes = 32 bytes per ms
	s.mu.Unlock()
	return nil
}

func (s *dgStream) Finalize() error {
	return s.write([]byte(`{"type":"Finalize"}`), websocket.MessageText)
}

func (s *dgStream) Results() <-chan Result { return s.results }

func (s *dgStream) Close() (int64, error) {
	_ = s.write([]byte(`{"type":"CloseStream"}`), websocket.MessageText)
	s.mu.Lock()
	s.closed = true
	billed, err := s.sentMs, s.err
	s.mu.Unlock()
	select {
	case <-s.done:
	case <-time.After(500 * time.Millisecond):
	}
	s.cancel()
	_ = s.conn.Close(websocket.StatusNormalClosure, "")
	return billed, err
}

func (d *Deepgram) Probe(ctx context.Context, language, model string) error {
	s, err := d.Open(ctx, language, model)
	if err != nil {
		return err
	}
	_ = s.Send(make([]byte, 3200)) // 100 ms of silence
	_, err = s.Close()
	return err
}
