# Deploy Bloom chat

Nothing here has been deployed. The image, Compose file and Caddyfile have not been run, because Docker was not available during development. Deployment needs the owner's approval.

## Before the first deployment

- Approve the consent wording, the 30-day retention period and the use of Sarvam and Gemini for typed health questions.
- Have native speakers review the fixed phrases and safety rules in Hindi, Telugu, Kannada and Tamil.
- Get a host name for the chat server and provider keys for each environment.

## 1. Chat server

1. Copy `chat/infra/.env.example` to `.env` on the server, readable only by its owner, and fill it in. Never commit it.
2. In `chat/infra`, run `docker compose up -d --build`. Three workers start behind Caddy, each handling up to `CHAT_MAX_REPLIES` replies.
3. Check that `docker compose ps` shows every worker as healthy.

Caddy uses ports 80 and 443. The voice server's Caddy uses them too, so put chat on another machine or add its route to the existing Caddy.

## 2. Cloudflare Worker

1. Merging to `dev` applies the chat migrations (`0014_chat.sql`, `0015_chat_language_event.sql`) and deploys the dev Worker. Chat stays off until it is configured.
2. Set the secrets for that environment with `wrangler secret put`: `CHAT_WORKER_SECRETS`, the same value as the server, and `CHAT_PASS_SECRET`, which the chat server must never have.
3. Set `CHAT_WORKER_URL` to the chat server address. Chat turns on when all three are present.

Deploy the Cloudflare Worker before the voice workers. An older voice worker ignores the new fields and saves nothing.

## 3. Check with a test account

- Send a message in each language, and one that needs a medicine lookup.
- Confirm a visit offer and check that it appears once in Appointments.
- Type an emergency phrase and check that SOS appears.
- Stop the primary model's key and check that the backup answers.
- Make one call with text saving on and one with it off, then check history.

## Operate

| Task | How |
|---|---|
| Turn chat off | Remove `CHAT_WORKER_URL`. The app uses on-device answers. History stays readable |
| Add capacity | Raise `CHAT_REPLICAS` and list every worker in `CHAT_UPSTREAMS`. More workers do not raise provider limits: one reply uses 2 to 4 model requests, and Sarvam allows 60 a minute on pay as you go |
| Rotate the signing secret | Put the new secret second on both sides, then first on both sides, then remove the old one |
| Rotate `CHAT_PASS_SECRET` | Replace it. Replies in progress stop, and offers already on screen can no longer be saved by those replies. Saved offers still work |
| Update | Deploy the new image. A stopping worker finishes its replies first, for up to two minutes |
| Roll back | Redeploy the previous image or Worker. Leave migrations 0014 and 0015 in place, because older code ignores them |

Watch for `reply finished` lines whose outcome is not `done`, repeated `Chat worker refused a request` lines in Cloudflare, and 503 answers. Logs hold IDs, timings and token counts, never messages.

## Dev on Neon-VC

- The chat worker runs from `/opt/bloom-chat` with `docker-compose.yml` and `docker-compose.neon.yml`. It has no public address.
- Cloudflare reaches it through its own tunnel, `bloom-chat-dev`, and the Workers VPC service bound as `CHAT_WORKER` in `backend/wrangler.nonprod.jsonc`. The host in `CHAT_WORKER_URL` is only a label when this binding exists.
- The tunnel token is in `chat/infra/.tunnel-token` on the server, readable only by its owner. It is ignored by git.
- Update: copy `chat/worker` to the server, then run `docker compose -f docker-compose.yml -f docker-compose.neon.yml up -d --build worker` in `infra`.
