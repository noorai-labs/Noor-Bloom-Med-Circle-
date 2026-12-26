package asr

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

type Sarvam struct {
	Key        string
	Endpoint   string
	AutoDetect bool
}

var _ Provider = (*Sarvam)(nil)

func (*Sarvam) Name() string { return "sarvam" }

func (p *Sarvam) Open(ctx context.Context, language, model string) (Stream, error) {
	endpoint := p.Endpoint
	if endpoint == "" {
		endpoint = "wss://api.sarvam.ai/speech-to-text-realtime/ws"
	}
	u, err := url.Parse(endpoint)
	if err != nil {
		return nil, providers.Wrap(p.Name(), ctx, err)
	}
	if model == "" {
		model = "saaras:v4"
	} else if model == "saaras:v3" {
		model = "saaras:v3-realtime"
	}
	if p.AutoDetect || language == "" {
		language = "auto"
	} else if language != "auto" && !strings.Contains(language, "-") {
		language += "-IN"
	}
	q := u.Query()
	q.Set("model", model)
	q.Set("mode", "transcribe")
	q.Set("language_code", language)
	q.Set("sample_rate", "16000")
	q.Set("encoding", "linear16")
	q.Set("endpointing", "manual")
	q.Set("stream_type", "fast")
	u.RawQuery = q.Encode()
	conn, resp, err := websocket.Dial(ctx, u.String(), &websocket.DialOptions{
		HTTPHeader: http.Header{"Api-Subscription-Key": {p.Key}},
		HTTPClient: &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}},
	})
	if err != nil {
		if resp != nil {
			return nil, providers.FromStatus(p.Name(), resp.StatusCode, resp.Header, err)
		}
		return nil, providers.Wrap(p.Name(), ctx, err)
	}
	conn.SetReadLimit(1 << 20)
	ctx, cancel := context.WithCancel(ctx)
	s := &sarvamStream{conn: conn, ctx: ctx, cancel: cancel, results: make(chan Result, 32), done: make(chan struct{})}
	for {
		msg, err := s.receive()
		if err != nil {
			cancel()
			conn.CloseNow()
			return nil, err
		}
		if msg.Event == "session.begin" {
			break
		}
	}
	go s.read()
	return s, nil
}

func (p *Sarvam) Probe(ctx context.Context, language, model string) error {
	s, err := p.Open(ctx, language, model)
	if err != nil {
		return err
	}
	_, err = s.Close()
	return err
}

type sarvamStream struct {
	conn     *websocket.Conn
	ctx      context.Context
	cancel   context.CancelFunc
	results  chan Result
	done     chan struct{}
	sent     atomic.Int64
	ended    atomic.Int64
	speaking bool
	err      error
}

type sarvamEvent struct {
	Event      string
	Text       string
	Utterance  int64 `json:"utterance_idx"`
	Fatal      bool  `json:"is_fatal"`
	StatusCode int   `json:"status_code"`
}

func (s *sarvamStream) receive() (sarvamEvent, error) {
	for {
		var msg sarvamEvent
		if err := wsjson.Read(s.ctx, s.conn, &msg); err != nil {
			if status := websocket.CloseStatus(err); status != -1 {
				err = fmt.Errorf("connection closed with status %d", status)
			}
			return msg, providers.Wrap("sarvam", s.ctx, err)
		}
		if msg.Event != "error" {
			return msg, nil
		}
		if msg.Fatal {
			return msg, providers.FromStatus("sarvam", msg.StatusCode, nil, errors.New("transcription rejected"))
		}
	}
}

func (s *sarvamStream) read() {
	defer close(s.done)
	defer close(s.results)
	defer s.cancel()
	defer s.conn.CloseNow()
	held := ""
	for {
		msg, err := s.receive()
		if err != nil {
			if s.ctx.Err() == nil {
				s.err = err
			}
			return
		}
		text, final := strings.TrimSpace(held+" "+msg.Text), false
		switch msg.Event {
		case "transcript.partial":
		case "transcript.final":
			final = msg.Utterance+1 >= s.ended.Load()
			if held = text; final {
				held = ""
			}
		default:
			continue
		}
		if text == "" && !final {
			continue
		}
		select {
		case s.results <- Result{Text: text, Final: final}:
		case <-s.ctx.Done():
			return
		}
	}
}

func (s *sarvamStream) write(msg map[string]any) error {
	ctx, cancel := context.WithTimeout(s.ctx, 2*time.Second)
	defer cancel()
	err := wsjson.Write(ctx, s.conn, msg)
	if err != nil && s.ctx.Err() != nil {
		<-s.done
		if s.err != nil {
			return s.err
		}
	}
	return providers.Wrap("sarvam", ctx, err)
}

func (s *sarvamStream) Send(pcm []byte) error {
	if !s.speaking {
		if err := s.write(map[string]any{"event": "speech_start"}); err != nil {
			return err
		}
		s.speaking = true
	}
	err := s.write(map[string]any{"event": "audio_input", "audio": pcm})
	if err == nil {
		s.sent.Add(int64(len(pcm)))
	}
	return err
}

func (s *sarvamStream) Finalize() error {
	if !s.speaking {
		return nil
	}
	s.speaking = false
	s.ended.Add(1)
	return s.write(map[string]any{"event": "speech_end"})
}

func (s *sarvamStream) Results() <-chan Result { return s.results }

func (s *sarvamStream) Close() (int64, error) {
	s.cancel()
	<-s.done
	return s.sent.Load() / 32, s.err
}
