package control

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type API interface {
	Heartbeat(ctx context.Context, b Heartbeat) (HeartbeatReply, error)
	Redeem(ctx context.Context, ticket string) (*Redemption, error)
	Renew(ctx context.Context, sessionID string, gen int) (*Lease, error)
	Release(ctx context.Context, sessionID string, gen int) error
	End(ctx context.Context, sessionID string, gen int, reason string) error
	Checkpoint(ctx context.Context, sessionID string, gen, seq int) error
	Reserve(ctx context.Context, r Reservation) error
	Settle(ctx context.Context, s Settlement) error
	SaveTurns(ctx context.Context, sessionID string, gen int, turns []Turn) (off bool, err error)
	Tool(ctx context.Context, grant, tool string, sessionID string, gen int, body map[string]any, out any) error
}

type Heartbeat struct {
	State           string `json:"state"`
	MaxCalls        int    `json:"maxCalls"`
	ActiveCalls     int    `json:"activeCalls"`
	P95FirstAudioMs *int   `json:"p95FirstAudioMs,omitempty"`
	CPU             *int   `json:"cpu,omitempty"`
	QueuePressure   *int   `json:"queuePressure,omitempty"`
	Build           string `json:"build"`
}

type HeartbeatReply struct {
	RouteVersion *int  `json:"routeVersion"`
	ServerNow    int64 `json:"serverNow"`
}

type Limits struct {
	LeaseTTLMs     int64 `json:"leaseTtlMs"`
	IdleTimeoutMs  int64 `json:"idleTimeoutMs"`
	MaxSessionMs   int64 `json:"maxSessionMs"`
	ResumeWindowMs int64 `json:"resumeWindowMs"`
	OfferTTLMs     int64 `json:"offerTtlMs"`
}

type Turn struct {
	Key         string `json:"key"`
	Role        string `json:"role"`
	Text        string `json:"text"`
	Interrupted bool   `json:"interrupted"`
}

type Redemption struct {
	Grant          string          `json:"grant"`
	SessionID      string          `json:"sessionId"`
	Generation     int             `json:"generation"`
	Language       string          `json:"language"`
	Role           string          `json:"role"`
	DeadlineMs     int64           `json:"deadlineMs"`
	LeaseExpiresMs int64           `json:"leaseExpiresMs"`
	CheckpointSeq  int             `json:"checkpointSeq"`
	RouteVersion   int             `json:"routeVersion"`
	RouteConfig    json.RawMessage `json:"routeConfig"`
	PriceVersion   int             `json:"priceVersion"`
	TimeZone       string          `json:"timeZone"`
	Limits         Limits          `json:"limits"`
	SaveText       bool            `json:"saveText"`
	Turns          []Turn          `json:"turns"`
}

type Lease struct {
	LeaseExpiresMs int64 `json:"leaseExpiresMs"`
	DeadlineMs     int64 `json:"deadlineMs"`
	ServerNow      int64 `json:"serverNow"`
}

type Reservation struct {
	AttemptID     string `json:"attemptId"`
	SessionID     string `json:"sessionId"`
	Generation    int    `json:"generation"`
	Turn          int    `json:"turn"`
	Stage         string `json:"stage"`
	Provider      string `json:"provider"`
	Model         string `json:"model"`
	EstimateUnits int64  `json:"estimateUnits"`
	Retry         bool   `json:"retry"`
	Fallback      bool   `json:"fallback"`
}

type Settlement struct {
	AttemptID string `json:"attemptId"`
	SessionID string `json:"sessionId"`
	Units     int64  `json:"units"`
	Outcome   string `json:"outcome"`
}

type Error struct {
	Status  int
	Message string
	Stop    bool
	Reason  string
	Body    map[string]any
}

func (e *Error) Error() string { return fmt.Sprintf("control %d: %s", e.Status, e.Message) }

func IsStop(err error) bool {
	var e *Error
	return errors.As(err, &e) && e.Stop
}

func IsBudget(err error) bool {
	var e *Error
	return errors.As(err, &e) && e.Status == http.StatusPaymentRequired
}

type Client struct {
	BaseURL  string
	WorkerID string
	Secret   string
	HTTP     *http.Client
}

func New(base, id, secret string) *Client {
	return &Client{BaseURL: base, WorkerID: id, Secret: secret, HTTP: &http.Client{Timeout: 5 * time.Second}}
}

func Sign(secret, method, path, ts string, body []byte) string {
	sum := sha256.Sum256(body)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strings.ToUpper(method) + "\n" + path + "\n" + ts + "\n" + hex.EncodeToString(sum[:])))
	return hex.EncodeToString(mac.Sum(nil))
}

func (c *Client) do(ctx context.Context, method, path string, in any, out any, grant string) error {
	var body []byte
	if in != nil {
		var err error
		if body, err = json.Marshal(in); err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	ts := strconv.FormatInt(time.Now().UnixMilli(), 10)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Voice-Worker", c.WorkerID)
	req.Header.Set("X-Voice-Timestamp", ts)
	req.Header.Set("X-Voice-Signature", Sign(c.Secret, method, path, ts, body))
	if grant != "" {
		req.Header.Set("X-Voice-Grant", grant)
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return err
	}
	if res.StatusCode >= 300 {
		var m map[string]any
		_ = json.Unmarshal(data, &m)
		e := &Error{Status: res.StatusCode, Body: m}
		e.Message, _ = m["error"].(string)
		e.Stop, _ = m["stop"].(bool)
		e.Reason, _ = m["reason"].(string)
		return e
	}
	if out != nil {
		return json.Unmarshal(data, out)
	}
	return nil
}

func (c *Client) Heartbeat(ctx context.Context, b Heartbeat) (HeartbeatReply, error) {
	var r HeartbeatReply
	return r, c.do(ctx, "POST", "/v1/voice/heartbeat", b, &r, "")
}

func (c *Client) Redeem(ctx context.Context, ticket string) (*Redemption, error) {
	var r Redemption
	if err := c.do(ctx, "POST", "/v1/voice/redeem", map[string]string{"ticket": ticket}, &r, ""); err != nil {
		return nil, err
	}
	return &r, nil
}

func (c *Client) Renew(ctx context.Context, id string, gen int) (*Lease, error) {
	var l Lease
	if err := c.do(ctx, "POST", "/v1/voice/lease/renew", map[string]any{"sessionId": id, "generation": gen}, &l, ""); err != nil {
		return nil, err
	}
	return &l, nil
}

func (c *Client) Release(ctx context.Context, id string, gen int) error {
	return c.do(ctx, "POST", "/v1/voice/session/release", map[string]any{"sessionId": id, "generation": gen}, nil, "")
}

func (c *Client) End(ctx context.Context, id string, gen int, reason string) error {
	return c.do(ctx, "POST", "/v1/voice/session/end", map[string]any{"sessionId": id, "generation": gen, "reason": reason}, nil, "")
}

func (c *Client) Checkpoint(ctx context.Context, id string, gen, seq int) error {
	return c.do(ctx, "POST", "/v1/voice/checkpoint", map[string]any{"sessionId": id, "generation": gen, "seq": seq}, nil, "")
}

func (c *Client) Reserve(ctx context.Context, r Reservation) error {
	return c.do(ctx, "POST", "/v1/voice/usage", struct {
		Op string `json:"op"`
		Reservation
	}{"reserve", r}, nil, "")
}

func (c *Client) Settle(ctx context.Context, s Settlement) error {
	return c.do(ctx, "POST", "/v1/voice/usage", struct {
		Op string `json:"op"`
		Settlement
	}{"settle", s}, nil, "")
}

func (c *Client) SaveTurns(ctx context.Context, id string, gen int, turns []Turn) (bool, error) {
	var r struct {
		Off bool `json:"off"`
	}
	err := c.do(ctx, "POST", "/v1/voice/turn", map[string]any{"sessionId": id, "generation": gen, "turns": turns}, &r, "")
	return r.Off, err
}

func (c *Client) Tool(ctx context.Context, grant, tool, id string, gen int, body map[string]any, out any) error {
	payload := map[string]any{"sessionId": id, "generation": gen}
	for k, v := range body {
		payload[k] = v
	}
	return c.do(ctx, "POST", "/v1/voice/agent/"+tool, payload, out, grant)
}

type Ticket struct {
	Aud   string `json:"aud"`
	SID   string `json:"sid"`
	Gen   int    `json:"gen"`
	WID   string `json:"wid"`
	UID   string `json:"uid"`
	Space string `json:"space"`
	Lang  string `json:"lang"`
	Nonce string `json:"nonce"`
	Exp   int64  `json:"exp"`
}

func VerifyTicket(spkiDER []byte, ticket, workerID string, now time.Time) (*Ticket, error) {
	parts := strings.Split(ticket, ".")
	if len(parts) != 2 || len(ticket) > 2048 {
		return nil, errors.New("malformed ticket")
	}
	keyAny, err := x509.ParsePKIXPublicKey(spkiDER)
	if err != nil {
		return nil, err
	}
	key, ok := keyAny.(ed25519.PublicKey)
	if !ok {
		return nil, errors.New("ticket key is not Ed25519")
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || !ed25519.Verify(key, []byte(parts[0]), sig) {
		return nil, errors.New("bad ticket signature")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, err
	}
	var t Ticket
	if err := json.Unmarshal(raw, &t); err != nil {
		return nil, err
	}
	switch {
	case t.Aud != "bloom-voice-worker":
		return nil, errors.New("wrong audience")
	case t.WID != workerID:
		return nil, errors.New("ticket is for another worker")
	case t.Exp <= now.UnixMilli():
		return nil, errors.New("ticket expired")
	case t.SID == "" || t.Gen < 1 || t.Nonce == "":
		return nil, errors.New("incomplete ticket")
	}
	return &t, nil
}
