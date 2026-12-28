package tts

import (
	"context"
	"encoding/binary"
	"errors"
	"net/http"
	"net/url"
	"unicode/utf8"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

type Sarvam struct {
	Key, Endpoint string
	transport     http.RoundTripper
}

const sarvamFlashModel = "bulbul:v4-flash"

// sarvamMidpoint uses four-point cubic interpolation with one input sample of lookahead.
func sarvamMidpoint(before, left, right, after int16) int16 {
	mid := (9*(int32(left)+int32(right)) - int32(before) - int32(after)) / 16
	if mid < -32768 || mid > 32767 {
		// Keep near-full-scale transients from clipping on interpolation overshoot.
		mid = (int32(left) + int32(right)) / 2
	}
	return int16(mid)
}

func (s *Sarvam) Name() string { return "sarvam" }

func (s *Sarvam) Probe(ctx context.Context, model, voice, language string) error {
	_, err := s.Synthesize(ctx, Request{Text: "OK", Model: model, Voice: voice, Language: language}, func([]int16) error { return nil })
	return err
}

func (s *Sarvam) Synthesize(ctx context.Context, req Request, emit func([]int16) error) (int64, error) {
	if req.Model != sarvamFlashModel {
		return 0, &providers.Error{Provider: s.Name(), Kind: providers.BadRequest, Err: errors.New("model must be " + sarvamFlashModel)}
	}
	if req.Voice == "" {
		return 0, &providers.Error{Provider: s.Name(), Kind: providers.BadRequest, Err: errors.New("speaker persona ID is required")}
	}
	endpoint := s.Endpoint
	if endpoint == "" {
		endpoint = "wss://api.sarvam.ai/text-to-speech/ws"
	}
	conn, res, err := websocket.Dial(ctx, endpoint+"?send_completion_event=true&model="+url.QueryEscape(req.Model), &websocket.DialOptions{
		HTTPHeader: http.Header{"Api-Subscription-Key": {s.Key}},
		HTTPClient: &http.Client{Transport: s.transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	})
	if err != nil {
		if res != nil {
			return 0, providers.FromStatus(s.Name(), res.StatusCode, res.Header, err)
		}
		return 0, providers.Wrap(s.Name(), ctx, err)
	}
	defer conn.CloseNow()
	conn.SetReadLimit(2 << 20)
	messages := []map[string]any{
		{"type": "config", "data": map[string]any{
			"language_code": req.Language, "speaker": req.Voice,
			"speech_sample_rate": 24000, "output_audio_codec": "linear16",
			"pace": 1.05, "loudness": 1.2,
		}},
		{"type": "text", "data": map[string]string{"text": req.Text}},
		{"type": "flush"},
	}
	for _, msg := range messages {
		if err := wsjson.Write(ctx, conn, msg); err != nil {
			return 0, providers.Wrap(s.Name(), ctx, err)
		}
	}
	chars := int64(utf8.RuneCountInString(req.Text))
	emitted := false
	fail := func(err error) (int64, error) {
		wrapped := providers.Wrap(s.Name(), ctx, err)
		var pe *providers.Error
		if errors.As(wrapped, &pe) {
			pe.Partial = emitted
		}
		return chars, wrapped
	}
	frame := make([]int16, FrameSamples)
	n := 0
	emitPair := func(mid, sample int16) error {
		frame[n], frame[n+1] = mid, sample
		n += 2
		if n != FrameSamples {
			return nil
		}
		if err := emit(frame); err != nil {
			return err
		}
		emitted = true
		n = 0
		frame = make([]int16, FrameSamples)
		return nil
	}
	var before, left, right int16
	var started, haveRight bool
	var pending []byte
	for {
		var msg struct {
			Type string
			Data struct {
				Audio []byte
				Event string `json:"event_type"`
				Code  int
			}
		}
		if err := wsjson.Read(ctx, conn, &msg); err != nil {
			return fail(err)
		}
		switch msg.Type {
		case "error":
			if msg.Data.Code == http.StatusRequestTimeout {
				return fail(&providers.Error{Provider: s.Name(), Kind: providers.Timeout, Err: errors.New("speech synthesis connection timed out")})
			}
			return fail(providers.FromStatus(s.Name(), msg.Data.Code, nil, errors.New("speech synthesis rejected")))
		case "audio":
			pcm := msg.Data.Audio
			if len(pending) > 0 {
				pcm = append(pending, pcm...)
				pending = nil
			}
			for len(pcm) >= 2 {
				sample := int16(binary.LittleEndian.Uint16(pcm))
				pcm = pcm[2:]
				switch {
				case !started:
					before, left = sample, sample
					started = true
					if err := emitPair(sample, sample); err != nil {
						return chars, err
					}
				case !haveRight:
					right = sample
					haveRight = true
				default:
					if err := emitPair(sarvamMidpoint(before, left, right, sample), right); err != nil {
						return chars, err
					}
					before, left, right = left, right, sample
				}
			}
			if len(pcm) > 0 {
				pending = []byte{pcm[0]}
			}
		case "event":
			if msg.Data.Event != "final" {
				continue
			}
			if len(pending) > 0 || !started {
				return fail(errors.New("incomplete speech audio"))
			}
			if haveRight {
				if err := emitPair(sarvamMidpoint(before, left, right, right), right); err != nil {
					return chars, err
				}
			}
			if n > 0 {
				return chars, emit(frame)
			}
			return chars, nil
		}
	}
}
