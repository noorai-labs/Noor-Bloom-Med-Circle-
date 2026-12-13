package control

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"testing"
	"time"
)

func TestSignMatchesBackend(t *testing.T) {
	// Expected value computed with the same string as backend/voice-agent/security.ts.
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
