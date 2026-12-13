// Command worker is the Bloom live voice worker: one process, many calls.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/audio"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/config"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/denoise"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/pipeline"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/rtc"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/session"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
	"github.com/redis/go-redis/v9"
)

func main() {
	// `worker healthcheck` is the container probe: no shell or curl in the image.
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		addr := os.Getenv("VOICE_METRICS_ADDR")
		if addr == "" {
			addr = "127.0.0.1:9090"
		}
		res, err := (&http.Client{Timeout: 3 * time.Second}).Get("http://" + addr + "/healthz")
		if err != nil || res.StatusCode != http.StatusOK {
			os.Exit(1)
		}
		os.Exit(0)
	}
	// VOICE_LOG_FILE also appends readable text logs to a host file (rotated by logrotate).
	// VOICE_LOG_TRANSCRIPTS=true adds caller and assistant text to that file only, never stdout.
	log := observability.NewLogger(os.Stdout)
	var transcripts *slog.Logger
	if path := os.Getenv("VOICE_LOG_FILE"); path != "" {
		f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
		if err != nil {
			fmt.Fprintln(os.Stderr, "VOICE_LOG_FILE:", err)
			os.Exit(1)
		}
		defer f.Close()
		text := observability.NewReadable(f, slog.LevelInfo)
		log = slog.New(observability.Tee{log.Handler(), text})
		if os.Getenv("VOICE_LOG_TRANSCRIPTS") == "true" {
			transcripts = slog.New(text).With("log", "transcript")
		}
	}
	if err := run(log, transcripts); err != nil {
		log.Error("worker stopped", "err", err.Error())
		os.Exit(1)
	}
}

func run(log, transcripts *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	prod := cfg.Env == "production"
	metrics := observability.NewMetrics()

	// Providers: real ones only when their key is set; mocks only outside production.
	provs := pipeline.Providers{ASR: map[string]asr.Provider{}, LLM: map[string]llm.Provider{}, TTS: map[string]tts.Provider{}}
	if cfg.DeepgramKey != "" {
		provs.ASR["deepgram"] = &asr.Deepgram{Key: cfg.DeepgramKey}
	}
	if cfg.GeminiKey != "" {
		level := os.Getenv("GEMINI_THINKING_LEVEL") // gemini-3* only: minimal|low|medium|high
		if level == "" {
			level = "low" // medium pushed the first token past the 4 s LLM timeout on live calls
		}
		provs.LLM["gemini_flash"] = &llm.Gemini{Key: cfg.GeminiKey, ThinkingLevel: level, HTTP: &http.Client{Timeout: 30 * time.Second}}
	}
	if cfg.SarvamKey != "" {
		// Empty = reasoning off ("none"), the low-latency choice for voice; or low, medium, high.
		provs.LLM["sarvam"] = &llm.Sarvam{Key: cfg.SarvamKey, ReasoningEffort: os.Getenv("SARVAM_REASONING_EFFORT"), HTTP: &http.Client{Timeout: 30 * time.Second}}
	}
	if cfg.CartesiaKey != "" {
		version := os.Getenv("CARTESIA_VERSION")
		if version == "" {
			version = "2026-08-14"
		}
		// Empty: sonic-3.6 infers emotion, pacing and pauses from each sentence (the
		// natural default; a fixed emotion made every line sound the same). Cartesia
		// documents explicit emotions as English-only beta.
		emotion := os.Getenv("CARTESIA_EMOTION")
		provs.TTS["cartesia"] = &tts.Cartesia{Key: cfg.CartesiaKey, Version: version, Emotion: emotion, HTTP: &http.Client{Timeout: 30 * time.Second}}
	}
	if cfg.AllowMock {
		provs.ASR["mock"] = &asr.Mock{Script: []string{"I want to book a doctor", "yes"}}
		provs.LLM["mock"] = &llm.Mock{}
		provs.TTS["mock"] = &tts.Mock{Realtime: true}
	}
	implemented := map[string]map[string]bool{router.ASR: {}, router.LLM: {}, router.TTS: {}}
	for n := range provs.ASR {
		implemented[router.ASR][n] = true
	}
	for n := range provs.LLM {
		implemented[router.LLM][n] = true
	}
	for n := range provs.TTS {
		implemented[router.TTS][n] = true
	}

	var vadFactory vad.Factory
	if s, err := vad.NewSilero(cfg.ONNXLibPath, cfg.SileroModelPath); err == nil {
		vadFactory = s
	} else if cfg.AllowDevVAD {
		log.Warn("using development energy VAD", "reason", err.Error())
		vadFactory = vad.Energy{Threshold: 0.02}
	} else {
		return fmt.Errorf("silero VAD unavailable: %w", err)
	}
	// Noise suppression is optional: a missing model logs and the call runs on raw audio.
	var ns denoise.Factory
	nsName := "off"
	if cfg.HushModelDir == "" {
		log.Info("noise suppression off", "reason", "HUSH_MODEL_DIR not set")
	} else {
		if h, err := denoise.NewHush(cfg.HushModelDir, cfg.HushStrength); err == nil {
			ns, nsName = h, fmt.Sprintf("hush strength=%.2f", cfg.HushStrength)
			log.Info("noise suppression loaded", "model", h.Name(), "dir", cfg.HushModelDir, "strength", cfg.HushStrength, "sample_rate", 16000, "frame_ms", 10)
		} else {
			log.Warn("noise suppression unavailable", "err", err.Error())
		}
	}
	t := cfg.Turn
	log.Info("turn settings loaded", "vad_threshold", fmt.Sprintf("%.2f", t.SpeechThreshold), "vad_release", fmt.Sprintf("%.2f", t.SilenceThreshold),
		"min_rms", t.MinRMS, "speech_rms_min", t.SpeechRMSMin, "min_speech", t.MinSpeech, "silence_windows", t.MinSilenceWindows,
		"interrupt_min_words", cfg.Interrupt.MinWords, "interrupt_sensitivity", cfg.Interrupt.Sensitivity, "hard_words", strings.Join(cfg.Interrupt.HardWords, ","))
	if !audio.CodecAvailable {
		if prod {
			return errors.New("opus codec not compiled in (build with -tags opus)")
		}
		log.Warn("opus not compiled in: calls will be refused")
	}

	// Checkpoints and cross-worker probe lock.
	rt := router.New()
	var store session.Store = &session.Memory{}
	if cfg.RedisURL != "" {
		opt, err := redis.ParseURL(cfg.RedisURL)
		if err != nil {
			return errors.New("invalid REDIS_URL")
		}
		r := &session.Redis{C: redis.NewClient(opt)}
		store, rt.Lock = r, r
	} else if prod {
		return errors.New("REDIS_URL is required in production")
	}
	rt.OnChange = func(k, s string) {
		metrics.Inc("breaker_changes_total", "state", s)
		log.Warn("circuit changed", "route", k, "state", s)
	}
	rt.Probe = func(ctx context.Context, stage string, e router.Entry, lang string) error {
		switch stage {
		case router.ASR:
			return provs.ASR[e.Provider].Probe(ctx, lang, e.Model)
		case router.LLM:
			return provs.LLM[e.Provider].Probe(ctx, e.Model)
		default:
			return provs.TTS[e.Provider].Probe(ctx, e.Model, e.Voice, lang)
		}
	}

	ctrl := control.New(cfg.ControlURL, cfg.WorkerID, cfg.WorkerSecret)
	routes := &router.Store{}
	srv := &rtc.Server{
		WorkerID: cfg.WorkerID, TicketKey: cfg.TicketPublicKey, Control: ctrl, Implemented: implemented,
		Codec:    rtc.Codec{NewDecoder: audio.NewDecoder, NewEncoder: audio.NewEncoder},
		MaxCalls: cfg.MaxCalls, PortMin: cfg.UDPPortMin, PortMax: cfg.UDPPortMax, PublicIP: cfg.PublicIP,
		AllowOrigins: splitList(os.Getenv("VOICE_ALLOWED_ORIGINS")), Metrics: metrics, Log: log,
		Deps: pipeline.Deps{
			Control: ctrl, Router: rt, Providers: provs, VAD: vadFactory, Denoise: ns, Greetings: &sync.Map{}, Store: store,
			Metrics: metrics, Log: log, Transcripts: transcripts, Turn: cfg.Turn, Interrupt: cfg.Interrupt,
		},
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	var lastControlOK atomic.Int64
	var connected atomic.Bool // logs connect/disconnect transitions only, not every heartbeat
	refresh := func(version int) {
		v, raw, err := fetchConfig(ctx, cfg)
		if err != nil {
			log.Warn("route config refresh failed", "err", err.Error())
			return
		}
		if cur := routes.Get(); cur != nil && cur.Version == v {
			return
		}
		if err := routes.Update(v, raw, implemented); err != nil {
			log.Error("route config rejected, keeping last valid", "version", v, "err", err.Error())
			return
		}
		// One line per language: the first enabled model for each stage.
		for lang, stages := range routes.Get().Routes {
			pick := func(stage string) string {
				for _, e := range stages[stage] {
					if e.Enabled {
						return e.Provider + "/" + e.Model
					}
				}
				return "none"
			}
			log.Info("route config loaded", "version", v, "lang", lang, "asr", pick(router.ASR), "llm", pick(router.LLM), "tts", pick(router.TTS))
		}
	}
	refresh(0)

	beat := func(state string) {
		b := control.Heartbeat{State: state, MaxCalls: cfg.MaxCalls, ActiveCalls: srv.Active(), Build: cfg.Build}
		if p := metrics.Quantile("first_audio", 0.95, "lang", "en-IN"); p == p { // not NaN
			v := int(p)
			b.P95FirstAudioMs = &v
		}
		b.CPU = cpuPercent()
		qp := srv.QueuePressure()
		b.QueuePressure = &qp
		hctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		reply, err := ctrl.Heartbeat(hctx, b)
		if err != nil {
			metrics.Inc("heartbeat_failed_total")
			if connected.Swap(false) {
				log.Warn("control plane disconnected", "err", err.Error())
			}
			return
		}
		lastControlOK.Store(time.Now().UnixMilli())
		if !connected.Swap(true) {
			log.Info("control plane connected", "control", cfg.ControlURL, "worker", cfg.WorkerID, "active_calls", b.ActiveCalls, "max_calls", cfg.MaxCalls)
		}
		if reply.RouteVersion != nil && (routes.Get() == nil || routes.Get().Version != *reply.RouteVersion) {
			go refresh(*reply.RouteVersion)
		}
	}

	go every(ctx, cfg.HeartbeatEvery, func() { beat("ready") })
	go every(ctx, 30*time.Second, func() { refresh(0) })
	go every(ctx, 2*time.Second, func() { rt.ProbeOpen(ctx, routes.Get()) })

	// Private listener: health, readiness, metrics. Bind to localhost or a private network.
	priv := http.NewServeMux()
	priv.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "ok") })
	priv.HandleFunc("/readyz", func(w http.ResponseWriter, _ *http.Request) {
		fresh := time.Since(time.UnixMilli(lastControlOK.Load())) < 3*cfg.HeartbeatEvery
		if srv.Draining() || !fresh || routes.Get() == nil || !audio.CodecAvailable {
			http.Error(w, "not ready", http.StatusServiceUnavailable)
			return
		}
		io.WriteString(w, "ready")
	})
	priv.HandleFunc("/metrics", func(w http.ResponseWriter, _ *http.Request) {
		metrics.Set("active_calls", float64(srv.Active()))
		metrics.WriteText(w)
	})
	privSrv := &http.Server{Addr: cfg.MetricsAddr, Handler: priv, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = privSrv.ListenAndServe() }()

	pubSrv := &http.Server{Addr: cfg.ListenAddr, Handler: srv, ReadHeaderTimeout: 5 * time.Second}
	cert, key := os.Getenv("VOICE_TLS_CERT"), os.Getenv("VOICE_TLS_KEY")
	if prod && (cert == "" || key == "") {
		return errors.New("VOICE_TLS_CERT and VOICE_TLS_KEY are required in production")
	}
	errc := make(chan error, 1)
	go func() {
		if cert != "" {
			errc <- pubSrv.ListenAndServeTLS(cert, key)
		} else {
			errc <- pubSrv.ListenAndServe()
		}
	}()
	log.Info("voice worker started", "worker", cfg.WorkerID, "listen", cfg.ListenAddr, "vad", vadFactory.Name(), "denoise", nsName, "codec", audio.CodecAvailable)

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}

	// Drain: tell the control plane first so no new calls are assigned, then let calls finish.
	srv.Drain()
	beat("draining")
	deadline := time.Now().Add(cfg.DrainTimeout)
	for srv.Active() > 0 && time.Now().Before(deadline) {
		time.Sleep(time.Second)
		beat("draining")
	}
	beat("stopped")
	sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = pubSrv.Shutdown(sctx)
	_ = privSrv.Shutdown(sctx)
	log.Info("voice worker drained", "remaining", srv.Active())
	return nil
}

// fetchConfig is the one signed GET the worker makes outside control.Client.
func fetchConfig(ctx context.Context, cfg *config.Config) (int, []byte, error) {
	const path = "/v1/voice/config"
	rctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(rctx, "GET", cfg.ControlURL+path, nil)
	if err != nil {
		return 0, nil, err
	}
	ts := strconv.FormatInt(time.Now().UnixMilli(), 10)
	req.Header.Set("X-Voice-Worker", cfg.WorkerID)
	req.Header.Set("X-Voice-Timestamp", ts)
	req.Header.Set("X-Voice-Signature", control.Sign(cfg.WorkerSecret, "GET", path, ts, nil))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 0, nil, fmt.Errorf("config: %s", res.Status)
	}
	var body struct {
		Version int             `json:"version"`
		Config  json.RawMessage `json:"config"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return 0, nil, err
	}
	return body.Version, body.Config, nil
}

func every(ctx context.Context, d time.Duration, fn func()) {
	fn()
	t := time.NewTicker(d)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			fn()
		}
	}
}

func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
