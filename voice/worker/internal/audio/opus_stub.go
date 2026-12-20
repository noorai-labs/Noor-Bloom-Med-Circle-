//go:build !opus

package audio

func NewDecoder() (Decoder, error) { return nil, ErrNoCodec }
func NewEncoder() (Encoder, error) { return nil, ErrNoCodec }

const CodecAvailable = false
