//go:build opus

package audio

import "gopkg.in/hraban/opus.v2"

type opusDecoder struct{ d *opus.Decoder }
type opusEncoder struct{ e *opus.Encoder }

// NewDecoder returns a 48 kHz mono libopus decoder.
func NewDecoder() (Decoder, error) {
	d, err := opus.NewDecoder(InRate, 1)
	if err != nil {
		return nil, err
	}
	return &opusDecoder{d}, nil
}

// NewEncoder returns a 48 kHz mono VoIP encoder with in-band FEC for lossy links.
func NewEncoder() (Encoder, error) {
	e, err := opus.NewEncoder(InRate, 1, opus.AppVoIP)
	if err != nil {
		return nil, err
	}
	_ = e.SetInBandFEC(true)
	_ = e.SetPacketLossPerc(5)
	return &opusEncoder{e}, nil
}

func (o *opusDecoder) Decode(p []byte, pcm []int16) (int, error)   { return o.d.Decode(p, pcm) }
func (o *opusEncoder) Encode(pcm []int16, out []byte) (int, error) { return o.e.Encode(pcm, out) }

const CodecAvailable = true
