# Deploying Bloom live voice

Nothing here has been applied to live infrastructure. Each step needs approval.

## 1. Control plane (Cloudflare Worker)
1. Apply the D1 migration: `npx wrangler d1 migrations apply <db> --config backend/wrangler.<env>.jsonc --remote`. This adds `backend/migrations/0013_voice_agent.sql`.
2. Generate the ticket key pair (Node):
   ```js
   const { generateKeyPairSync } = require("node:crypto");
   const k = generateKeyPairSync("ed25519");
   console.log(k.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")); // VOICE_TICKET_PRIVATE_KEY
   console.log(k.publicKey.export({ type: "spki", format: "der" }).toString("base64"));   // VOICE_TICKET_PUBLIC_KEY
   ```
3. Set the Cloudflare secrets `VOICE_TICKET_PRIVATE_KEY`, `VOICE_WORKER_SECRETS` and `TURN_SHARED_SECRET`, and the vars from section A of `voice/.env.example`. Keep `VOICE_ALLOW_MOCK_PROVIDERS=false` outside development.
4. Deploy the Worker. As an operator, publish rate cards and then a route config (provider-config.md). Budgets default to 0, which means no paid work, until you set them.

## 2. Mumbai VM
Prerequisites: Docker with compose v2, a public IP, and DNS `voice.<domain>` and `turn.voice.<domain>` pointing to it.

Firewall (inbound):

| Port | Purpose |
|---|---|
| 443/tcp, 80/tcp | Caddy (WebSocket signalling, ACME) |
| 3478/udp+tcp, 5349/tcp | coturn |
| 49152–49999/udp | coturn relay |
| 50000–50199/udp | worker mum-1 media |
| 50200–50399/udp | worker mum-2 media |

Everything else stays closed, including 6380 (Redis) and 9090/9091 (metrics). These ranges must not overlap LiveKit's ports.

Steps:
1. `cp voice/.env.example voice/infra/.env`, fill sections B, then `chmod 600`.
2. Create `voice/infra/tls/`:
   - an internal CA (`internal-ca.pem`) and per-worker certificates for `mum-N.voice.internal`;
   - the TURN certificate in `tls/turn/`.
   Create `voice/infra/redis/users.acl` from the example in `redis.conf`.
3. Put `TURN_SHARED_SECRET`, the public IP and the realm into `coturn/turnserver.conf` on the host (not in git).
4. Build the worker image (`voice/worker/Dockerfile`, built with `-tags opus,onnx`), push it, and set `VOICE_IMAGE`.
5. `docker compose -p bloom-voice -f voice/infra/docker-compose.yml up -d`.
6. Check:
   - `curl -s 127.0.0.1:9090/readyz` on the VM;
   - `GET /v1/voice/config` shows `live: true`;
   - one synthetic call with `voice/loadtest`.

## 3. Adding a worker
1. Add an id and secret to `VOICE_WORKER_SECRETS`.
2. Add a compose service with its own `VOICE_LISTEN_ADDR`, `VOICE_METRICS_ADDR`, UDP range and certificate.
3. Add a `@mumN` block to the Caddyfile and open its UDP range.

Scale out at 70–80% of the load-tested per-worker capacity, or earlier if p95 first audio, CPU or queue pressure rises. More workers do not raise provider quotas (`VOICE_PROVIDER_CAPS`).

## 4. Draining and upgrades
Send `SIGTERM` to a worker (`docker compose stop voice-worker-1`). It reports `draining` and takes no new calls. Live calls finish, for up to `VOICE_DRAIN_SECONDS` (compose waits 11 minutes). Then it exits. Upgrade workers one at a time. Calls on a worker that stops early can resume elsewhere within 120 s.

## 5. Isolation
- **LiveKit:** this stack shares nothing with `infra/livekit`. It has its own compose project, TURN server, Redis, ports and certificates.
- **Network:** Redis binds to loopback only.
- **Logs:** Caddy logs no URIs or headers.
- **Metrics:** worker metrics, health and readiness listen on 127.0.0.1 only.

## 6. Interruptions
`INTERRUPTION_MIN_WORD_COUNT` is how many real words stop Bloom while the caller is still talking. Dev uses 2. Once the caller finishes, one real word is enough.
- Fillers such as "okay" or "haan", and words Bloom is saying itself, do not count. They wait until Bloom finishes.
- Four or more words that repeat Bloom's own reply are treated as echo and dropped.
- "Yes" while Bloom reads out a booking does not interrupt, so the offer stays.
- Stop words such as "stop" and "ruko" always interrupt.
