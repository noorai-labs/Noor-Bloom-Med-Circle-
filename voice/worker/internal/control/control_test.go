package control

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSignMatchesBackend(t *testing.T) {
	got := Sign(string(make40('s')), "post", "/v1/voice/heartbeat", "1700000000000", []byte(`{"a":1}`))
	if got != "247df9d6c72552be974306a97b6733bd2d99baed09feedc4796f9973bc40d1e7" {
		t.Fatalf("got %s", got)
	}
}

func make40(c byte) []byte {
	b := make([]byte, 40)
	for i := range b {
		b[i] = c
	}
	return b
}

func ticket(t *testing.T, priv ed25519.PrivateKey, tk Ticket) string {
	body, _ := json.Marshal(tk)
	b := base64.RawURLEncoding.EncodeToString(body)
	return b + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(priv, []byte(b)))
}

func TestVerifyTicket(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	der, _ := x509.MarshalPKIXPublicKey(pub)
	now := time.Now()
	good := Ticket{Aud: "bloom-voice-worker", SID: "vs_1", Gen: 1, WID: "mum-1", Nonce: "n", Exp: now.Add(time.Minute).UnixMilli()}
	if _, err := VerifyTicket(der, ticket(t, priv, good), "mum-1", now); err != nil {
		t.Fatalf("good ticket: %v", err)
	}
	if _, err := VerifyTicket(der, ticket(t, priv, good), "mum-2", now); err == nil {
		t.Fatal("wrong worker accepted")
	}
	exp := good
	exp.Exp = now.Add(-time.Second).UnixMilli()
	if _, err := VerifyTicket(der, ticket(t, priv, exp), "mum-1", now); err == nil {
		t.Fatal("expired accepted")
	}
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	if _, err := VerifyTicket(der, ticket(t, other, good), "mum-1", now); err == nil {
		t.Fatal("bad signature accepted")
	}
	aud := good
	aud.Aud = "x"
	if _, err := VerifyTicket(der, ticket(t, priv, aud), "mum-1", now); err == nil {
		t.Fatal("wrong audience accepted")
	}
}

func TestTurnWireFormat(t *testing.T) {
	var path, body string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		if r.URL.Path == "/v1/voice/redeem" {
			_, _ = w.Write([]byte(`{"saveText":true,"turns":[{"role":"user","channel":"chat","text":"hi"}]}`))
			return
		}
		path, body = r.URL.Path, string(b)
		_, _ = w.Write([]byte(`{"saved":1,"off":true}`))
	}))
	defer srv.Close()
	c := New(srv.URL, "mum-1", "s")
	red, err := c.Redeem(context.Background(), "t")
	if err != nil || !red.SaveText || len(red.Turns) != 1 || red.Turns[0].Role != "user" || red.Turns[0].Text != "hi" {
		t.Fatalf("redeem %+v %v", red, err)
	}
	off, err := c.SaveTurns(context.Background(), "vs_1", 2, []Turn{{Key: "g2-1", Role: "assistant", Text: "ok", Interrupted: true}})
	want := `{"generation":2,"sessionId":"vs_1","turns":[{"key":"g2-1","role":"assistant","text":"ok","interrupted":true}]}`
	if err != nil || !off || path != "/v1/voice/turn" || body != want {
		t.Fatalf("off=%v err=%v path=%s body=%s", off, err, path, body)
	}
}
