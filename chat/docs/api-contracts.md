# Chat API contract

The app, Cloudflare Worker, chat worker and voice worker all build to this page. Design: [chat-design.md](design/chat-design.md).

JSON unless stated. Times ending in `At` are epoch milliseconds. IDs: conversation `cc_…`, offer `co_…`. `requestId` matches `^[A-Za-z0-9_-]{8,64}$`. Languages: `en-IN`, `hi-IN`, `te-IN`, `kn-IN`, `ta-IN`.

## 1. App to Cloudflare

Clerk bearer token on every call, and `?space=<care space>` on every call except config. Access to the space is checked every time. Only Patient and Family roles can use chat (403 otherwise). A conversation that is missing, expired, in another space or owned by someone else is always 404.

### `GET /v1/chat/config`
`{ available, consentVersion, languages[], providers[], retentionDays }`. `available` is false when the worker address or secrets are not configured. `providers` are display names.

### `POST /v1/chat/conversations`
`{ requestId, language }` → 201 `{ conversation }`. The same `requestId` returns the same conversation. An empty conversation needs no consent.

Conversation: `{ id, language, title, createdAt, lastActiveAt, expiresAt }`. `title` is the first user message cut to 60 characters, or null.

### `GET /v1/chat/conversations`
`{ conversations[], serverNow }`: up to 50, newest activity first, without empty ones.

### `GET /v1/chat/conversations/:id/messages?before=<seq>&limit=<1..50>`
`{ conversation, messages[], hasMore }`, in ascending `seq`.
Message: `{ seq, requestId, role: "user"|"assistant", channel: "chat"|"voice", text, interrupted, actions[], createdAt, event? }`.
`event` is `{ type: "language", from, to }`: the user switched language just before this message. The server works it out from the previous message's language. It is never on the first message and never sent to the model.

### `POST /v1/chat/conversations/:id/messages`
`{ requestId, text (1..1000 characters), language, consentVersion }` → 200 `text/event-stream` (section 2).

| Status | `reason` | Meaning |
|---|---|---|
| 412 | `consent` | Consent version differs |
| 409 | `busy`, with `retryAfterMs` | A reply is running in this conversation |
| 409 | `call_active` | A voice call owns this conversation |
| 409 | `request_mismatch` | `requestId` was used with different text |
| 429 | `busy`, with `retryAfterMs` | This user sent 20 new messages in this minute, in any conversation. A retry of a saved message is never refused |
| 503 | `unavailable` or `busy`, with `fallback: "device"` | Not configured, unreachable or full |

Retrying the same `requestId`: a saved reply is replayed; a failed one runs again without a second user message.

### `POST /v1/chat/conversations/:id/offers/:offerId/confirm`
Empty body → `{ status, visitId, replay }`. Books the saved offer through `/v1/actions` with an operation ID derived from the conversation and offer. Errors: 404; 409 with `reason` `expired`, `unavailable` or `needs_address`; 503 when care data is changing, which is safe to retry.

### `DELETE /v1/chat/conversations/:id` and `DELETE /v1/chat/conversations`
`{ deleted: <count> }`. The second deletes all of the user's conversations in the space.

## 2. Reply stream

Server-sent events. Both hops use the same format, and Cloudflare passes it through unchanged.

```text
event: text
data: {"text":"Your next visit is "}

event: action
data: {"type":"open_screen","screen":"appointments"}

event: done
data: {"seq":12,"replay":false}

event: error
data: {"code":"unavailable","retryable":true}
```

- Join `text` pieces exactly as sent. Lines starting with `:` are keep-alives.
- `done` or `error` is always last. `done` is sent only after the reply is saved. A stream that ends without either is an interrupted reply.
- Error codes: `unavailable`, `interrupted` (some text was already sent), `stopped` (access or lock lost, not retryable).

Actions:

```text
{ type: "open_screen", screen: "home"|"appointments"|"medicines"|"records"|"discover"|"profile"|"support" }
{ type: "sos" }
{ type: "offer", offer: { id, providerId, providerName, kind, specialty, service, date, time, feeMinor|null, currency, expiresAt } }
```

## 3. Signatures

Between Cloudflare and the chat worker, in both directions:

- `X-Chat-Timestamp`: epoch milliseconds, accepted within 30 seconds.
- `X-Chat-Signature`: lowercase hex HMAC-SHA256 of `METHOD\nPATH_WITH_QUERY\nTIMESTAMP\nSHA256_HEX(body)`. This is the same scheme as voice.
- Both sides read `CHAT_WORKER_SECRETS`, comma separated, each at least 32 characters. The first signs and any verifies, so keys can be rotated.

Access pass: an opaque string made by Cloudflare with `CHAT_PASS_SECRET`, which the worker never has. It holds the user, sign-in session, space, conversation, request, attempt and a two-minute expiry.

## 4. Cloudflare to chat worker

### `POST /v1/reply` at `CHAT_WORKER_URL`
`{ requestId, conversationId, language, timeZone, now, pass, turns: [{ role, channel, text }] }`. `now` is epoch milliseconds. `turns` is oldest first and ends with the new user message: at most 20 turns and 8,000 characters, always including the new message.

200 with the reply stream, 401 for a bad signature, 400 for a bad body, or 503 `{ reason: "busy" | "unavailable" }`. If the caller disconnects, the worker still finishes and saves the reply, within the pass lifetime.

`GET /healthz` returns 200 while running. `GET /readyz` returns 503 while shutting down or unconfigured.

## 5. Chat worker to Cloudflare

Signed as in section 3, plus `X-Chat-Pass`. An invalid pass, lost lock or lost access returns 409 `{ stop: true }`, and the worker must stop.

### `POST /v1/chat/worker/tools/:name`
`{ args }` → `{ result, action? }`. Problems the model can explain are returned as 200 with `result.error`.

| Tool | Arguments | Result |
|---|---|---|
| `get_medicines` | none | `{ date, medicines: [{ name, dosage, frequency, today: [{ time, status: "Taken"|"Skipped"|"Due" }] }] }` |
| `get_visits` | none | `{ next: Visit or null, upcoming: [Visit], recent: [Visit] }`. `next` is null when `upcoming` is empty. Visit: `{ date, time, service, providerName, status }`, plus `over: true` in `recent`, where the status can still be Confirmed. Up to 5 each |
| `get_records` | none | `{ access, records: [{ name, category, date }] }`. Up to 20, empty without record access |
| `find_slots` | `providerKind?`, `date?` | `{ options: [{ providerId, name, kind, specialty, date, times[], services[], feeMinor, currency }] }`. Up to 6, one per professional and day, with every open time |
| `offer_visit` | `providerId, date, time, service` | `{ offered: true }` with an `offer` action |

`open_screen` and `open_sos` are handled inside the chat worker.

### `POST /v1/chat/worker/turn`
`{ outcome: "ok"|"failed", text, actions[], usage: [{ provider, model, inputTokens, outputTokens, outcome }] }` → `{ seq }`, or `{ released: true }` when failed. Usage `outcome` is `ok` or `failed`. Limits: 8,000 characters, 10 actions and 40 usage entries. An `offer` action must be returned exactly as the tool gave it, because its ID is a signature of its fields. `ok` saves the reply and releases the lock in one batch. Repeating it returns the same `seq`. A failed reply saves token counts only.

## 6. Voice sharing

- `GET /v1/voice/config` adds `textConsentVersion`.
- `POST /v1/voice/session` accepts `saveText: { consentVersion, conversationId? }`. A wrong version is 412 `reason: "text_consent"`. Without `conversationId` a conversation is created. The response adds `conversationId`, null when text saving is off. A resumed session keeps its original choice.
- `POST /v1/voice/session/save-text` with `{ sessionId, save: false }` → `{ saving: false }` turns saving off for the rest of the call. It cannot turn it on.
- `redeem` adds `saveText` and `turns` (section 4 format, empty when off).
- `POST /v1/voice/turn`, signed as other voice worker calls: `{ sessionId, generation, turns: [{ key, role, text, interrupted }] }` → `{ saved, off }`. `key` is unique within the session and stable across retries. Up to 20 turns per call, up to 4,000 characters each. Accepted from the owning worker and generation while the call is active, and for up to 60 seconds after it ends normally. `off: true` means stop sending.
- Saving never blocks or ends a call.

## 7. Settings

| Name | Where | Meaning |
|---|---|---|
| `CHAT_WORKER_URL` | Cloudflare | Chat worker address |
| `CHAT_WORKER_SECRETS` | Both, secret | Request signing |
| `CHAT_PASS_SECRET` | Cloudflare, secret | Access passes |
| `CHAT_CONSENT_VERSION` | Cloudflare | Default `chat-v1` |
| `VOICE_TEXT_CONSENT_VERSION` | Cloudflare | Default `voice-text-v1` |
| `CHAT_RETENTION_DAYS` | Cloudflare | Default 30 |
| `CHAT_PROVIDER_NAMES` | Cloudflare | Default `Sarvam,Google Gemini` |
| `CHAT_CONTROL_URL` | Chat worker | Cloudflare Worker address |
| `CHAT_LISTEN_ADDR` | Chat worker | Default `:8460` |
| `CHAT_MODELS` | Chat worker | Default `sarvam:sarvam-105b,gemini:gemini-3.1-flash-lite`, in order of preference |
| `SARVAM_API_KEY`, `GEMINI_API_KEY` | Chat worker, secret | Provider keys |
| `CHAT_MAX_REPLIES` | Chat worker | Default 32 |
| `CHAT_ALLOW_MOCK` | Chat worker | Allows the `mock` model. Never in production |
