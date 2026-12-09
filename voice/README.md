# Bloom Voice Agent: architecture

Status: **design draft**. No code yet. This folder will hold our own real-time
AI voice worker. LiveKit stays for doctor–patient video calls only. The voice
agent does not use LiveKit.

Source: team discussions, days 1–3 (scaling, transport, latency).

## 1. What we are building

A patient speaks to Bloom in the app and hears a spoken reply, with:

- live audio both ways (no "hold to talk"),
- interruptions: when the caller starts talking, the agent's reply stops,
- actions such as booking, but only after the caller confirms the exact slot,
- the same safety rule as today: navigation and care coordination only, never
  medical advice (`docs/design/voice-pipeline-design.md` §5.2).

## 2. What already exists, and what stays where

| Piece | Where | Role after this design |
|---|---|---|
| Doctor–patient video calls | LiveKit on the OCI VM, `backend/calls.ts`, `src/calls/` | Untouched. Not used by the voice agent. |
| Push-to-talk voice (Deepgram token, Cartesia proxy) | `backend/voice.ts`, `src/deepgram-cartesia-adapter.ts`, `src/voice-*.ts` | Stays. Fallback when the live agent is busy or down. |
| WebRTC native module in the app | `@livekit/react-native-webrtc` (a fork of `react-native-webrtc`), `@config-plugins/react-native-webrtc` in `app.json` | **Reused** for its plain `RTCPeerConnection`. It works without any LiveKit server, so the app needs no new native dependency. |
| Auth, data, booking rules | Cloudflare Worker `backend/worker.ts` | Stays the single source of truth. Also assigns calls to voice workers (§5). The voice worker never writes to D1 directly. |

The client-side voice code stays in `src/`, because Expo Router and Metro
expect app code there. Only the new server-side worker lives in `voice/`.

## 3. The pipeline

```
 Phone (Expo dev build / APK)
   │ 1. POST /v1/voice/session (Clerk token)
   ▼
 Cloudflare Worker ── checks consent and the session cap, picks a worker
   │                  with free capacity, returns:
   │                    wss://voice.<domain>/w/<workerId>/rtc + one-time ticket
   │
   │ 2. Signalling: secure WebSocket (SDP offer/answer, ICE candidates)
   ▼
 Edge proxy (Mumbai VM, Caddy)
   │  L7: routes the WebSocket handshake by path /w/<workerId>/ to that worker.
   │  TLS ends here. The hop to the worker is TLS again (internal certificate).
   ▼
 Voice worker <workerId>  ◄═══ 3. Media: WebRTC (Opus over DTLS-SRTP, UDP)
   │                              straight from the phone to this worker's
   │                              UDP ports; TURN (coturn) when UDP is blocked.
   ├─ Silero VAD ............ is someone speaking right now?
   ├─ End-of-turn logic ..... has the caller finished? (silence + transcript)
   ├─ STT  ── wss ──► Deepgram (streaming)
   ├─ LLM  ── https stream ──► provider (decision D3)
   ├─ TTS  ── wss ──► Cartesia (streaming)
   └─ tools ── https ──► Cloudflare Worker /v1/* with the agent grant (§6)
```

R2 is not in the live audio path. Audio is not stored (same rule as the
push-to-talk design §2.1). WebRTC media is always encrypted (DTLS-SRTP).

## 4. Inside one worker

One process handles many calls. Each call is one session object with its own
pipeline. The worker runs an async event loop with no thread per call.

```
 inbound Opus ─► decode 48k ─► resample 16k mono ─► 20 ms frames
                                   │
                                   ├─► Silero VAD (speech start/stop)
                                   └─► STT stream (Deepgram)
                                           │ partial + final transcripts
                                           ▼
 End-of-turn: VAD silence ≥ T ms AND a final transcript AND not a mid-sentence word
                                           │
                                           ▼
 LLM stream ─► split into sentences ─► TTS stream ─► encode Opus ─► outbound track
```

Turn states: `listening → thinking → speaking → listening`.

**Barge-in (interruption):** while `speaking`, if VAD hears speech for at least
~200 ms (so a cough does not count), the worker within one step:
1. stops the outbound audio and clears its buffer,
2. cancels the LLM and TTS streams,
3. keeps only the part of the reply that was actually played in the chat
   history,
4. goes back to `listening`.

**Timeouts:** no caller audio for 60 s ends the call. Calls also have a hard
maximum length (for example 10 min).

## 5. Routing and scaling (custom)

**Worker registry.** Every worker sends a heartbeat to the Cloudflare Worker
every 5 s:
`{ workerId, activeCalls, maxCalls, p95LatencyMs, state: "ready" | "draining" }`.
It is stored in a D1 table `voice_workers`. A worker with no heartbeat for 15 s
counts as gone.

**Assignment.** `POST /v1/voice/session` picks the `ready` worker with the most
free capacity. It reserves the slot atomically in D1 (the same pattern as the
3-call cap in `backend/calls.ts`). Then it returns that worker's URL and a
one-time ticket. The call stays on that worker until it ends, because media goes
straight to the worker.

**Two separate caps:**
- Worker capacity: `maxCalls` per worker, set from the load test (§8).
- Provider quota: a global cap on live sessions, from the lowest of the STT,
  TTS and LLM plan limits. Adding workers never raises it.

Over either cap, the app gets "busy" and offers push-to-talk.

**Scale up** when free capacity across workers stays low, or p95 latency goes
over budget (§7): start another worker process or VM. Each worker needs its own
UDP port range, opened in the firewall.

**Scale down: drain first.** The worker sets `state: "draining"`, gets no new
calls, finishes its current calls, then exits. Never kill a worker that has
active calls.

**Load balancer layers:** signalling uses L7, routing the WebSocket by path.
Media does not pass the L7 proxy; it is UDP straight to the worker (or relayed
by TURN, which works at L4).

## 6. Security and booking

- **Ticket:** the Worker signs a one-time ticket with the workerId, user id,
  care space and a 60 s expiry. The voice worker checks the signature and the
  workerId, and refuses reuse. No ticket, no WebSocket.
- **Agent grant:** the voice worker needs to read the caller's schedule and,
  after confirmation, book. It must not hold the user's Clerk session. The
  Worker signs a grant with user id, care space, allowed actions (`read`,
  `book`), and an expiry of the maximum call length. The voice worker sends it
  on every API call, and the Worker checks it like a session.
- **Worker identity:** heartbeats and grant use are authenticated with a
  per-worker secret, so a stranger cannot register as a worker.
- **Booking confirmation:** the agent says the exact provider, date and time,
  and books only after a clear "yes". The Worker still enforces every booking
  rule (slot unique index, availability, verification).
- **Safety:** medical questions get the standard refusal. Emergency phrases
  open SOS in the app.
- **Logs:** no audio, no transcripts with health data, no tokens. Only metrics
  and error codes.

## 7. Latency budget (target, to be measured)

Measured on the worker, from the caller's last word (VAD speech end) to the
first outbound audio frame.

| Step | Target |
|---|---|
| End-of-turn decision | ≤ 500 ms |
| STT final transcript | ≤ 300 ms (overlaps with the above) |
| LLM first token | ≤ 500 ms |
| TTS first audio byte | ≤ 250 ms |
| **Total, p50 / p95** | **≤ 1.2 s / ≤ 2.0 s** |

Interruption: outbound audio stops ≤ 300 ms after the caller starts speaking.
The worker logs these numbers per turn, with no content.

## 8. Testing

- **Phone:** Expo development build (WebRTC needs native modules, so not Expo
  Go). The phone reaches the Mumbai VM by its public hostname from any network.
  Use a tunnel only for the Metro dev server, not for media.
- **Unit:** the turn state machine and barge-in, tested with recorded audio
  frames and fake STT, LLM and TTS streams. No network needed.
- **Load test (planned, not run):** one worker with 1, then 5, then 10
  simultaneous dummy calls. Dummy callers are scripted WebRTC peers that play
  recorded prompts and interrupt on purpose. Record p50/p95 reply latency,
  interruption failures, worker CPU and memory, and provider errors or 429s.
  This tells us whether the worker or the provider quota is the limit, and sets
  `maxCalls`.

## 9. Folder plan

Created only when each piece is built:

```
voice/
  README.md     this design
  worker/       the voice worker (signalling, WebRTC, pipeline, tools)
  infra/        Caddy, coturn and process setup for the Mumbai VM
  loadtest/     dummy-caller script for the 1/5/10 test
```

The Cloudflare Worker side (`POST /v1/voice/session`, heartbeat endpoint,
`voice_workers` table, tickets, agent grant) goes in `backend/voice.ts`, next to
the existing voice routes.

## 10. Open decisions

| # | Decision | Recommendation |
|---|---|---|
| D1 | Worker language and WebRTC library | **Python + aiortc.** Silero VAD runs natively there (or as ONNX), and asyncio fits many calls per process. Alternatives: Node + werift (shares TypeScript, but its WebRTC library is less proven), or Go + Pion (the strongest WebRTC library, but VAD needs ONNX bindings and the team writes less Go). |
| D2 | TURN server | **coturn on the Mumbai VM**, separate from the call server's TURN, so voice load cannot affect video calls. |
| D3 | LLM provider and model | Open. Needs Hindi and Indian English, streaming, and tool calling. Compare on the 1/5/10 test. |
| D4 | Global live-session cap | Set from the STT, TTS and LLM plan limits, whichever is lowest. |
| D5 | Languages at launch | en-IN and hi-IN first, as in the push-to-talk plan. |
