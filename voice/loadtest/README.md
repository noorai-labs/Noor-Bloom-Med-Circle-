# Voice load tests

Synthetic data only. Never point a load test at real patients' care spaces.

## Pipeline mode (runs anywhere, no cgo)

```
cd voice/worker
go run ./cmd/loadtest -mode=pipeline -calls=1,5,10 -out ../loadtest/results-pipeline.md
```

Drives the real call pipeline in process: real-time 20 ms audio frames, the
development energy VAD, mock ASR/LLM/TTS with fixed latencies and a fake
control plane. Every call has:

1. the greeting, played and acknowledged;
2. a caller turn with a 600 ms mid-sentence pause ("Tell me a … story please"):
   a turn that ends inside the pause counts as a **false turn** (must be 0);
3. an interruption 700 ms into Bloom's reply: measures speech onset to the
   `stop` event (barge-in);
4. the interruption itself being transcribed and answered.

Reported: first-audio p50/p95, end-of-turn p50/p95, barge-in stop p50/p95,
false turns, errors, CPU (Go runtime estimate), peak heap, peak inbound queue.
Latest results: [results-pipeline.md](results-pipeline.md).

What it cannot tell you: network and WebRTC cost, Opus encode/decode, Silero
inference time, real provider latency or errors, device playback delay. Do not
use it as evidence for the v1.1 latency targets.

## WebRTC mode (pending)

Not implemented yet. It needs libopus (cgo), so it cannot be built or verified
on a machine without a C toolchain. The plan, for the Mumbai VM:

- Issue synthetic sessions through `POST /v1/voice/session` in a staging
  Worker with test Clerk users and a mock-provider route version, or with real
  providers and small budgets once keys exist.
- A Go + Pion client per call: WebSocket auth with the ticket, SDP/ICE, an Opus
  track playing recorded synthetic speech (English and Hindi), the `bloom` data
  channel acknowledging `segment_end` like the app does.
- Same script as pipeline mode (pause and interruption in every call), at 1, 5
  and 10 calls, plus TURN-only runs (`iceTransportPolicy: relay`) and a
  network switch (drop and re-resume within 120 s).
- Measure first outbound audio on the client, `stop` delay, false turns,
  worker CPU/memory from `/metrics`, provider errors and queue pressure.

Set `VOICE_MAX_CALLS` and `VOICE_SESSION_CAP` from these results, scaling out
at 70–80% of the call count a worker handles within the latency targets.
