# Live voice API contracts

Source of truth: `backend/voice-agent/routes.ts` (control plane), `voice/worker/internal/control/control.go` (worker client), `voice/worker/internal/rtc/rtc.go` (signalling) and `voice/worker/internal/pipeline/call.go` (data-channel events). Errors are JSON `{ "error": "<message>", ...extra }`. Extra fields are listed per endpoint.

All times are epoch milliseconds. All money is integer micro-units of `VOICE_CURRENCY`.

Text saving (`textConsentVersion`, `saveText`, `conversationId`, `/v1/voice/session/save-text`) is defined in the [chat API contract, section 6](../../chat/docs/api-contracts.md).

## 1. App endpoints (Clerk `Authorization: Bearer <token>`)

### `GET /v1/voice/config`
Response: `{ live, routeVersion, languages[], consentVersion, processors: { "<lang>": { asr[], llm[], tts[] } }, voices: { "<lang>": { defaultId, options: [{ id, label, gender? }] } }, callActive, maxSessionSeconds, idleTimeoutSeconds }`.
`voices` comes from `VOICES` in `backend/voice-agent/policy.ts`, limited to the published primary TTS provider and model. `defaultId` is null when the published voice is not on that list. `callActive` is true while this user has a live call on any device.
`live` is true only when a route is published, ticket signing and `VOICE_PUBLIC_URL` are configured, and a fresh ready worker exists. `processors` lists enabled providers only, for the consent disclosure.

### `POST /v1/voice/session`
Request: `{ space, language, consentVersion, requestId, sessionId?, voice? }`. `requestId` is `[A-Za-z0-9_-]{8,64}`; send a new one for each new conversation. Add `sessionId` to resume.

`voice` is an option `id` for that language. It is stored on the session (`voice_sessions.tts_voice`) and fixed until the call ends; the published voices stay behind it as fallbacks. An unknown ID uses the default. After a language switch in the call, the other language uses its default voice.

Response 200:
```json
{
  "sessionId": "vs_…", "generation": 1, "workerId": "mum-1",
  "signalUrl": "wss://voice.example.com/w/mum-1/rtc",
  "ticket": "<base64url(json)>.<base64url(ed25519 sig)>",
  "ticketExpiresAt": 0, "deadlineAt": 0, "serverNow": 0,
  "language": "en-IN", "idleTimeoutSeconds": 60,
  "iceServers": [{ "urls": ["turn:…"], "username": "<expiry>:<sessionId>", "credential": "…" }]
}
```
Failures:

| Status | When | Extra |
|---|---|---|
| 412 | `consentVersion` differs from the server's | `reason: "consent"` |
| 403 | No membership, professional not verified, or family consent missing | |
| 503 | Not configured, no language route, no pricing, or no free seat | `fallback: "text"` |
| 409 | Resume while the old worker still holds a live lease | `retryAfterMs` |
| 409 | Same `requestId` already used for a different session | |
| 409 | Resume with another space or language | |
| 409 | Resume or repeated setup with a different voice | `reason: "call_active"` |
| 409 | This person already has a connected call | `reason: "other_call"`, `fallback: "text"` |
| 410 | Ended, revoked, past deadline or outside the resume window | `fresh: true` |
| 404 | Unknown session or another user's session | |

The same `requestId` while the session is still pending returns the same session with a fresh ticket: it never takes a second seat. Concurrent resumes converge on one generation.

One live call per person. A new start replaces that person's own earlier call if it is still pending, and its ticket stops working. A connected call is never replaced. A dropped call cannot resume while a newer one is live (410).

### `POST /v1/voice/session/end`
Request: `{ sessionId }`. Response: `{ ended }`. Ends, invalidates open offers and deletes tickets.

Signing out (`POST /v1/reminders/revoke-session`) also revokes every live voice session of that Clerk session. The worker stops at its next lease renewal.

### Operator endpoints (user id in `VOICE_OPERATOR_USER_IDS`)
- `POST /v1/voice/config` `{ config }` returns `{ version }`. Validated and versioned. See provider-config.md.
- `POST /v1/voice/config/rollback` `{ version }` returns `{ version, rollbackOf }`. Republishes an old version as a new one after revalidating it.
- `POST /v1/voice/rate-cards` `{ priceVersion, effectiveFromMs?, cards[] }` returns `{ priceVersion, cards }`. Cards are immutable, and a repeated `priceVersion` gives 409.
- `GET /v1/voice/metrics?day=YYYY-MM-DD` returns aggregates only: usage by provider, stage and outcome; sessions by state; worker load; daily spend.

## 2. Worker endpoints (signed, no Clerk)

Headers on every call:
```
X-Voice-Worker:    <workerId>
X-Voice-Timestamp: <epoch ms>                 (±30 s)
X-Voice-Signature: hex(HMAC-SHA256(secret, METHOD + "\n" + path?query + "\n" + timestamp + "\n" + hex(SHA-256(body))))
X-Voice-Grant:     <grant>                    (agent tools only)
```
`secret` is any current entry for that worker in `VOICE_WORKER_SECRETS`. A bad signature returns 401.

A reply with `stop: true` means the worker no longer owns the session. It must stop media and tools immediately.

| Endpoint | Request | Response |
|---|---|---|
| `POST /v1/voice/heartbeat` | `{ state: ready\|draining\|stopped, maxCalls, activeCalls, p95FirstAudioMs?, cpu?, queuePressure?, build? }` | `{ ok, routeVersion, serverNow }` |
| `GET /v1/voice/config` | none | `{ version, config, limits }` |
| `POST /v1/voice/redeem` | `{ ticket }` | `{ grant, sessionId, generation, language, role, deadlineMs, leaseExpiresMs, checkpointSeq, routeVersion, routeConfig, priceVersion, timeZone, limits, saveText, turns }`; 403 if the ticket is used, expired or for another worker |
| `POST /v1/voice/lease/renew` | `{ sessionId, generation }` | `{ leaseExpiresMs, deadlineMs, serverNow }`; 409 + `stop` |
| `POST /v1/voice/session/release` | `{ sessionId, generation }` | `{ released }` (peer lost: allows resume) |
| `POST /v1/voice/session/end` | `{ sessionId, generation, reason }` | `{ ended }` |
| `POST /v1/voice/checkpoint` | `{ sessionId, generation, seq }` | `{ ok }`; 409 + `stop` for a stale generation or an older seq |
| `POST /v1/voice/turn` | `{ sessionId, generation, turns: [{ key, role, text, interrupted }] }` | `{ saved, off }`; `off: true` or `stop` ends saving but not the call. The worker sends keys as `g<generation>-<n>` |
| `POST /v1/voice/usage` reserve | `{ op:"reserve", attemptId, sessionId, generation, turn, stage: asr\|llm_input\|llm_output\|tts, provider, model, estimateUnits, retry, fallback }` | `{ reserved, replay }`; 402 `reason: budget\|pricing`; 409 + `stop` |
| `POST /v1/voice/usage` settle | `{ op:"settle", attemptId, sessionId, units, outcome: ok\|failed\|interrupted }` | `{ settled, replay, amount }` |

`limits` = `{ leaseTtlMs, idleTimeoutMs, maxSessionMs, resumeWindowMs, offerTtlMs }`. Units are audio ms for ASR, tokens for the LLM and characters for TTS.

### Agent tools (worker auth + current grant + current generation + live lease)

| Endpoint | Request | Response |
|---|---|---|
| `POST /v1/voice/agent/slots` | `{ sessionId, generation, providerKind?, date? }` | `{ options: [{ providerId, name, kind, specialty, date, times[], time, timeZone, services[], feeMinor, currency }] }` (at most 6 options over 7 days; `times` is every open time that day, `time` is the first one, kept for older workers) |
| `POST /v1/voice/agent/offer` | `{ …, providerId, date, time, service }` | `{ offer: { id, providerName, kind, service, date, time, timeZone, feeMinor, currency, expiresMs }, payloadHash, operationId }`; 409 `status: unavailable\|needs_address` |
| `POST /v1/voice/agent/book` | `{ …, offerId, payloadHash, confirmation: { presented: true, explicit: true } }` | `{ operationId, visitId, status }` (`replay: true` on repeat); 409 `status: stale_offer\|unavailable`; 202 `status: pending` |
| `POST /v1/voice/agent/booking-status` | `{ …, operationId }` | `{ operationId, visitId?, status }` (`none` if never committed) |

`operationId = UUIDv5(namespace 6f0c1d2e-8b7a-5c4d-9e3f-2a1b0c9d8e7f, sessionId + ":" + offerId)`. The server and the worker compute it independently. Booking runs the exact `/v1/actions` "book" path as the caller, so cloud bookings start as `Requested`.

## 3. Tickets
`base64url(JSON claims) + "." + base64url(Ed25519 signature over the first part)`. Claims:
`{ aud: "bloom-voice-worker", sid, gen, wid, uid, space, lang, nonce, exp }`.
The worker verifies the signature with `VOICE_TICKET_PUBLIC_KEY` and checks `aud`, `wid` and `exp` before allocating media. The nonce is consumed once in the database by `/redeem`.

## 4. Signalling: `wss://voice.<domain>/w/<workerId>/rtc`

| Direction | Message |
|---|---|
| app to worker, first, within 5 s | `{ "type":"auth", "ticket":"…" }` |
| worker to app | `{ "type":"ready" }` after redemption, or `{ "type":"error", "error":"auth_required\|ticket_rejected\|busy\|unavailable\|bad_offer\|setup_timeout" }` |
| app to worker | `{ "type":"offer", "sdp":"…" }` |
| worker to app | `{ "type":"answer", "sdp":"…" }` |
| both | `{ "type":"candidate", "candidate": RTCIceCandidateInit }` |
| app to worker | `{ "type":"end" }` |

The app creates an ordered data channel labelled `bloom` and one Opus audio track. The call starts when the data channel opens. The worker allows 20 s for setup.

## 5. Data channel `bloom` (JSON text)

Worker to app:

| type | fields | meaning |
|---|---|---|
| `state` | `state: listening\|thinking\|speaking\|muted` | drive the UI from real events |
| `transcript` | `final, text` | caller's live words, interim then final |
| `segment` | `turn, seq, text, screenOnly?` | assistant sentence about to play, or screen-only |
| `segment_end` | `turn, seq` | last audio frame of the segment sent |
| `stop` | `turn` | barge-in: flush local playback now |
| `slots` | `options[{option, name, kind, specialty, date, day, times[], services[]}]` | open times to show; each option is one professional on one day |
| `offer` | `offerId, offer{…}` | show the offer card |
| `offer_cleared` | none | remove the card |
| `booking` | `status, operationId` | `Requested`, `Confirmed`, `unavailable`, `forbidden` or `unknown`; say "Confirmed" only for `Confirmed` |
| `navigate` | `destination` | one of: home, appointments, medicines, records, discover, profile, support |
| `sos` | none | open the SOS screen |
| `fallback` | `mode:"text", reason` | `budget`, `unavailable`, `asr_unavailable` or `tts_unavailable` |
| `resumed` | `fresh` | resume result; `fresh` is false when context came from the checkpoint or the saved text |
| `ended` | `reason` | call over |

App to worker:

| type | fields | meaning |
|---|---|---|
| `played` | `turn, seq` | segment finished audibly playing (only acked segments enter history) |
| `offer_shown` | `offerId` | card visible; with the readback ack this enables confirmation |
| `mute` | `on` | stop or start capture |
| `text` | `text` (up to 500 chars) | typed turn |
| `pick` | `option, time, service` | caller tapped an open time; answered with `offer`, or `offer_cleared` if it is gone |
| `interrupt` | none | tap to interrupt |
| `end` | none | end the call |
