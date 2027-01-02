# Voice control plane: D1 prototype → PostgreSQL

The voice routes (`backend/voice-agent/routes.ts`) depend only on `VoiceRepository` (`backend/voice-agent/repository.ts`). The D1 adapter (`d1-repository.ts`) holds every SQL statement. A PostgreSQL adapter implements the same interface over `backend/postgres/voice_agent.sql`, with the same tables, columns and units. Swapping it should not change any business logic.

## How D1 and PostgreSQL differ here

| Concern | D1 (now) | PostgreSQL (target) |
|---|---|---|
| Transactions | No interactive transactions. One statement, or one `batch()` that commits or rolls back as a unit. | `BEGIN … COMMIT` on one pooled connection (`PostgresAdapter.transaction`). |
| Concurrency | Single writer per database: statements and batches run one at a time. A guard inside a statement (`INSERT … SELECT … WHERE <condition>`) cannot interleave with another write. | Many concurrent writers. Guards need row locks (`SELECT … FOR UPDATE`) or `SERIALIZABLE`. A plain `WHERE` guard is not enough for counts under READ COMMITTED. |
| Dependent steps | Later batch statements gate on `changes()>0` from the previous one. | Ordinary control flow inside the transaction. |
| Capacity counting | Counted from live leases (`COUNT(*) … lease_expires_ms > now`). Expired seats free themselves. | Lock `voice_capacity` rows (global, then providers by name, then worker), then count live leases. |
| Database time | `CAST(unixepoch('subsec')*1000 AS INTEGER)` | `(extract(epoch from clock_timestamp())*1000)::bigint` |
| One open offer per session | Enforced by the batch (invalidate, then insert) | Also enforced by the partial unique index `voice_offers_one_open` |
| Rate-card immutability | `BEFORE UPDATE` trigger | `BEFORE UPDATE OR DELETE` trigger |
| JSON config | TEXT | JSONB |

Never assume row locks on D1. The D1 code does not use them: every invariant is one statement or one atomic batch.

## Repository methods as PostgreSQL transactions

Lock order is always: `voice_capacity` (global, then `provider:*` sorted by name, then `worker:<id>`), then `voice_sessions`, then `voice_budgets`, then `voice_daily_spend`. A fixed order prevents deadlocks.

| Method | PostgreSQL transaction |
|---|---|
| `admit` | Lock the capacity rows `FOR UPDATE`. End the user's other pending sessions, and stop if the user still has a live one. Count live leases per scope. Insert the session with `ON CONFLICT (user_id, request_id) DO NOTHING`, and insert the budget row. Roll back if any count is at its cap. |
| `takeOver` | Lock the capacity rows, then `SELECT … FROM voice_sessions WHERE id=$1 FOR UPDATE`. Check user, generation, released or expired state, resume window and deadline, and that the user has no other live session. Then `generation = generation + 1`, set the new worker and `state='pending'`, and clear the grant. Concurrent resumes wait on the row lock, so the loser sees the new generation and converges. |
| `issueTicket` | Insert the ticket with `expires = LEAST(now + ttl, deadline)`. |
| `redeem` | Lock the ticket `FOR UPDATE`, check it is unconsumed and unexpired, consume it. Lock the session, check pending, worker and generation. Activate with the grant hash and lease. |
| `renewLease`, `release`, `end`, `checkpoint` | A single `UPDATE … WHERE id AND generation AND worker_id AND state AND lease_expires_ms > now`. This is already atomic in PostgreSQL. |
| `reserve` | Lock the session (check it is active, the generation and lease are current, and the worker matches). Lock the budget, then upsert and lock the daily row. Check `settled + reserved + amount <= cap` for both. Insert the reservation `ON CONFLICT (attempt_id) DO NOTHING`, then increment `reserved` on both. |
| `settle` | Lock the reservation (`state='reserved'`), the budget and the daily row. Move the amount from reserved to settled and insert the usage event. A repeat finds the reservation settled and is a no-op. |
| `createOffer` | Lock the session (active owner and generation). Invalidate the open offer and insert the new one. |
| `recordBooking` | Insert the result `ON CONFLICT DO NOTHING` and consume the offer. To get one transaction for the visit and the result (design §8), call the booking domain logic with the same transaction adapter. |
| `publishRoute` | `SELECT … FOR UPDATE` the active row, supersede it, insert `MAX(version)+1`. |
| `insertRateCards` | Plain INSERT. A primary-key conflict means the price version already exists. |

## Cutover

1. Apply `backend/postgres/voice_agent.sql` to staging after `schema.sql`. Seed `voice_capacity` with `global`, `provider:<name>` and `worker:<id>` rows from `VOICE_SESSION_CAP`, `VOICE_PROVIDER_CAPS` and each worker's `VOICE_MAX_CALLS`.
2. Run `scripts/voice-agent-test.cjs` against the PostgreSQL adapter and add race tests: parallel admits at the cap, parallel resumes, parallel reservations near the budget, and a stale-generation write after takeover.
3. Drain voice: put every worker in `draining` and wait for live sessions to reach zero (at most `VOICE_SESSION_MAX_SECONDS`).
4. Copy only `voice_route_versions` and `voice_rate_cards`. Do not migrate sessions, tickets, offers, reservations or checkpoints: they are short-lived. Export usage events and daily spend for billing history.
5. Switch the API adapter. Verify with one synthetic call, then reopen.
6. Never send live traffic back to D1. On failure, stop admissions (drain) and fix forward or restore PostgreSQL.
