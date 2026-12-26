//go:build opus

package audio

import "gopkg.in/hraban/opus.v2"

type opusDecoder struct{ d *opus.Decoder }
type opusEncoder struct{ e *opus.Encoder }

func NewDecoder() (Decoder, error) {
	d, err := opus.NewDecoder(InRate, 1)
	if err != nil {
		return nil, err
	}
	return &opusDecoder{d}, nil
}

func NewEncoder() (Encoder, error) {
	e, err := opus.NewEncoder(InRate, 1, opus.AppAudio)
	if err != nil {
		return nil, err
	}
	if err := e.SetBitrate(48000); err != nil {
		return nil, err
	}
	if err := e.SetInBandFEC(true); err != nil {
		return nil, err
	}
	if err := e.SetPacketLossPerc(5); err != nil {
		return nil, err
	}
	return &opusEncoder{e}, nil
}

func (o *opusDecoder) Decode(p []byte, pcm []int16) (int, error)   { return o.d.Decode(p, pcm) }
func (o *opusEncoder) Encode(pcm []int16, out []byte) (int, error) { return o.e.Encode(pcm, out) }

const CodecAvailable = true
