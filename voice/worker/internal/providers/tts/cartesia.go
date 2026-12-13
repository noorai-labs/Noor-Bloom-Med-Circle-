package tts

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers"
)

// Cartesia /tts/bytes with raw PCM output. The response body streams as audio is
// generated, so the first frame leaves before the sentence is finished.
type Cartesia struct {
	Key      string
	Version  string // Cartesia-Version header
	Emotion  string // generation_config.emotion (sonic-3+), e.g. "calm"; empty = model default
	Endpoint string // override for tests
	HTTP     *http.Client
}

func (c *Cartesia) Name() string { return "cartesia" }

func (c *Cartesia) Synthesize(ctx context.Context, req Request, emit func([]int16) error) (int64, error) {
	chars := int64(utf8.RuneCountInString(req.Text))
	payload := map[string]any{
		"model_id":   req.Model,
		"transcript": req.Text,
		"voice":      map[string]string{"id": req.Voice},
		"language":   strings.SplitN(req.Language, "-", 2)[0],
		"output_format": map[string]any{
			"container":   "raw",
			"encoding":    "pcm_s16le",
			"sample_rate": 48000,
		},
	}
	if c.Emotion != "" {
		payload["generation_config"] = map[string]any{"emotion": c.Emotion}
	}
	body, _ := json.Marshal(payload)
	url := c.Endpoint
	if url == "" {
		url = "https://api.cartesia.ai/tts/bytes"
	}
	hreq, err := http.NewRequestWithContext(ctx, "POST", url, bytes.NewReader(body))
	if err != nil {
		return 0, err
	}
	hreq.Header.Set("Content-Type", "application/json")
	hreq.Header.Set("Authorization", "Bearer "+c.Key)
	hreq.Header.Set("Cartesia-Version", c.Version)
	client := c.HTTP
	if client == nil {
		client = http.DefaultClient
	}
	res, err := client.Do(hreq)
	if err != nil {
		return 0, providers.Wrap("cartesia", ctx, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
		return 0, providers.FromStatus("cartesia", res.StatusCode, res.Header, errors.New(res.Status))
	}
	// Billed once the request is accepted, even if we stop reading early.
	buf := make([]byte, FrameSamples*2)
	emitted := false
	for {
		n, err := io.ReadFull(res.Body, buf)
		if n > 0 {
			frame := make([]int16, FrameSamples) // zero-padded tail
			for i := 0; i+1 < n; i += 2 {
				frame[i/2] = int16(binary.LittleEndian.Uint16(buf[i:]))
			}
			if emitErr := emit(frame); emitErr != nil {
				return chars, emitErr
			}
			emitted = true
		}
		if err == io.EOF || err == io.ErrUnexpectedEOF {
			return chars, nil
		}
		if err != nil {
			e := providers.Wrap("cartesia", ctx, err).(*providers.Error)
			e.Partial = emitted
			return chars, e
		}
	}
}

func (c *Cartesia) Probe(ctx context.Context, model, voice, language string) error {
	_, err := c.Synthesize(ctx, Request{Text: "OK", Model: model, Voice: voice, Language: language}, func([]int16) error { return nil })
	return err
}
