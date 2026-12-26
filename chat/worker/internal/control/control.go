package control

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/models"
)

const (
	MaxSkew = 30 * time.Second

	toolTimeout  = 8 * time.Second
	saveTimeout  = 5 * time.Second
	saveAttempts = 5
)

var ErrStop = errors.New("access or lock lost")

type Client struct {
	BaseURL string
	Secret  string
	HTTP    *http.Client
}

type ToolReply struct {
	Result json.RawMessage `json:"result"`
	Action json.RawMessage `json:"action"`
}

type Turn struct {
	Outcome string            `json:"outcome"`
	Text    string            `json:"text"`
	Actions []json.RawMessage `json:"actions"`
	Usage   []models.Attempt  `json:"usage"`
}

type statusError int

func (e statusError) Error() string { return fmt.Sprintf("control status %d", int(e)) }

func Sign(secret, method, path, timestamp string, body []byte) string {
	sum := sha256.Sum256(body)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strings.ToUpper(method) + "\n" + path + "\n" + timestamp + "\n" + hex.EncodeToString(sum[:])))
	return hex.EncodeToString(mac.Sum(nil))
}

func SetHeaders(req *http.Request, secret string, body []byte) {
	ts := strconv.FormatInt(time.Now().UnixMilli(), 10)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Chat-Timestamp", ts)
	req.Header.Set("X-Chat-Signature", Sign(secret, req.Method, req.URL.RequestURI(), ts, body))
}

func Fresh(timestamp string, now time.Time) bool {
	ms, err := strconv.ParseInt(timestamp, 10, 64)
	return err == nil && now.Sub(time.UnixMilli(ms)).Abs() <= MaxSkew
}

func Verify(secrets []string, method, path, timestamp, signature string, body []byte) bool {
	ok := false
	for _, s := range secrets {
		if hmac.Equal([]byte(Sign(s, method, path, timestamp, body)), []byte(signature)) {
			ok = true
		}
	}
	return ok
}

func (c *Client) post(ctx context.Context, timeout time.Duration, path, pass string, in, out any) error {
	body, err := json.Marshal(in)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	SetHeaders(req, c.Secret, body)
	req.Header.Set("X-Chat-Pass", pass)
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	switch {
	case res.StatusCode == http.StatusConflict:
		return ErrStop
	case res.StatusCode != http.StatusOK:
		return statusError(res.StatusCode)
	case err != nil:
		return err
	}
	return json.Unmarshal(data, out)
}

func (c *Client) Tool(ctx context.Context, pass, name string, args map[string]any) (ToolReply, error) {
	var out ToolReply
	err := c.post(ctx, toolTimeout, "/v1/chat/worker/tools/"+name, pass, map[string]any{"args": args}, &out)
	return out, err
}

func (c *Client) Save(ctx context.Context, pass string, turn Turn) (int64, error) {
	var err error
	for attempt := range saveAttempts {
		if attempt > 0 {
			select {
			case <-time.After(250 * time.Millisecond << (attempt - 1)):
			case <-ctx.Done():
				return 0, err
			}
		}
		var out struct {
			Seq      *int64 `json:"seq"`
			Released bool   `json:"released"`
		}
		err = c.post(ctx, saveTimeout, "/v1/chat/worker/turn", pass, turn, &out)
		if err == nil {
			if out.Seq != nil {
				return *out.Seq, nil
			}
			if turn.Outcome != "ok" && out.Released {
				return 0, nil
			}
			return 0, errors.New("unexpected save response")
		}
		var status statusError
		if errors.Is(err, ErrStop) || errors.As(err, &status) && status < 500 && status != http.StatusTooManyRequests {
			return 0, err
		}
	}
	return 0, err
}
