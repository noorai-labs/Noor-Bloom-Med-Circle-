# Develop and test Bloom chat

Contract: [api-contracts.md](api-contracts.md). Reasons behind the design: [design/chat-design.md](design/chat-design.md).

## Where things are

| Path | Contents |
|---|---|
| `chat/api/` | Part of the Cloudflare Worker. `routes.ts` serves the app and the chat worker, `conversations.ts` holds every database query, `tools.ts` reads care data, `security.ts` makes access passes and offer IDs |
| `chat/worker/` | Go service that writes replies. `agent` runs the model and tools, `models` connects to Sarvam and Gemini, `safety` checks text, `control` calls Cloudflare |
| `chat/infra/` | Docker Compose and Caddy |
| `src/chat/` | App client, history and consent |
| `backend/migrations/0014_chat.sql`, `0015_chat_language_event.sql` | Tables |

## Run it locally

No provider account is needed: the mock model answers with fixed sentences.

1. Add these to the ignored file `backend/.dev.vars`, using your own random strings of 32 characters or more:

   ```text
   CHAT_WORKER_URL=http://127.0.0.1:8460
   CHAT_WORKER_SECRETS=<random string>
   CHAT_PASS_SECRET=<another random string>
   ```

2. Create the local database once with `npx wrangler d1 migrations apply DB --local --config backend/wrangler.jsonc`, then run `npx wrangler dev --config backend/wrangler.jsonc`. Clerk settings are in [backend/SETUP.md](../../backend/SETUP.md).
3. In `chat/worker`, set `CHAT_CONTROL_URL` to the backend address, `CHAT_WORKER_SECRETS` to the same string, `CHAT_ALLOW_MOCK=true` and `CHAT_MODELS=mock:mock`. Then run `go run ./cmd/worker`.

With the mock model, "medicine" runs a medicine lookup and "visit" produces a booking card.

## Tests

| Command | Checks |
|---|---|
| `npm run test:cloud` | API, access, locks, tools, booking and voice sharing, with a fake chat worker |
| `npm test` | App client |
| `go vet ./... && go test ./...` in `chat/worker` | Replies, safety, fallback and shutdown, with fake providers |
| `npm run test:chat` | The real backend and the real Go worker together, with 40 people chatting. Needs Go. For more people, run `node scripts/chat-e2e-test.cjs 200` afterwards |
| `go run ./cmd/evaluate` in `chat/worker` | The real model, with made-up care data: language, lookups, cards, screen buttons and dates in long chats. Needs `SARVAM_API_KEY` or `GEMINI_API_KEY`. It uses the provider quota and waits when the limit is reached |
| `go run ./cmd/loadtest -h` in `chat/worker` | Load on one worker, without the backend |

CI runs the first two only.

## Change something

- **Prompt or tool list:** `internal/agent/prompt.go`. Run `cmd/evaluate` before and after, because small wording changes can break other languages. A new tool also needs a case in `chat/api/tools.ts`, which must filter by the user's access.
- **Model or order:** set `CHAT_MODELS` and restart the workers. No app release is needed.
- **Safety rules:** `internal/safety`. Add the sentence to `safety_test.go` first. Include allowed sentences as well, because the rules can also block harmless ones.
- **Model connection:** voice has its own copy in `voice/worker/internal/providers/llm`. Check whether it needs the same fix.
- **Consent wording:** raise `CHAT_CONSENT_VERSION` or `VOICE_TEXT_CONSENT_VERSION` when what is collected, shared or kept changes, so people are asked again.
