# Bloom chat: design

Status: steps 1 to 6 are built and tested locally, 26 December 2026. Nothing is deployed. Step 7 (audio) is not started.

Bloom chat answers typed questions about a person's care, opens the right screen and helps request visits. Voice and chat share one private text history. Saving call audio is a separate, optional choice. See [Call archives](call-archives.md) for audio consent, storage and playback. Video consultation archives remain separate from chat.

## 1. Goals

- Real answers in English, Hindi, Telugu, Kannada and Tamil, streamed as they are written.
- One history for voice and chat, visible only to the person who had the conversation.
- Grow by adding workers, with no code changes.
- Keep existing rules for access, consent and booking. A chat failure must not affect voice or the rest of the app.

Not in the first version: file uploads in chat, reading record contents, changing medicines, cancelling visits, and use by doctors or nurses.

## 2. Architecture

```text
             Bloom AI screen
        typing |          | speaking
               v          v
    Cloudflare Worker   Voice worker (Go) --- Redis: two-minute reconnect state
     sign-in, access,         |
     consent, sessions        |
        |        ^            |
 signed |        | tools and  | recent turns, finished turns,
 request|        | saved turns| opt-in audio chunks
        v        |            v
   Chat worker x N (Go)   Cloudflare Worker --- D1: conversations, messages
         |                        +--- private R2: call audio and transcripts
        v
   Sarvam, then Gemini
```

| Part | Responsibility |
|---|---|
| App | Show messages, take consent, check for emergencies first, confirm bookings |
| Cloudflare Worker (`chat/api`) | The only public entry. Sign-in, access, sessions, history and tools |
| Chat worker (`chat/worker`) | Prompt, model calls, tool loop, output safety and streaming. Stores nothing |
| D1 | Conversations, messages and token counts |

**Approach:** the app talks to chat through Cloudflare, not directly as in voice. Voice needs direct connections for live audio; text does not. This keeps one public address and checks access on every message.

## 3. Folders

```text
chat/
  README.md               short overview
  docs/                   guides, with this file in docs/design/
  api/                    runs inside the Cloudflare Worker
    routes.ts             app and worker endpoints
    conversations.ts      sessions, history, reply lock, expiry
    tools.ts              medicines, visits, records, slots
    policy.ts             languages, consent version, size limits
    security.ts           request signatures and access passes
  worker/
    cmd/worker/           start, health check, clean shutdown
    internal/
      server/             signature check, streaming, concurrency
      agent/              prompt, history, tool loop
      models/             Sarvam, Gemini, fallback
      safety/             input and output checks
      control/            signed calls to Cloudflare
    Dockerfile
  infra/                  compose file, load balancer
```

Outside this folder, add chat and archive migrations, route hooks in `backend/worker.ts`, history support in `backend/voice-agent/` and `voice/worker/`, and the app screens. The consultation integration has its own release gate.

## 4. Sessions

| Rule | Behaviour |
|---|---|
| Open | Continue the latest conversation if it was active in the last 30 minutes. Otherwise start a new one |
| Reopen | Any unexpired conversation can be continued from the history list |
| One reply at a time | A lock with an expiry on the conversation. A second request gets 409. A crashed worker's lock expires by itself |
| Linked Bloom call in progress | The call owns the conversation. Typed input goes to the call and stays out of the recording. What is kept afterwards depends on the two saving choices below |
| Retry | The same `requestId` returns the saved reply and never adds a second message |
| Lost connection | The worker finishes and saves the reply. The app gets it on retry |
| Access removed or signed out | Refused at the next message, because access is checked every time |
| Care space changed | A conversation belongs to one care space and is not carried to another |

### Saving choices

| Choice | When asked | Default | Effect |
|---|---|---|---|
| Save conversation text | Before the first voice call. Remembered, and can be changed at any time | No choice made for the user | Finished voice turns join the shared history, and Bloom can use recent chat and voice turns as context |
| Save call audio | Before every call | Off | Audio is kept as described in [Call archives](call-archives.md) |

- Each choice works alone. Refusing either one, or both, never blocks a call.
- With text saving off, the call leaves no text in the history and does not load earlier turns.
- Turning text saving off stops new turns at once. Turns already saved stay until the user deletes them or they expire.
- Typed chat has its own notice, because it needs a saved history to work.

## 5. Data

```sql
conversations
  id, user_id, space_id, language, consent_version,
  next_seq, reply_request_id, reply_expires_ms,
  created_ms, last_active_ms, expires_ms

conversation_messages
  conversation_id, seq, request_id,
  role      ('user' | 'assistant' | 'call'),
  channel   ('chat' | 'voice'),
  text NULL, archive_id NULL, created_ms
  CHECK chat rows have text and no archive_id
  CHECK voice turns have role 'user' or 'assistant', text and no archive_id
  CHECK call cards have role 'call', a unique archive_id and no text
  PRIMARY KEY (conversation_id, seq)
  UNIQUE (conversation_id, request_id, role)

chat_usage
  request_id, conversation_id, provider, model,
  input_tokens, output_tokens, outcome, created_ms
```

`voice_sessions` gains a nullable `conversation_id`. The text choice is stored on the session when the call starts and checked again on every save. A call with saved audio also gets one card row that links to its archive.

- `next_seq` moves in the same database batch as the message, so voice and chat turns stay in order.
- Voice turns are saved only while text saving is on. Each uses its call, generation and turn number as `request_id`, so a retry or reconnect never adds it twice.
- For Bloom's side, save only sentences that were sent to the caller, and mark a reply that was interrupted.
- Saved text and saved audio have separate lifetimes. Deleting the audio keeps the text. Deleting the conversation deletes both.
- Keep raw tool results, audio, passes and prompts out of the conversation tables. Never import consultation content.
- The model receives the most recent authorized turns that fit a fixed size. Resolve voice context only after rechecking its permission and expiry. Older permitted turns stay visible to the user.

## 6. API

App endpoints, using the normal sign-in:

| Endpoint | Purpose |
|---|---|
| `GET /v1/chat/config` | Whether chat is available, languages, providers and consent version |
| `POST /v1/chat/conversations` | Start a conversation |
| `GET /v1/chat/conversations` | List the user's conversations in a care space |
| `GET /v1/chat/conversations/:id/messages` | Read messages, in pages |
| `POST /v1/chat/conversations/:id/messages` | Send `{ requestId, text, language }` and stream the reply |
| `DELETE /v1/chat/conversations/:id` | Delete one |
| `DELETE /v1/chat/conversations` | Delete all of the user's conversations in a care space |

Reply events: `text`, `action` (open a screen, offer a slot, open SOS), `done` and `error`.

Worker endpoints, signed and never called by the app:

| Endpoint | Purpose |
|---|---|
| `POST /v1/chat/worker/tools/:name` | Run one tool for the current message |
| `POST /v1/chat/worker/turn` | Save the reply and token counts, then release the lock |
| `POST /v1/voice/turn` | Save one finished voice turn when text saving is on |
| [Archive ingestion](call-archives.md#ingestion-and-storage) | Save consented Bloom audio and timed segments by generation and sequence |

Voice receives recent turns in its existing `redeem` response only when text saving is on.

## 7. One message, step by step

1. The app checks for an emergency on the phone. If found, it shows 112 and SOS without waiting for the network.
2. The app sends the message with a new `requestId`.
3. Cloudflare checks sign-in, access and consent, takes the reply lock and saves the message.
4. It sends permitted recent turns to a chat worker with a two-minute pass for this user, care space and message.
5. The worker calls the model. If data is needed, it calls a tool, and Cloudflare checks access again.
6. Each sentence passes the safety check before it is streamed.
7. The worker saves the reply and releases the lock. The app shows any button that came with it.

## 8. Tools

| Tool | Result |
|---|---|
| `get_medicines` | Active medicines, today's times and what is marked taken |
| `get_visits` | Upcoming and recent visits |
| `get_records` | Record names, types and dates, only with record access |
| `find_slots` | Open times with verified doctors and nurses |
| `offer_visit` | A card with a Confirm button |
| `open_screen` | A button to an allowed app screen. After the first message, a screen that does not match a lookup in the same reply is kept only if a short second model call, which sees only the latest message and the reply before it, agrees the user asked for it |
| `open_sos` | The emergency screen |

**Booking:** only a tap on Confirm sends the request, through the existing `/v1/actions` route with its own operation ID. The same slot checks apply. An offer made in chat cannot be confirmed by a "yes" in a voice call, or the other way round.

## 9. Scaling and failures

- **Workers are interchangeable.** Add copies behind the load balancer, which sends each message to the least busy one.
- **Overload:** each worker has a maximum number of replies in progress and answers 503 at once when full.
- **Model failure:** Gemini takes over if Sarvam fails before any text was sent. After text was sent, the app offers Retry instead of mixing two answers.
- **Everything unavailable:** the app uses its on-device answers and says that Bloom AI is offline.
- **Restart:** a worker stops taking messages, finishes its replies and exits.
- **Isolation:** chat has its own container, secrets and limits, so it cannot take capacity from calls.
- **First limits to watch:** provider rate limits, then D1 writes. Two message writes per turn is small, but voice adds to them.

There is no spending cap yet, by decision. Token counts are recorded so one can be set before launch.

## 10. Safety and privacy

- The user agrees before the first message. The notice names the providers and says typed conversations are saved. Voice text and call audio each have their own versioned consent, and agreeing to one never covers another.
- Only the owner can read a conversation. Family members, doctors and admins cannot.
- Conversations, typed and spoken, expire 30 days after the last message. Deny expired reads immediately and purge nightly. Manual deletion immediately removes access and schedules cleanup of linked Bloom archives. Saved audio has its own fixed expiry. Chat activity cannot extend it.
- Bloom does not diagnose, recommend medicines or change doses. It may repeat a saved medicine and dose as written in the app.
- Messages and tool results are treated as data, not instructions. Tools work only for the user and care space in the pass.
- Production logs contain opaque IDs, timings and error types. See [debugging rules](call-archives.md#debugging) for isolated synthetic tests.
- Provider keys exist only on the chat worker.

## 11. Voice changes

1. Optionally bind a server-verified `conversationId` to the session. Check the current owner, care space, expiry and text choice.
2. When text saving is on, load recent turns at the start and save each finished turn. When audio saving is on, apply the [call archive protocol](call-archives.md). A saving failure must leave the call usable.
3. Keep two-minute Redis reconnect state separate from durable history. Invalidate affected checkpoints on deletion or withdrawal.
4. Remove content from four normal log sites before the pilot. These include a missing final result replaced by partial text, a skipped noisy turn and a blocked reply in `call.go`, and a cancelled sentence in `reply.go`.

The current no-recording policy remains in force until approval and implementation. Update `voice/README.md`, the app notices and consent versions together before activation.

## 12. App changes

- Stream replies on the Bloom AI screen, with Stop and Retry.
- Add New chat, a history list and delete.
- Show saved voice turns in the same thread, marked with a small microphone. When audio was saved, show one card for the call with playback.
- Ask the two saving choices separately. Never combine them in one button. Show consultation archives only under the corresponding visit.
- Keep the design, languages, large text and reduced motion as they are. Demo mode keeps its on-device answers.

## 13. Build order

1. Database, sessions and history endpoints.
2. Chat worker with fake providers, then Sarvam and Gemini.
3. Tools and booking card.
4. App screen, history and consent.
5. Shared voice text, after its access and consent tests pass.
6. Load test, then dev deployment once approved.
7. Bloom call audio, then consultation recording, each behind its own flag under the [archive rollout](call-archives.md#implementation-and-release-gates). Neither delays steps 1 to 6.

**Tests that must pass:** another user cannot read or continue a conversation; removed access stops the next message; retries do not duplicate; two phones cannot get two replies at once; voice and chat turns stay in order; provider failure falls back; unsafe text is not shown; expired conversations are deleted; each of the four combinations of text and audio choices saves exactly what was agreed.

## 14. Decisions and alternatives

| Decision | Alternative | Reason |
|---|---|---|
| Go through Cloudflare | Connect directly, like voice | Simpler and safer for text |
| History in D1 | Redis only | It must outlast a call and be deletable by the user |
| Fetch data with tools | Send the whole care file | Shares only what a question needs |
| Separate copy of model connections | Share Go code with voice | Leaves live voice untouched. Provider changes must be made twice |
| Separate text and audio choices | Save both or neither | Shared history should not require a recording |
| Recent turns only | Summarize older turns | Cheaper, and avoids errors in summaries. Add later if needed |

## 15. Needed before going live

- Separate approvals for typed history, Bloom Voice storage and consultation storage, including retention periods, deletion rights and consent wording.
- A server address, provider keys and signing secrets.
- Approval to deploy, and a live test in all five languages.
