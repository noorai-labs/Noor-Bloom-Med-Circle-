# Rolling back Bloom live voice

The app always keeps typed text, so voice can be switched off without breaking the app. Push-to-talk is retired (`src/legacy/`).

| Problem | Fastest safe action |
|---|---|
| Bad provider config | `POST /v1/voice/config/rollback { "version": <last good> }`. New sessions use it at once; live sessions keep their pinned version. |
| One provider misbehaving | Publish a config with that entry `enabled: false`. Open circuits already route around it. |
| Bad worker build | Drain the new workers (`docker compose stop`), set `VOICE_IMAGE` to the previous tag, then `up -d`. Do one worker at a time. |
| Costs running away | Set `VOICE_SESSION_BUDGET_MICROS=0` or `VOICE_DAILY_BUDGET_MICROS=0` and redeploy the Worker. New paid work stops at once, and calls fall back to text. |
| Turn live voice off entirely | Set `VOICE_SESSION_CAP=0`, or remove `VOICE_PUBLIC_URL`. `GET /v1/voice/config` reports `live: false`, and the app opens the typing view. |
| Suspected credential leak | Rotate per secrets.md. Revoking `VOICE_WORKER_SECRETS` for a worker cuts it off at its next request: within one lease renewal, at most 5 s. |
| Bad Worker (API) deploy | `wrangler rollback` to the previous version. Migration 0013 only adds tables, so older code ignores them. |

Database: migration 0013 is additive. Do not drop its tables during a rollback: they hold usage and spend history. After a control-plane rollback, check `GET /v1/voice/metrics` for open reservations. They are reconciled at their estimate after `VOICE_RECONCILE_AFTER_SECONDS`.

Bookings made by voice are ordinary visits created through `/v1/actions`. A rollback never touches them.
