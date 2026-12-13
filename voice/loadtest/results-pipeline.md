# Pipeline load test results (synthetic, in process)

Run: 13 Dec 2026, Windows 11 dev machine (20 logical CPUs), Go 1.27.4,
`go run ./cmd/loadtest -mode=pipeline -calls=1,5,10` from `voice/worker`.

**What this is.** The real call pipeline (turn detection, barge-in, reply
cancellation, segment acknowledgements, checkpoints, cost metering calls) driven
by real-time 20 ms synthetic audio frames. Each call has a greeting, a
caller turn with a 600 ms mid-sentence pause ("Tell me a … story please") and an
interruption 700 ms into Bloom's reply.

**What this is not.** No network, no WebRTC, no Opus, no Silero (development
energy VAD), no real Deepgram/Gemini/Cartesia, a fake control plane. Provider
latencies are fixed mock values: ASR final 120 ms, LLM first token 300 ms,
TTS first audio 120 ms. These numbers do **not** show that the v1.1 latency
targets are met. They show the worker's own overhead and that pauses and
interruptions behave correctly under concurrency.

| Calls | First audio p50 / p95 (ms) | End of turn p50 / p95 (ms) | Barge-in stop p50 / p95 (ms) | False turns | Errors | CPU (s) | Peak heap (MB) | Peak queue (%) |
|---|---|---|---|---|---|---|---|---|
| 1 | 1060 / 1060 | 480 / 480 | 226 / 226 | 0 | 0 | 0.03 | 4.3 | 2 |
| 5 | 1060 / 1060 | 480 / 480 | 245 / 245 | 0 | 0 | 0.05 | 5.1 | 2 |
| 10 | 1060 / 1060 | 480 / 481 | 246 / 246 | 0 | 0 | 0.07 | 5.3 | 2 |

Column notes:
- First audio: from detected end of caller speech to the first outbound frame of
  the reply (includes the 450 ms end-of-turn wait and mock provider latency).
- End of turn: from end of caller speech to the turn being closed.
- Barge-in stop: from caller speech onset over Bloom to the `stop` event. The
  design window is 200 ms of sustained speech; the rest is VAD window (32 ms)
  and loop granularity. Device playback flush time is not included.
- False turns: turns that ended during the mid-sentence pause. Zero is required.
- CPU: Go runtime estimate (user + GC) for the whole batch.
- Peak queue: worst inbound audio queue fill, percent.
