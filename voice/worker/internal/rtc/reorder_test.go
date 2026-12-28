package rtc

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/pion/rtp"
	"github.com/pion/webrtc/v4"
)

func TestReorder(t *testing.T) {
	r := &reorder{wait: 300 * time.Millisecond}
	at := time.Now()
	push := func(ms int, seqs ...uint16) string {
		var got []uint16
		for _, s := range seqs {
			for _, p := range r.push(&rtp.Packet{Header: rtp.Header{SequenceNumber: s}}, at.Add(time.Duration(ms)*time.Millisecond)) {
				got = append(got, p.SequenceNumber)
			}
		}
		return fmt.Sprint(got)
	}
	for _, tc := range []struct {
		name string
		ms   int
		in   []uint16
		want string
	}{
		{"in order over the wrap", 0, []uint16{65534, 65535, 0}, "[65534 65535 0]"},
		{"held behind a gap", 20, []uint16{3, 4}, "[]"},
		{"resent packets fill it", 120, []uint16{1, 2}, "[1 2 3 4]"},
		{"duplicates and stragglers are dropped", 140, []uint16{2, 4}, "[]"},
		{"held again", 200, []uint16{7}, "[]"},
		{"given up after the wait", 500, []uint16{8}, "[7 8]"},
		{"a resend that is too late", 520, []uint16{5, 9}, "[9]"},
	} {
		if got := push(tc.ms, tc.in...); got != tc.want {
			t.Fatalf("%s: got %s, want %s", tc.name, got, tc.want)
		}
	}
	if r.lost != 2 || r.recovered != 2 {
		t.Fatalf("lost %d recovered %d, want 2 and 2", r.lost, r.recovered)
	}
}

func TestAudioResendIsNegotiated(t *testing.T) {
	for _, asks := range []bool{true, false} {
		client, _ := webrtc.NewPeerConnection(webrtc.Configuration{})
		defer client.Close()
		track, _ := webrtc.NewTrackLocalStaticSample(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus}, "a", "b")
		_, _ = client.AddTrack(track)
		offer, err := client.CreateOffer(nil)
		if err != nil {
			t.Fatal(err)
		}
		if asks {
			offer.SDP = strings.Replace(offer.SDP, "a=rtpmap:111 opus/48000/2\r\n", "a=rtpmap:111 opus/48000/2\r\na=rtcp-fb:111 nack\r\n", 1)
		}
		pc, err := (&Server{}).webrtcAPI().NewPeerConnection(webrtc.Configuration{})
		if err != nil {
			t.Fatal(err)
		}
		defer pc.Close()
		if err := pc.SetRemoteDescription(offer); err != nil {
			t.Fatal(err)
		}
		answer, err := pc.CreateAnswer(nil)
		if err != nil {
			t.Fatal(err)
		}
		if got := strings.Contains(answer.SDP, "a=rtcp-fb:111 nack"); got != asks {
			t.Fatalf("app asks for resends: %v, server agrees: %v", asks, got)
		}
	}
}
