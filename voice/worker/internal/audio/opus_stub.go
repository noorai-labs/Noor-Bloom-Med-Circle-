//go:build !opus

package audio

// Without libopus the worker can run the pipeline (tests, pipeline load test)
// but refuses WebRTC calls. Production images build with -tags opus.
func NewDecoder() (Decoder, error) { return nil, ErrNoCodec }
func NewEncoder() (Encoder, error) { return nil, ErrNoCodec }

const CodecAvailable = false
