// Package config loads worker settings from the environment. Nothing here has a
// production default for secrets or limits that the control plane owns.
package config

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
)

type Config struct {
	Env             string // "production" refuses dev-only features
	WorkerID        string
	WorkerSecret    string
	ControlURL      string // Cloudflare API base, e.g. https://api.example.com
	TicketPublicKey []byte // Ed25519 SPKI DER
	ListenAddr      string // HTTPS/WS listener behind Caddy
	MetricsAddr     string // private: health, readiness, metrics
	UDPPortMin      uint16
	UDPPortMax      uint16
	PublicIP        string // advertised ICE host candidate (NAT 1:1)
	MaxCalls        int
	RedisURL        string
	HeartbeatEvery  time.Duration
	DrainTimeout    time.Duration
	Build           string

	DeepgramKey   string
	GeminiKey     string
	SarvamKey     string
	CartesiaKey   string
	CartesiaVoice string

	SileroModelPath string
	ONNXLibPath     string
	HushModelDir    string              // empty disables noise suppression
	HushStrength    float32             // 0..1 blend of denoised over original audio
	Turn            vad.TurnConfig      // SILERO_VAD_* tuning
	Interrupt       vad.InterruptConfig // INTERRUPTION_* barge-in gate
	AllowDevVAD     bool                // energy VAD, development only
	AllowMock       bool                // mock providers, development only
}

func get(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

// floatEnv falls back to def when unset or unparsable.
func floatEnv(k string, def float64) float64 {
	if f, err := strconv.ParseFloat(get(k, ""), 32); err == nil {
		return f
	}
	return def
}

func intEnv(k string, def int) (int, error) {
	v := get(k, "")
	if v == "" {
		return def, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, fmt.Errorf("%s must be an integer", k)
	}
	return n, nil
}

// Load reads and validates the environment.
func Load() (*Config, error) {
	c := &Config{
		Env:             get("VOICE_ENV", "development"),
		WorkerID:        get("VOICE_WORKER_ID", ""),
		WorkerSecret:    get("VOICE_WORKER_SECRET", ""),
		ControlURL:      strings.TrimRight(get("VOICE_CONTROL_URL", ""), "/"),
		ListenAddr:      get("VOICE_LISTEN_ADDR", ":8443"),
		MetricsAddr:     get("VOICE_METRICS_ADDR", "127.0.0.1:9090"),
		PublicIP:        get("VOICE_PUBLIC_IP", ""),
		RedisURL:        get("REDIS_URL", ""),
		Build:           get("VOICE_BUILD", "dev"),
		DeepgramKey:     get("DEEPGRAM_API_KEY", ""),
		GeminiKey:       get("GEMINI_API_KEY", ""),
		SarvamKey:       get("SARVAM_API_KEY", ""),
		CartesiaKey:     get("CARTESIA_API_KEY", ""),
		CartesiaVoice:   get("CARTESIA_VOICE_ID", ""),
		SileroModelPath: get("SILERO_MODEL_PATH", "/opt/bloom/silero_vad.onnx"),
		ONNXLibPath:     get("ONNXRUNTIME_LIB", "/usr/lib/libonnxruntime.so"),
		HushModelDir:    get("HUSH_MODEL_DIR", ""),
		HushStrength:    float32(min(1, max(0, floatEnv("HUSH_STRENGTH", 0.5)))),
	}
	var err error
	if c.MaxCalls, err = intEnv("VOICE_MAX_CALLS", 10); err != nil {
		return nil, err
	}
	if err = c.loadTurn(); err != nil {
		return nil, err
	}
	pmin, err := intEnv("VOICE_UDP_PORT_MIN", 50000)
	if err != nil {
		return nil, err
	}
	pmax, err := intEnv("VOICE_UDP_PORT_MAX", 50199)
	if err != nil {
		return nil, err
	}
	hb, err := intEnv("VOICE_HEARTBEAT_SECONDS", 5)
	if err != nil {
		return nil, err
	}
	drain, err := intEnv("VOICE_DRAIN_SECONDS", 660)
	if err != nil {
		return nil, err
	}
	c.UDPPortMin, c.UDPPortMax = uint16(pmin), uint16(pmax)
	c.HeartbeatEvery = time.Duration(hb) * time.Second
	c.DrainTimeout = time.Duration(drain) * time.Second
	prod := c.Env == "production"
	c.AllowDevVAD = !prod && get("VOICE_DEV_VAD", "") == "true"
	c.AllowMock = !prod && get("VOICE_ALLOW_MOCK_PROVIDERS", "") == "true"
	if key := get("VOICE_TICKET_PUBLIC_KEY", ""); key != "" {
		if c.TicketPublicKey, err = base64.StdEncoding.DecodeString(key); err != nil {
			return nil, errors.New("VOICE_TICKET_PUBLIC_KEY must be base64 SPKI DER")
		}
	}

	var missing []string
	for k, v := range map[string]string{
		"VOICE_WORKER_ID": c.WorkerID, "VOICE_WORKER_SECRET": c.WorkerSecret,
		"VOICE_CONTROL_URL": c.ControlURL, "VOICE_TICKET_PUBLIC_KEY": string(c.TicketPublicKey),
	} {
		if v == "" {
			missing = append(missing, k)
		}
	}
	if len(missing) > 0 {
		return nil, fmt.Errorf("missing required settings: %s", strings.Join(missing, ", "))
	}
	if len(c.WorkerSecret) < 32 {
		return nil, errors.New("VOICE_WORKER_SECRET must be at least 32 characters")
	}
	if prod && !strings.HasPrefix(c.ControlURL, "https://") {
		return nil, errors.New("VOICE_CONTROL_URL must use https in production")
	}
	if prod && c.RedisURL == "" {
		return nil, errors.New("REDIS_URL is required in production")
	}
	if c.MaxCalls < 1 || pmin < 1024 || pmax < pmin {
		return nil, errors.New("invalid VOICE_MAX_CALLS or UDP port range")
	}
	return c, nil
}

// loadTurn reads VAD and interruption tuning. Unset values keep today's behaviour.
func (c *Config) loadTurn() error {
	t := vad.DefaultTurnConfig()
	th := float32(floatEnv("SILERO_VAD_THRESHOLD", float64(t.SpeechThreshold)))
	if th <= 0 || th > 1 {
		return fmt.Errorf("SILERO_VAD_THRESHOLD must be in (0, 1]")
	}
	// Hysteresis: a voiced run continues until the probability drops below threshold - margin.
	t.SpeechThreshold = th
	t.SilenceThreshold = max(0, th-float32(floatEnv("SILERO_VAD_ONSET_MARGIN", float64(th-t.SilenceThreshold))))
	t.MinRMS = float32(floatEnv("SILERO_VAD_MIN_RMS", 0))
	t.SpeechRMSMin = float32(floatEnv("SILERO_VAD_SPEECH_RMS_MIN", 0))
	frames, err := intEnv("SILERO_VAD_MIN_SPEECH_FRAMES", int(t.MinSpeech/(32*time.Millisecond)))
	if err != nil {
		return err
	}
	t.MinSpeech = time.Duration(max(1, frames)) * 32 * time.Millisecond // one Silero window is 32 ms
	if t.MinSilenceWindows, err = intEnv("SILERO_VAD_MIN_SILENCE_FRAMES", t.MinSilenceWindows); err != nil {
		return err
	}
	c.Turn = t

	i := vad.InterruptConfig{HardWords: vad.DefaultHardWords}
	if i.MinWords, err = intEnv("INTERRUPTION_MIN_WORD_COUNT", 0); err != nil {
		return err
	}
	if i.Sensitivity, err = intEnv("INTERRUPTION_SENSITIVITY", 0); err != nil {
		return err
	}
	if v := get("INTERRUPTION_HARD_WORDS", ""); v != "" {
		i.HardWords = nil
		for _, w := range strings.Split(v, ",") {
			if w = strings.ToLower(strings.TrimSpace(w)); w != "" {
				i.HardWords = append(i.HardWords, w)
			}
		}
	}
	c.Interrupt = i
	return nil
}
