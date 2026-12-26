package asr

import (
	"context"
	"errors"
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
		endpoint = "wss://api.sarvam.ai/speech-to-text/ws"
	}
	u, err := url.Parse(endpoint)
	if err != nil {
		return nil, providers.Wrap(p.Name(), ctx, err)
	}
	if model == "" {
		model = "saaras:v3"
	}
	if p.AutoDetect || language == "" || language == "auto" {
		language = "unknown"
	} else if language != "unknown" && !strings.Contains(language, "-") {
		language += "-IN"
	}
	q := u.Query()
	q.Set("model", model)
	q.Set("mode", "transcribe")
	q.Set("language-code", language)
	q.Set("sample_rate", "16000")
	q.Set("input_audio_codec", "pcm_s16le")
	q.Set("flush_signal", "true")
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
	conn    *websocket.Conn
	ctx     context.Context
	cancel  context.CancelFunc
	results chan Result
	done    chan struct{}
	sent    atomic.Int64
	err     error
}

func (s *sarvamStream) read() {
	defer close(s.done)
	defer close(s.results)
	defer s.cancel()
	defer s.conn.CloseNow()
	for {
		var msg struct {
			Type string
			Data struct{ Transcript *string }
		}
		if err := wsjson.Read(s.ctx, s.conn, &msg); err != nil {
			if s.ctx.Err() == nil {
				s.err = providers.Wrap("sarvam", s.ctx, err)
			}
			return
		}
		switch msg.Type {
		case "error":
			s.err = providers.Wrap("sarvam", s.ctx, errors.New("transcription failed"))
			return
		case "data":
			if msg.Data.Transcript == nil {
				continue
			}
			select {
			case s.results <- Result{Text: *msg.Data.Transcript, Final: true}:
			case <-s.ctx.Done():
				return
			}
		}
	}
}

func (s *sarvamStream) write(msg any) error {
	ctx, cancel := context.WithTimeout(s.ctx, 2*time.Second)
	defer cancel()
	return providers.Wrap("sarvam", ctx, wsjson.Write(ctx, s.conn, msg))
}

func (s *sarvamStream) Send(pcm []byte) error {
	// Sarvam requires audio/wav in the message even when the connection selects raw PCM.
	err := s.write(map[string]any{"audio": map[string]any{
		"data": pcm, "sample_rate": "16000", "encoding": "audio/wav",
	}})
	if err == nil {
		s.sent.Add(int64(len(pcm)))
	}
	return err
}

func (s *sarvamStream) Finalize() error {
	return s.write(map[string]string{"type": "flush"})
}

func (s *sarvamStream) Results() <-chan Result { return s.results }

func (s *sarvamStream) Close() (int64, error) {
	s.cancel()
	<-s.done
	return s.sent.Load() / 32, s.err
}
