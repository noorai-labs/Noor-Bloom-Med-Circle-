# Bloom Voice Agent architecture

**MedBloom v1.1 — 12 December 2026**

Final design for implementation. This specification updates the 12 December v1 decisions. It describes the production target. The live agent, database cutover and performance targets still require implementation and verification.

## 1. System overview

Patients can speak naturally, interrupt Bloom and request a visit in English or Hindi. Bloom helps with navigation and care coordination. It must never diagnose, prescribe, change doses or claim that emergency help has been dispatched.

```text
React Native or web app
   | HTTPS + Clerk                 | WebRTC / encrypted Opus
   v                               v
Cloudflare Worker <--- tools --- Go + Pion voice worker
   |                               |-- Silero voice activity detection
   v                               |-- ASR -> language model -> speech
PostgreSQL                         |-- Redis (two-minute resume state)
```

**PostgreSQL is the production source of truth.** Cloudflare D1 is for prototypes only. The Cloudflare API uses PostgreSQL to authorize bookings, check grants and reserve capacity and spend. Go workers never write to the database directly.

| Component | Responsibility |
|---|---|
| App | Request consent, capture audio, play replies, show transcripts and expose Mute, Type, End and SOS. |
| Cloudflare Worker | Authenticate users and workers, assign calls, enforce limits and authorize tools. Audio bypasses this service during live calls. |
| Go worker in Mumbai | Own one call at a time per session, handle WebRTC, detect turns, switch providers and interrupt playback. One process serves many sessions. |
| Redis | Hold short-lived conversation checkpoints. Losing Redis can prevent resume but cannot change a booking or authorize a tool. |
| Existing services | LiveKit stays dedicated to clinician video. Typed text is the only fallback. Push-to-talk was retired on 13 Dec 2026 and moved to `src/legacy/`, `backend/legacy/` and `scripts/legacy/`. R2 receives no voice recordings. |
| Shared text history | D1 keeps the text of finished turns for the retention period, only when the caller separately chose to save it. Chat uses the same history. Contract: [chat API, section 6](../chat/docs/api-contracts.md). |

**Release scope.** Start with en-IN and hi-IN. Add Kannada, Tamil and Telugu only after separate recognition, synthesis and safety tests. Use an Expo development build with native WebRTC support for phone tests.

## 2. Call setup and trust boundaries

The app opens a live session only after the caller agrees to voice processing. Present the approved provider choices, explain what leaves the device and keep text available. Changing the provider outside the consented set requires fresh consent.

### From sign-in to the first spoken turn

1. The app calls `POST /v1/voice/session` over HTTPS with a Clerk token, selected care space, language, consent version and request ID. The API resolves the identity and verifies membership, permitted actions and consent.
2. The API admits the call in one PostgreSQL transaction (§6). It returns a session ID, generation, signalling endpoint, single-use ticket, short-lived TURN credentials and expiry. A repeated setup request cannot consume a second seat.
3. The app opens `wss://voice.<domain>/w/<workerId>/rtc`. Caddy routes by an allowlisted worker path and uses TLS again to the worker. Authenticate in the first protected message. Keep credentials out of URLs and access logs. Reject unauthenticated peers before allocating media.
4. The Go worker validates signature, audience, expiry, worker, user, care space, session and generation. Cloudflare consumes the ticket nonce atomically, checks the active lease and returns a scoped agent grant directly to the authenticated worker. The ticket expires after 60 seconds.
5. The peers exchange SDP and ICE candidates. The app uses a plain RTCPeerConnection from the existing native WebRTC module or browser. Opus travels over DTLS-SRTP to the worker’s UDP range. Dedicated coturn in Mumbai relays traffic if direct connectivity fails.

### Worker endpoints

Workers call `POST /v1/voice/heartbeat` to report load and `POST /v1/voice/redeem` to exchange tickets. These proposed endpoints use worker authentication. The app keeps the Clerk session. The voice worker receives a generation-bound grant expiring no later than the call deadline for schedule reads and confirmed visit requests only. Workers authenticate independently with rotating per-worker credentials. Validate worker identity on heartbeat, ticket redemption, lease renewal, cost and tool calls. A signalling path alone conveys no authority.

**When setup fails.** Release unused reservations on timeout. For a busy or unavailable live agent, offer text. Permission denial, revoked access and an exhausted budget must never trigger a silent retry.

## 3. Audio, turns and interruptions

Each call has its own Go context, bounded queues and goroutines for receiving audio, recognizing speech, generating a reply and sending audio. A child context owns each reply. Interrupting a reply cancels the child. Ending the call cancels the parent and releases every resource.

```text
Opus 48 kHz -> decode -> resample to 16 kHz mono
                       |-- Silero VAD + end-of-turn rules
                       |-- streaming ASR -> final transcript
Safety check -> Gemini Flash -> checked sentences -> Cartesia
             -> Opus encoder -> WebRTC -> device playback
```

### Listening and thinking

Use Pion with a fixed UDP range per process and libopus through cgo. Keep 20 ms transport frames. At 16 kHz each contains 320 samples. Accumulate samples for the [Silero reference wrapper](https://github.com/snakers4/silero-vad/blob/master/src/silero_vad/utils_vad.py), which expects 512 samples per inference at that rate. Share the ONNX model within the process and isolate recurrent state and buffers by call.

End a turn when voice activity has stopped for the configured interval, the transcript is final and the phrase appears complete. Test pauses such as “I want to book … a nurse.” Bound the wait. If meaning or confirmation is ambiguous, ask again. Never treat a partial transcript as consent.

### Speaking and interruption

Validate each sentence before synthesis. Keep echo cancellation enabled where available. After roughly 200 ms of sustained caller speech, cancel the reply’s model and synthesis streams, discard queued output and tell the device to stop playback. Return to listening without closing the call. Test with speakerphone echo, coughing and overlapping speech.

Tag output with generation, turn and sequence. The client ignores stale output and acknowledges completed playback segments. Network delivery can precede audible playback because of [WebRTC buffering](https://www.w3.org/TR/webrtc/#dom-rtcrtpreceiver-jitterbuffertarget). If exact playback cannot be verified, retain only the last acknowledged segment and reconfirm uncertain details.

**Stop conditions.** End after 60 seconds without caller speech or at the proposed 10-minute hard cap, whichever comes first. Silence suppression must not defeat the timer. Mute stops capture. Backgrounding stops media. End revokes the session and clears the on-screen transcript. Text the caller chose to save stays in their history.

## 4. Provider routing map

Automatic speech recognition (ASR), the language model (LLM) and text-to-speech (TTS) each have a separate adapter and routing policy. A change to one stage leaves healthy stages running. Default candidates are Deepgram, Gemini Flash and Cartesia. This example requires vendor validation.

```yaml
version: 1
routes:
  en-IN:
    asr: [deepgram, azure]
    llm: [gemini_flash, openai]
    tts: [cartesia, elevenlabs]
  hi-IN:
    asr: [deepgram, sarvam]
    llm: [gemini_flash, openai]
    tts: [cartesia, sarvam]
```

Each list is ordered by preference. Enable a provider only after checking language quality, regional processing, retention terms, voice support, safety controls, pricing and quota. A route with no approved backup must degrade safely. Credentials stay in server-side secret storage.

### Selection rules

1. Filter by stage, locale, consent, data classification and approved model or voice version. Reject unknown or disabled entries. The LLM cannot select a provider or change these rules.
2. Exclude open circuits and routes without enough concurrency, rate allowance or remaining session budget. Reserve capacity before starting work. Among eligible providers, follow configured priority and measured latency or cost preferences.
3. Lock the route for the turn. Apply ordinary changes at the next safe boundary. Emergency revocation stops the affected stream immediately. On failure use the recovery rules in §5.

### Configuration and operations

Authorized operators publish a validated, versioned map with an audit trail and rollback. Test changes on synthetic calls before rollout. Keep the last valid version on a bad update, subject to current revocations. Pin the version and price schedule in session state. The dashboard shows availability, latency, spend and errors by stage, language and provider without displaying keys or conversation text.

## 5. Failover without lost context

A provider outage should affect only its own stage. Every stage has a deadline and bounded retry budget. Stop at the first applicable deadline, retry limit or cost cap. A retry after a provider switch counts toward the same limits.

### Circuit breakers

Track failures by provider, model, stage and region. Repeated timeouts or server faults open the circuit. Respect rate-limit cooldowns. Disable invalid credentials and alert operators. After cooldown, allow a limited half-open probe with synthetic input. Close on sustained recovery or reopen on failure. Coordinate probes across workers to avoid a retry surge.

| Failure point | Required recovery |
|---|---|
| ASR fails mid-utterance | Discard incomplete text, open the next approved recognizer and ask the caller to repeat. Do not replay private audio or merge competing guesses. |
| LLM fails before output | Restart from the last committed turn with the same normalized inputs and policy. If a tool may have run, query its durable result first. |
| LLM fails after playback | Preserve the acknowledged prefix. Continue only from a clear sentence boundary or ask for clarification. Never repeat a completed action. |
| TTS fails during a reply | Stop the old stream and flush queued audio. Resume at the first unplayed complete sentence with an approved voice, or display the text. |
| No eligible route | Explain the failure and offer an eligible fallback or text. Keep explicit pending status for unresolved bookings. |

### Provider-neutral state

Keep ordered caller turns, acknowledged reply segments, language, policy version, current task, offer ID, operation IDs and minimal tool outcomes. Exclude audio, credentials and provider-specific payloads. Each attempt carries the session generation, turn ID and attempt number. Reject late callbacks from superseded attempts.

Build each model request from the allowed portion of this history. Preserve ordering and references such as “the second one.” Remove unnecessary identifiers and sensitive fields before any external request. Treat transcripts and tool output as untrusted data. Never transfer a provider’s private session handle to another provider.

## 6. Admission, ownership and resume

PostgreSQL grants exclusive ownership. Redis stores recoverable conversation state. A missing heartbeat or a cached session ID alone never gives another worker permission to act.

### Capacity and leases

Workers send authenticated heartbeats every 5 seconds with worker ID, state, active calls, maximum calls, p95 first-audio latency, CPU and queue pressure. Exclude draining workers and those silent for 15 seconds. Pick the ready worker with the most free capacity, then recheck under lock.

Use a short transaction with [PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS) in a consistent order. Reserve global, provider and worker capacity and create one session lease. Use database time. Record session ID, owner, increasing generation, expiry and absolute deadline. Expire unclaimed seats. Heartbeats report load. They cannot overwrite reservations.

A worker renews only its own unexpired generation. Stop media and tool execution before the lease expires if renewal fails. Every tool transaction checks the current generation under lock. A new owner receives a higher generation and fresh credentials. The app closes the old peer and ignores older events. A stale worker cannot renew, commit a booking, release the new owner’s seat or replace its checkpoint.

### Recovering a dropped call

1. After every committed turn, write a private Redis checkpoint keyed by session and generation with a 120-second TTL. Store an increasing turn sequence. Accept only newer checkpoints for that generation. Never store audio or grant tokens.
2. The app resubmits the session ID with fresh authentication. Recheck user, care space, consent and original deadline. Transfer only after release or expiry. Lock the session, increment generation and move reservations atomically. Concurrent retries must converge on one assignment.
3. Restore the last committed checkpoint referenced by PostgreSQL. Carry forward spend and outstanding reservations. Reconcile pending operations against the booking API before speaking or acting. Ask again if confirmation is uncertain.
4. If Redis is unavailable or the checkpoint expired, continue from the saved text history when the caller chose to save text. Otherwise offer a fresh conversation. Neither inherits a confirmation. On End revoke access, release capacity and delete all session checkpoints. Only minimal operational records remain.

**Scaling.** Drain before shutdown. For the pilot, consider adding capacity at 70–80% utilization, or earlier when p95 latency, CPU or queue pressure rises. Give each process its own UDP range. Adding workers does not increase provider quotas.

## 7. Cost configuration and enforcement

**PostgreSQL holds the v1 cost configuration.** Store routing configuration, rate cards, session budgets and usage together. This lets the API validate ownership and reserve spend in one transaction. Redis is a short-lived cache and cannot authorize spend.

### Configuration and measurement

| Proposed PostgreSQL record | Data and constraints |
|---|---|
| voice_route_versions | Validated [JSONB](https://www.postgresql.org/docs/current/datatype-json.html) map, version, approval, effective time and rollback reference. No secret values. |
| voice_rate_cards | Provider, stage, model, unit, unit block, price, currency, rounding, minimum, region, effective interval and immutable version. Use [exact NUMERIC amounts](https://www.postgresql.org/docs/current/datatype-numeric.html). |
| voice_budgets | Session cap, currency, reserved and settled amounts, original deadline and price version. Keep the same row on resume. |
| voice_usage_events | Unique attempt ID, session, generation, turn, stage, provider, measured units, price version, amount and reconciliation state. No transcripts. |

Count ASR audio seconds, LLM input and output tokens separately, and TTS billable characters or the vendor’s actual unit. Include failed and interrupted attempts when billable. Apply each contract’s minimum and rounding once per billing unit. Never sum currencies without a recorded conversion rate.

### Hard cap per session

1. Before any paid call, lock the budget and validate the active generation. Reserve a bounded upper estimate. Use short audio windows, maximum model output and bounded synthesis chunks. Include possible in-flight charges when stopping a stream.
2. Admit only when settled cost plus open reservations plus this estimate fits the cap. For example, a 100-unit cap with 72 spent and 20 reserved leaves 8 units. A 9-unit fallback must be declined.
3. Settle each attempt once using measured usage. Release unused amounts. Keep uncertain charges reserved until reconciled, even after disconnect. Late settlement can close an existing reservation but cannot start new work.
4. When pricing is missing or budget runs out, stop new paid work and offer unmetered text. Show aggregate cost, retry overhead and cap events by route. Reconcile estimates against invoices and alert on discrepancies.

## 8. Safe actions and privacy

The model may propose a booking. Only the Cloudflare Worker can authorize it. A spoken “yes” must refer to one complete, current offer that the caller has heard or reviewed.

### Booking protocol

1. Read available slots through a narrow schedule tool. Return only required fields. Create an expiring offer bound to the patient, care space, provider, visit mode, date, local time, time zone and quoted terms.
2. Present the exact details. Use on-screen review or approved on-device playback for sensitive details. Wait for explicit confirmation after presentation. Invalidate the offer on edits, interruption during readback, ambiguous speech or expiry. Never infer consent from chat history.
3. The API checks the current lease, grant, membership, explicit confirmation, verification, availability and revision. Commit the visit, active slot, consumed offer, audit and idempotency result in one PostgreSQL transaction. Use the booking domain logic behind `POST /v1/actions` through a restricted agent endpoint.
4. Derive one UUIDv5 operation ID from the original session and immutable offer ID. Bind it to a canonical payload hash. Retries, failover and resume reuse it. Reject a mismatched payload. After a timeout retrieve the stored visit ID and current status before retrying.
5. Say “Request sent” for Requested and “Confirmed” only when the API reports Confirmed. If another caller took the slot, offer new choices and obtain a new confirmation. Never silently substitute a time.

### Data handling

Keep patient records, medication details and consultation notes on screen. External speech synthesis accepts approved generic navigation and coordination phrases only. Do not send raw booking snapshots or unrestricted model responses to TTS. Enforce independent input and output checks and reject unsupported tool requests. See [OWASP guidance on prompt injection](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html).

Cloud ASR receives raw speech before redaction. Disclose this explicitly. If policy prohibits sending sensitive audio, restrict the session to text or an approved local path. Do not log audio, transcripts, credentials or private tool results. The one exception is the opt-in transcript log (`VOICE_LOG_TRANSCRIPTS=true` with `VOICE_LOG_FILE`), for test calls with synthetic speech only. Protect Redis with private networking, access controls and encryption. Verify provider retention before enabling a route.

**Saved text.** Audio is never stored by the voice agent. Conversation text is stored in D1 only with the caller's separate choice to save it. Without that choice, text lives only in the worker's memory and the two-minute Redis checkpoint.

- Saved: the caller's final words, typed turns, and the part of Bloom's reply that was played or shown on screen. A reply that was cut short is marked `interrupted`.
- Never saved: words still being recognised, tool calls and blocked or unheard sentences.
- One background sender per call saves turns in order. It retries, then drops and counts them in `turn_save_failed_total` or `turn_save_dropped_total`. A saving failure never slows or ends a call, but the end of the call can wait up to 1.5 seconds for the last turns.
- When the caller saves text, a new call starts with up to 20 recent turns as background. Offers in them have expired and a "yes" cannot confirm them.

**Safety.** Refuse diagnosis, prescribing and dose changes. Emergency phrases interrupt the normal flow and open SOS. Preserve a direct manual SOS route even during provider outages.

## 9. PostgreSQL migration and deployment

The repository’s PostgreSQL baseline already defines care spaces, memberships, appointment slots and completed operations. The current Cloudflare implementation uses D1. The following additions belong in versioned PostgreSQL migrations. No production feature depends on a D1 mirror.

| Proposed addition | Invariant |
|---|---|
| voice_workers and voice_capacity | Admit only fresh workers. Count pending and active slots. Track separate global and per-provider limits, including fallback demand. |
| voice_sessions and voice_tickets | One current owner and generation per session. Consume each nonce once. Retain deadline, checkpoint pointer and revocation state. |
| voice_offers and booking results | Bind one confirmation to one offer. Extend the operation ledger or add a result table with payload hash, visit ID and outcome. |
| Cost tables from §7 | Enforce unique event IDs, nonnegative balances, currency checks and immutable rate versions. Reconcile uncertain spend. |

### Cutover sequence

1. Apply reviewed migrations to staging. Test uniqueness, permissions, lease takeover, concurrent booking and budget races. Validate backup restoration. The current active-slot index uses provider, date and time. Normalize time representations before enforcing uniqueness.
2. Drain prototype sessions. Freeze prototype writes and migrate only approved data. Exclude synthetic fixtures, expired grants, cached transcripts and audio. Reconcile membership, slot state, audit history and operation IDs at the final checkpoint.
3. Switch the API adapter to PostgreSQL as the only production writer. Verify the active database before opening traffic. Run a small canary and compare response status, latency and booking outcomes. Keep the prototype isolated.
4. On failure, stop admissions and writes, roll back to a compatible application version or restore PostgreSQL with reconciliation. Never redirect live traffic to D1. Reopen only after verifying committed bookings and budget balances.

### Repository boundaries

Keep the app in `src/`, control routes in `backend/voice-agent/` and migrations under `backend/postgres/`. Put Go code under `voice/worker/` with rtc, pipeline, providers, router, session, safety and tools packages. Keep Caddy, coturn and Redis configuration in `voice/infra/` and synthetic callers in `voice/loadtest/`.

## 10. Verification and launch gates

All values below are proposed targets. Measure against synthetic calls in both launch languages. Do not treat a successful bundle or a fallback transcription as evidence that live calls meet these targets.

| Measure | Target and observation point |
|---|---|
| End of turn | At most 500 ms from speech end. Final ASR target is 300 ms and overlaps turn detection. |
| Model and synthesis | First model token within 500 ms and first synthesized audio byte within 250 ms of their respective requests. |
| First useful audio | p50 at most 1.2 s and p95 at most 2.0 s from last speech to first outbound audio. Also report actual device playback separately. |
| Interruption | Audible reply stops within 300 ms of caller speech onset. Include the proposed 200 ms detection window and device buffer delay. |

### Required tests

- **Media.** Run 1, 5 and 10 concurrent scripted WebRTC calls with a mid-sentence pause and an interruption in every call. Measure false turns, CPU, memory, queue delay, errors and percentiles. Test speakerphone, TURN and Wi-Fi to cellular transitions.
- **Provider isolation.** Fail each stage separately, inject timeouts and rate limits, then recover. Verify bounded recovery probes, no unapproved route, no repeated speech or booking, intact context and text fallback when all routes fail.
- **Ownership.** Race two resume attempts. Partition the old worker, then deliver its delayed heartbeat, tool call and checkpoint. Only the current generation may act. Verify resume within two minutes and safe expiry after that.
- **Cost.** Race parallel reservations near the cap. Repeat settlement and reconnect after a failed provider call. Verify that spend survives and each billable attempt is counted once.
- **Booking.** Drop the connection immediately before and after confirmation and after commit. Verify zero unconfirmed writes and exactly one confirmed operation. Test stale offers and duplicate requests.
- **Privacy.** Test denied consent, end, sign-out, language switch and backgrounding. Inspect telemetry for sensitive content. Test native development builds and the web app.

**Before launch.** Approve models, fallback contracts, rate cards, spending limits, breaker thresholds and expiry settings. Set worker capacity and VOICE_SESSION_CAP from measured load and provider plans. Block launch on any duplicate booking, stale-owner write or unapproved disclosure.

## 11. Implementation status

Status as of 26 December 2026. "Tested" means covered by an automated test in this repo. "Simulated" means it works with mock providers or synthetic audio only. The dev control plane and one dev worker were deployed in December 2026; there is no production deployment.

| Area | Status | Where |
|---|---|---|
| D1 schema, repository interface and D1 adapter | Implemented, tested | `backend/migrations/0013_voice_agent.sql`, `backend/voice-agent/{repository,d1-repository}.ts` |
| PostgreSQL schema and transaction mapping | Specified, not run | `backend/postgres/voice_agent.sql`, `voice/docs/postgres-migration.md` |
| Control-plane endpoints (session, redeem, heartbeat, lease, release, end, checkpoint, usage, config, rate cards, metrics, agent tools) | Implemented, tested | `backend/voice-agent/routes.ts`, `scripts/voice-agent-test.cjs` |
| Ed25519 tickets, signed worker requests, scoped grants, TURN REST credentials | Implemented, tested | `backend/voice-agent/security.ts`, `voice/worker/internal/control` |
| Leases, generations, stale-worker rejection, resume convergence, sign-out revocation | Implemented, tested (control plane) | `scripts/voice-agent-test.cjs` |
| Budgets: reservation, idempotent settlement, daily cap, reconciliation | Implemented, tested (control plane) | same |
| Voice booking through `/v1/actions`, UUIDv5 idempotency, one booking per offer | Implemented, tested (control plane) | same |
| Go worker: router, circuit breakers, retries, safety, confirmation state machine, conversation state, checkpoints, pipeline | Implemented, tested with mock providers and synthetic audio (`go test ./...`: booking once, barge-in, mid-sentence pause, failover, budget stop, lease loss, full history, no goroutine leaks). Race detector not run (no C toolchain) | `voice/worker/internal/*` |
| Shared text history: saving finished turns and starting from earlier ones | Implemented, tested with a fake control plane. Not yet tested against the deployed API or with a live call | `voice/worker/internal/pipeline/turns.go` |
| WebRTC signalling and peer (ticket first, busy, peer loss releases for resume) | Implemented, tested in-process with Pion and a fake codec | `voice/worker/internal/rtc` |
| Worker binary: heartbeats, config refresh, probes, health/readiness/metrics, drain | Implemented; one worker runs against the dev control plane | `voice/worker/cmd/worker` |
| App live mode: consent notice, WebRTC client, events, offer card, resume, text fallback | Implemented, typecheck and lint clean; used in dev test calls; phones still need testing | `src/voice-live/`, `src/voice-modal.tsx` |
| Provider adapters: Deepgram, Gemini Flash, Cartesia, Sarvam | Implemented and tested with fake servers. The newest Sarvam and Deepgram speech adapters still need a live call | `voice/worker/internal/providers/*` |
| Mock providers | Implemented, development and tests only | same |
| Silero VAD (ONNX) and libopus | Implemented behind the `onnx` and `opus` build tags; not compiled on the dev machine (no C toolchain) | `internal/vad/silero_onnx.go`, `internal/audio/opus_cgo.go` |
| Infra and Dockerfile: Caddy, coturn, Redis, compose | Written, not validated or deployed; image not built (no Docker here) | `voice/infra/` |
| Load tests at 1, 5 and 10 calls | Pipeline mode run (simulated, mock providers): first audio 1.06 s, end of turn 480 ms, barge-in stop 226-246 ms, 0 false turns, 0 errors. WebRTC mode not written: needs the cgo build | `voice/loadtest/results-pipeline.md` |
| Latency targets (section 10) | Pending: only measurable with real providers on the Mumbai VM | |
| Azure, OpenAI and ElevenLabs adapters | Pending: may be listed only as `enabled: false` | |

### Directory structure

```text
backend/
  migrations/0013_voice_agent.sql   D1 tables (prototype)
  postgres/voice_agent.sql          PostgreSQL equivalent (production target)
  voice-agent/
    policy.ts                       route-config validation, limits, integer pricing
    security.ts                     tickets, worker HMAC, UUIDv5, TURN credentials
    repository.ts                   database-independent interface
    d1-repository.ts                all SQL for D1
    routes.ts                       app, worker, agent-tool and operator endpoints
voice/
  README.md                         this design
  .env.example                      Cloudflare / worker / app settings
  docs/                             api-contracts, provider-config, secrets,
                                    deployment, rollback, postgres-migration
  infra/                            caddy/, coturn/, redis/, docker-compose.yml
  worker/                           Go module (Pion, providers, pipeline)
    internal/{audio,config,control,observability,pipeline,providers/{asr,llm,tts},
              router,rtc,safety,session,tools,vad}
  loadtest/                         synthetic callers
scripts/voice-agent-test.cjs        control-plane tests (Miniflare + D1)
```

Configuration still needed from the team:
- provider API keys and the Cartesia voice IDs;
- approved models;
- rate cards and budgets;
- the voice domain, the VM public IP, and TLS for the internal CA and TURN;
- `VOICE_OPERATOR_USER_IDS`;
- measured `VOICE_MAX_CALLS` and `VOICE_SESSION_CAP`.
