# Secrets and where they live

| Secret | Lives in | Set with | Who reads it | Rotation |
|---|---|---|---|---|
| `VOICE_TICKET_PRIVATE_KEY` (Ed25519, PKCS#8 DER, base64) | Cloudflare Worker | `wrangler secret put` | API, to sign tickets | New key pair: deploy the public key to workers first, then the private key. Tickets live 60 s, so the overlap is short. |
| `VOICE_TICKET_PUBLIC_KEY` (SPKI DER, base64) | Worker `.env` | compose | Go worker | Not secret, but keep it in step with the private key. |
| `VOICE_WORKER_SECRETS` (JSON `{id: [secrets]}`) | Cloudflare Worker | `wrangler secret put` | API, to verify worker requests | Prepend the new secret, redeploy that worker with it, then remove the old one. |
| `VOICE_WORKER_SECRET` (one per worker) | Worker `.env` | compose | Go worker, to sign requests | As above. |
| `TURN_SHARED_SECRET` | Cloudflare Worker and the coturn host | `wrangler secret put`; `static-auth-secret` in turnserver.conf | API signs, coturn verifies | Change both together. Issued credentials expire after `VOICE_TURN_TTL_SECONDS`. |
| `DEEPGRAM_API_KEY`, `GEMINI_API_KEY`, `CARTESIA_API_KEY`, `SARVAM_API_KEY` | Worker `.env` only | compose | Go provider adapters | Rotate at the vendor, update `.env`, then drain and restart workers one at a time. A revoked key opens that provider's circuit as `disabled_auth`. |
| Redis password | `voice/infra/redis/users.acl` and `REDIS_URL` | host file (0600) | Redis, Go worker | Change both, restart Redis. Checkpoints are lost, so resume starts fresh. |
| Internal CA and worker TLS keys | `voice/infra/tls/` | host files (0600) | Caddy, workers | Reissue before expiry. |

Rules:
- The app never holds a provider key. It gets a single-use ticket, short-lived TURN credentials and its Clerk session. Nothing else.
- No credential appears in a URL. Tickets go in the first WebSocket message, and provider keys go in headers (`Authorization`, `x-goog-api-key`).
- Normal logs contain session ids, stages, providers and numbers only: no transcripts, tool arguments or results, tickets, grants or keys. Setting `VOICE_LOG_TRANSCRIPTS=true` with `VOICE_LOG_FILE` adds conversation text to that file. Use it only for test calls with synthetic speech.
- The retired push-to-talk routes (`/v1/voice/stt-token`, `/v1/voice/tts`) are no longer routed (`backend/legacy/push-to-talk.ts`). The Cloudflare secrets `DEEPGRAM_API_KEY` and `CARTESIA_API_KEY` are unused and can be deleted with `wrangler secret delete`.

Public app config (ships in the bundle): `EXPO_PUBLIC_API_URL` only. Signalling URLs, tickets and TURN servers come per session from `POST /v1/voice/session`.
