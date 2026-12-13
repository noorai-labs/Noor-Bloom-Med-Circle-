// Command loadtest runs synthetic concurrent calls.
//
//	go run ./cmd/loadtest -mode=pipeline -calls=1,5,10
//
// Pipeline mode drives the real call pipeline in process with mock providers,
// a fake control plane and the development energy VAD. It measures the worker's
// own scheduling: turn detection, barge-in, first audio, CPU, heap and queue
// pressure. It does NOT measure network, WebRTC, real ASR/LLM/TTS or Silero.
// WebRTC mode is pending: see voice/loadtest/README.md.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"math"
	"os"
	"runtime"
	"runtime/metrics"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/control"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/observability"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/pipeline"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/router"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/session"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/vad"
)

func main() {
	mode := flag.String("mode", "pipeline", "pipeline | webrtc")
	calls := flag.String("calls", "1,5,10", "concurrent call counts")
	out := flag.String("out", "", "also write the markdown report here")
	flag.Parse()
	if *mode != "pipeline" {
		fmt.Fprintln(os.Stderr, "webrtc mode is not implemented yet; see voice/loadtest/README.md")
		os.Exit(2)
	}
	var report strings.Builder
	report.WriteString("| Calls | First audio p50 / p95 (ms) | End of turn p50 / p95 (ms) | Barge-in stop p50 / p95 (ms) | False turns | Errors | CPU (s) | Peak heap (MB) | Peak queue (%) |\n|---|---|---|---|---|---|---|---|---|\n")
	for _, s := range strings.Split(*calls, ",") {
		n, err := strconv.Atoi(strings.TrimSpace(s))
		if err != nil || n < 1 {
			fmt.Fprintln(os.Stderr, "bad -calls")
			os.Exit(2)
		}
		r := runBatch(n)
		line := fmt.Sprintf("| %d | %.0f / %.0f | %.0f / %.0f | %.0f / %.0f | %d | %d | %.2f | %.1f | %d |\n",
			n, r.firstP50, r.firstP95, r.eotP50, r.eotP95, r.bargeP50, r.bargeP95, r.falseTurns, r.errors, r.cpu, r.heapMB, r.queue)
		report.WriteString(line)
		fmt.Print(line)
	}
	if *out != "" {
		_ = os.WriteFile(*out, []byte(report.String()), 0o644)
	}
}

type result struct {
	firstP50, firstP95, eotP50, eotP95, bargeP50, bargeP95 float64
	falseTurns, errors, queue                              int
	cpu, heapMB                                            float64
}

func runBatch(n int) result {
	m := observability.NewMetrics()
	rt := router.New()
	var barge []float64
	var mu sync.Mutex
	var falseTurns, errs atomic.Int64
	var peakQueue atomic.Int64
	var peakHeap atomic.Uint64
	cpu0 := cpuSeconds()

	stopSample := make(chan struct{})
	go func() {
		var ms runtime.MemStats
		for {
			select {
			case <-stopSample:
				return
			case <-time.After(100 * time.Millisecond):
				runtime.ReadMemStats(&ms)
				if ms.HeapInuse > peakHeap.Load() {
					peakHeap.Store(ms.HeapInuse)
				}
			}
		}
	}()

	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			d, err := oneCall(i, m, rt, &peakQueue, &falseTurns)
			if err != nil {
				errs.Add(1)
				return
			}
			mu.Lock()
			barge = append(barge, d)
			mu.Unlock()
		}(i)
	}
	wg.Wait()
	close(stopSample)
	sort.Float64s(barge)
	return result{
		firstP50: m.Quantile("first_audio", 0.5, "lang", "en-IN"), firstP95: m.Quantile("first_audio", 0.95, "lang", "en-IN"),
		eotP50: m.Quantile("end_of_turn", 0.5, "lang", "en-IN"), eotP95: m.Quantile("end_of_turn", 0.95, "lang", "en-IN"),
		bargeP50: quantile(barge, 0.5), bargeP95: quantile(barge, 0.95),
		falseTurns: int(falseTurns.Load()), errors: int(errs.Load()), queue: int(peakQueue.Load()),
		cpu: cpuSeconds() - cpu0, heapMB: float64(peakHeap.Load()) / (1 << 20),
	}
}

// fakeTransport records events and acknowledges playback like the app does.
type fakeTransport struct {
	mu     sync.Mutex
	call   *pipeline.Call
	events chan map[string]any
}

func (t *fakeTransport) SendEvent(ev map[string]any) {
	if ev["type"] == "segment_end" {
		t.mu.Lock()
		c := t.call
		t.mu.Unlock()
		if c != nil {
			b, _ := json.Marshal(map[string]any{"type": "played", "turn": ev["turn"], "seq": ev["seq"]})
			c.ClientMessage(b)
		}
	}
	select {
	case t.events <- ev:
	default:
	}
}

func (t *fakeTransport) WriteAudio([]int16) error { return nil }

// oneCall: greeting, then "Tell me a ... story please" with a 600 ms mid-sentence
// pause, then an interruption while Bloom answers. Returns barge-in stop latency (ms).
func oneCall(i int, m *observability.Metrics, rt *router.Router, peakQueue, falseTurns *atomic.Int64) (float64, error) {
	routes := &router.Config{
		Version: 1,
		Routes: map[string]map[string][]router.Entry{"en-IN": {
			router.ASR: {{Provider: "mock", Model: "m", Enabled: true}},
			router.LLM: {{Provider: "mock", Model: "m", Enabled: true}},
			router.TTS: {{Provider: "mock", Model: "m", Enabled: true}},
		}},
		Policy: map[string]router.StagePolicy{
			router.ASR: {TimeoutMs: 2000, MaxRetries: 1, BreakerFailures: 3, BreakerCooldownMs: 5000},
			router.LLM: {TimeoutMs: 3000, MaxRetries: 1, BreakerFailures: 3, BreakerCooldownMs: 5000},
			router.TTS: {TimeoutMs: 2000, MaxRetries: 1, BreakerFailures: 3, BreakerCooldownMs: 5000},
		},
	}
	deps := pipeline.Deps{
		Control: &fakeControl{}, Router: rt, VAD: vad.Energy{Threshold: 0.02}, Store: &session.Memory{},
		Metrics: m, Log: observability.NewLogger(io.Discard), Turn: vad.DefaultTurnConfig(),
		Providers: pipeline.Providers{
			// Per call, so scripted phrases do not interleave across calls.
			ASR: map[string]asr.Provider{"mock": &asr.Mock{Script: []string{"Tell me a", "story please", "thanks"}, Latency: 120 * time.Millisecond}},
			LLM: map[string]llm.Provider{"mock": &llm.Mock{FirstToken: 300 * time.Millisecond, TokenGap: 15 * time.Millisecond}},
			TTS: map[string]tts.Provider{"mock": &tts.Mock{FirstAudio: 120 * time.Millisecond, Realtime: true}},
		},
	}
	now := time.Now()
	tr := &fakeTransport{events: make(chan map[string]any, 512)}
	c, err := pipeline.Start(context.Background(), deps, pipeline.Params{
		SessionID: fmt.Sprintf("vs_loadtest_%04d_xxxxxxxx", i), Generation: 1, Grant: "g", Language: "en-IN",
		DeadlineMs: now.Add(10 * time.Minute).UnixMilli(), LeaseExpires: now.Add(20 * time.Second).UnixMilli(),
		Limits: control.Limits{LeaseTTLMs: 20000, IdleTimeoutMs: 60000, MaxSessionMs: 600000}, Routes: routes,
	}, tr)
	if err != nil {
		return 0, err
	}
	tr.mu.Lock()
	tr.call = c
	tr.mu.Unlock()
	defer func() {
		c.End("user_end")
		<-c.Done()
	}()

	// Microphone: real-time 20 ms frames. Speech is a tone, silence is zeros.
	var talking atomic.Bool
	micCtx, micStop := context.WithCancel(context.Background())
	defer micStop()
	go func() {
		t := time.NewTicker(20 * time.Millisecond)
		defer t.Stop()
		var phase float64
		for {
			select {
			case <-micCtx.Done():
				return
			case <-t.C:
			}
			f := make([]int16, 960)
			if talking.Load() {
				for k := range f {
					f[k] = int16(9000 * math.Sin(phase))
					phase += 2 * math.Pi * 200 / 48000
				}
			}
			c.PushAudio(f)
			if q := int64(c.QueuePressure()); q > peakQueue.Load() {
				peakQueue.Store(q)
			}
		}
	}()

	wait := func(match func(map[string]any) bool, d time.Duration) (map[string]any, error) {
		deadline := time.After(d)
		for {
			select {
			case ev := <-tr.events:
				if ev["type"] == "transcript" && ev["final"] == true && ev["text"] == "Tell me a" {
					falseTurns.Add(1) // the mid-sentence pause ended the turn
				}
				if match(ev) {
					return ev, nil
				}
			case <-deadline:
				return nil, fmt.Errorf("timeout")
			}
		}
	}
	is := func(typ string) func(map[string]any) bool {
		return func(e map[string]any) bool { return e["type"] == typ }
	}

	// Greeting plays out first.
	if _, err := wait(is("segment_end"), 15*time.Second); err != nil {
		return 0, err
	}
	time.Sleep(300 * time.Millisecond)
	talking.Store(true)
	time.Sleep(700 * time.Millisecond)
	talking.Store(false)
	time.Sleep(600 * time.Millisecond) // mid-sentence pause: must not end the turn
	talking.Store(true)
	time.Sleep(700 * time.Millisecond)
	talking.Store(false)
	if _, err := wait(func(e map[string]any) bool {
		return e["type"] == "segment" && strings.HasPrefix(fmt.Sprint(e["text"]), "Here is")
	}, 15*time.Second); err != nil {
		return 0, err
	}
	time.Sleep(700 * time.Millisecond) // Bloom is speaking now
	onset := time.Now()
	talking.Store(true)
	if _, err := wait(is("stop"), 5*time.Second); err != nil {
		return 0, err
	}
	stopped := time.Since(onset)
	time.Sleep(300 * time.Millisecond)
	talking.Store(false)
	// The interruption is transcribed and answered.
	if _, err := wait(func(e map[string]any) bool { return e["type"] == "transcript" && e["final"] == true }, 10*time.Second); err != nil {
		return 0, err
	}
	return float64(stopped.Microseconds()) / 1000, nil
}

type fakeControl struct{}

func (fakeControl) Heartbeat(context.Context, control.Heartbeat) (control.HeartbeatReply, error) {
	return control.HeartbeatReply{}, nil
}
func (fakeControl) Redeem(context.Context, string) (*control.Redemption, error) { return nil, nil }
func (fakeControl) Renew(context.Context, string, int) (*control.Lease, error) {
	return &control.Lease{LeaseExpiresMs: time.Now().Add(20 * time.Second).UnixMilli()}, nil
}
func (fakeControl) Release(context.Context, string, int) error         { return nil }
func (fakeControl) End(context.Context, string, int, string) error     { return nil }
func (fakeControl) Checkpoint(context.Context, string, int, int) error { return nil }
func (fakeControl) Reserve(context.Context, control.Reservation) error { return nil }
func (fakeControl) Settle(context.Context, control.Settlement) error   { return nil }
func (fakeControl) Tool(context.Context, string, string, string, int, map[string]any, any) error {
	return &control.Error{Status: 503, Message: "no tools in load test"}
}

func quantile(s []float64, q float64) float64 {
	if len(s) == 0 {
		return math.NaN()
	}
	idx := int(math.Ceil(q*float64(len(s)))) - 1
	return s[max(idx, 0)]
}

func cpuSeconds() float64 {
	// Go runtime estimate of CPU used by Go code and the garbage collector.
	sample := []metrics.Sample{{Name: "/cpu/classes/user:cpu-seconds"}, {Name: "/cpu/classes/gc/total:cpu-seconds"}}
	metrics.Read(sample)
	total := 0.0
	for _, s := range sample {
		if s.Value.Kind() != metrics.KindFloat64 {
			return math.NaN()
		}
		total += s.Value.Float64()
	}
	return total
}
