package asr

import (
	"errors"
	"testing"
)

func TestSarvamDeliversEmptyFinal(t *testing.T) {
	ctx, p := sarvamServer(t, func(peer *sarvamPeer) {
		peer.send(sarvamBegin)
		peer.expect("speech_start", "audio_input", "speech_end")
		peer.send(`{"event":"transcript.final","utterance_idx":0,"text":""}`)
		_, _, _ = peer.conn.Read(peer.ctx)
	})
	stream, err := p.Open(ctx, "en-IN", "")
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	if err := errors.Join(stream.Send(make([]byte, 640)), stream.Finalize()); err != nil {
		t.Fatal(err)
	}
	expectResult(t, ctx, stream, Result{Final: true})
}
