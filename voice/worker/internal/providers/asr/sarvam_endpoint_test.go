package asr

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

func TestSarvamDeliversEmptyFinal(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.CloseNow()
		var flush struct{ Type string }
		if err := wsjson.Read(ctx, conn, &flush); err != nil || flush.Type != "flush" {
			t.Errorf("expected flush, got %q, %v", flush.Type, err)
			return
		}
		if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"data","data":{"transcript":""}}`)); err != nil {
			t.Error(err)
		}
	}))
	defer server.Close()
	p := Sarvam{Key: "fake", Endpoint: "ws" + strings.TrimPrefix(server.URL, "http")}
	stream, err := p.Open(ctx, "en-IN", "")
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	if err := stream.Finalize(); err != nil {
		t.Fatal(err)
	}
	select {
	case got, ok := <-stream.Results():
		if !ok || got != (Result{Final: true}) {
			t.Fatalf("empty final missing: %+v, open=%t", got, ok)
		}
	case <-ctx.Done():
		t.Fatal("timed out waiting for the empty final")
	}
}
