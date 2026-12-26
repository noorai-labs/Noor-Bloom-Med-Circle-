package tts

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

type Deepgram struct{ Key, Endpoint string }

var _ Provider = (*Deepgram)(nil)

func (*Deepgram) Name() string { return "deepgram" }

func (d *Deepgram) Probe(ctx context.Context, model, voice, language string) error {
	_, err := d.Synthesize(ctx, Request{Text: "OK", Model: model, Voice: voice, Language: language}, func([]int16) error { return nil })
	return err
}

func (d *Deepgram) Synthesize(ctx context.Context, req Request, emit func([]int16) error) (int64, error) {
	lang := strings.TrimSuffix(req.Language, "-IN")
	switch lang {
	case "en", "hi", "kn", "ta", "te":
	default:
		return 0, providers.FromStatus(d.Name(), 400, nil, errors.New("unsupported Flux language"))
	}
	voice, ok := strings.CutPrefix(req.Voice, "flux-")
	name, suffix, _ := strings.Cut(voice, "-")
	if req.Model != "flux" || !ok || strings.TrimSpace(name) == "" || suffix != lang {
		return 0, providers.FromStatus(d.Name(), 400, nil, errors.New("expected a Flux voice matching the request language"))
	}
	endpoint := d.Endpoint
	if endpoint == "" {
		endpoint = "wss://api.deepgram.com/v2/speak"
	}
	u, err := url.Parse(endpoint)
	if err != nil {
		return 0, providers.Wrap(d.Name(), ctx, err)
	}
	q := u.Query()
	q.Set("model", req.Voice)
	if lang == "hi" {
		q.Set("expressivity", "0")
	}
	q.Set("encoding", "linear16")
	q.Set("sample_rate", "48000")
	u.RawQuery = q.Encode()
	conn, res, err := websocket.Dial(ctx, u.String(), &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": {"Token " + d.Key}},
		HTTPClient: &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	})
	if err != nil {
		if res != nil {
			return 0, providers.FromStatus(d.Name(), res.StatusCode, res.Header, err)
		}
		return 0, providers.Wrap(d.Name(), ctx, err)
	}
	defer conn.CloseNow()
	conn.SetReadLimit(2 << 20)
	for _, msg := range []map[string]string{{"type": "Speak", "text": req.Text}, {"type": "Flush"}} {
		if err := wsjson.Write(ctx, conn, msg); err != nil {
			return 0, providers.Wrap(d.Name(), ctx, err)
		}
	}

	chars := int64(utf8.RuneCountInString(req.Text))
	emitted := false
	fail := func(err error) (int64, error) {
		pe := providers.Wrap(d.Name(), ctx, err).(*providers.Error)
		pe.Partial = emitted
		return chars, pe
	}
	var buf [FrameSamples * 2]byte
	n := 0
	send := func() error {
		frame := make([]int16, FrameSamples)
		for i := 0; i < n/2; i++ {
			frame[i] = int16(binary.LittleEndian.Uint16(buf[2*i:]))
		}
		n = 0
		return emit(frame)
	}
	for {
		kind, data, err := conn.Read(ctx)
		if err != nil {
			return fail(err)
		}
		if kind == websocket.MessageBinary {
			for len(data) > 0 {
				if err := ctx.Err(); err != nil {
					return fail(err)
				}
				k := copy(buf[n:], data)
				n += k
				data = data[k:]
				if n == len(buf) {
					if err := send(); err != nil {
						return chars, err
					}
					emitted = true
				}
			}
			continue
		}
		var msg struct {
			Type     string
			Billable *int64 `json:"billable_character_count"`
		}
		if err := json.Unmarshal(data, &msg); err != nil {
			return fail(err)
		}
		switch msg.Type {
		case "Error", "SpeechInterrupted", "SessionMetadata":
			return fail(errors.New("Flux synthesis ended before completion"))
		case "SpeechMetadata":
			// In v2 Flushed only acknowledges the request, audio can follow it.
			if msg.Billable != nil && *msg.Billable >= 0 {
				chars = *msg.Billable
			}
			if n%2 != 0 || (!emitted && n == 0) {
				return fail(errors.New("incomplete Flux audio"))
			}
			if n > 0 {
				return chars, send()
			}
			return chars, nil
		}
	}
}
