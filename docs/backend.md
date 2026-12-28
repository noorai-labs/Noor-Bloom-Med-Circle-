# Backend guide

One Cloudflare Worker (`backend/worker.ts`) with D1 for data, R2 for files and a Durable Object for medicine reminders. Clerk issues the sign-in tokens. PostgreSQL is a planned target: its schema is validated in CI, but the app does not read or write it.

## Request flow

1. `fetch` rejects origins that are not in `ALLOWED_ORIGINS` and adds the CORS and no-store headers.
2. `route` serves the few endpoints that need no user: health, logo, calendar callback, and voice and chat worker requests, which carry their own signature.
3. `userId` verifies the Clerk token.
4. `routeAs` passes voice, chat, calls, verification, providers, availability and workspaces to their own files, and handles care spaces, records and actions itself.
5. For care-space routes, `access()` loads the space and decides what this user may see.

Throw `HttpError(status, message)` for an expected failure; the message reaches the user. Any other error becomes a generic 500, and only a fixed line is logged.

| File | Responsibility |
|---|---|
| `worker.ts` | Routing, access, care actions, records and files |
| `prescription.ts` | Gemini document checks, medicine scans and report summaries |
| `reminders.ts` | `MedicineReminderScheduler` Durable Object and push delivery |
| `calls.ts` | LiveKit appointment calls: join, status, state, leave and end. The contract is in [consultation-lifecycle.md](design/consultation-lifecycle.md) |
| `account.ts` | Patient account deletion. Lists every table as deleted, kept or not patient data |
| `verification.ts`, `providers.ts`, `availability.ts`, `workspaces.ts` | Professional onboarding, directory, schedules and organizations |
| `voice-agent/` | Live voice control plane |
| `../chat/api/` | Bloom chat: conversations, tools and booking offers. See [chat](../chat/README.md) |
| `storage.ts` | `fileKey()`, the environment prefix for R2 keys |

## Approaches to keep

**One JSON document per care space.** `care_spaces.state` holds the clinic state and `revision` guards it. An action updates the row only if the revision still matches; otherwise the caller gets a 409 and reloads. This keeps the care rules in one shared function, at the cost of a 750,000-character limit per space.

**Safe retries.** Each action carries an operation ID, stored in `completed_operations`. Repeating one returns the current state without applying it twice.

**Dependent writes go in one batch.** Follow-up statements use `WHERE changes()>0`, so they do nothing when the revision check failed. Statement order matters.

**The database prevents double booking.** The `appointment_active_slot` unique index is the real guard. The earlier lookup only gives a clearer error.

**The server decides roles and access.** Roles come from `memberships`, never the request. Doctors and nurses also need a current approved verification. Record access is granted separately from membership, and only by the patient.

**Doctors can move only their own visits.** `reschedule` runs the same slot and working-hours checks for a doctor as for a patient. A new time clears `rescheduleRequested` on the visit. `/v1/spaces` returns `newTimeRequested` to the assigned doctor, because each patient has a separate care space.

**LiveKit says who is in a call, never the app.** `observe()` in `calls.ts` asks LiveKit at most once every 2.5 seconds per room and stores the answer, so waiting people can poll cheaply. If LiveKit does not reply, the stored answer is used. The first time it reports both people, the visit moves to In Progress in the same guarded batch as any other care change.

**Call history belongs to a visit time.** Leaving and rejoining reuses the `consultation_calls` row with a new room. A new date or time clears the history.

**Files are private.** Always build R2 keys with `fileKey()`, because the environments share a bucket. Deleting a record must also delete everything derived from it, such as its report summary.

**AI output is untrusted.** Get consent before sending a document to Gemini, treat text inside it as data, validate the response shape, and never add advice the document does not contain.

**Conversations are private to one person.** Chat and voice text is saved per user and care space, expires 30 days after the last message, and is never shown to doctors or family. Voice text is saved only if the caller chose it.

**Logs stay generic.** Do not log tokens, record contents or transcripts. Use `audit()` to record who accessed what.

## Why the code does this

These steps look removable but are not.

| Where | Reason |
|---|---|
| `saveReport` in `worker.ts` re-checks the file after storing a summary | The record may have been deleted during the scan. Without the check, its medical summary would remain |
| Summary calls in `prescription.ts` use two attempts of 7 seconds | Two model calls must finish within the 30 seconds Cloudflare allows after a response |
| The doctor-match POST also passes its scan to `waitUntil` | The app stops waiting after 20 seconds. The scan still finishes, so a retry finds it saved |
| An author of `unknown` counts as no author | Correcting an old record that has no author stores that word |
| Maintenance looks again at rooms closed in the last 5 minutes | A join token lasts 90 seconds, and LiveKit recreates a deleted room for a late one |
| `leave` takes a `joinId` | A delayed leave, or one from an old tab, must not remove a newer join by the same person |
| `closeCall` takes the moved visit | A room opened for the new time must survive the cleanup of the old one |
| `reply.go` in the voice worker waits for prefetched speech before settling | Failed reservations must remove themselves first, or the spend is settled wrongly |
| `call.go` clears `lastFinal` before each flush | An earlier final transcript may cover only part of the audio |
| `asr/sarvam.go` holds a final that belongs to an earlier utterance | The caller resumed speaking. Treating it as the answer to the latest pause would cut off their words |

## Database changes

- **D1:** add the next numbered file in `backend/migrations/`. Never edit an applied one. Avoid triggers: the test runners cannot handle semicolons inside a statement. Merging to `dev` applies migrations to the dev database.
- **New tables:** add each one to `DELETED`, `KEPT` or `NOT_PATIENT_DATA` in `backend/account.ts`. `account-delete-test.cjs` fails until you do.
- **PostgreSQL:** never edit `backend/postgres/schema.sql`, not even a comment. CI compares its checksum with the installed baseline and fails if one byte differs. Schema changes need a numbered migration. `voice_agent.sql` is a specification and is not applied automatically.

## Environments

| Config | Environment | Database |
|---|---|---|
| `wrangler.nonprod.jsonc`, `--env dev` | Dev | `bloom-med-dev` |
| `wrangler.nonprod.jsonc`, `--env qa` | QA | `bloom-med-qa` |
| `wrangler.main.jsonc` | Main | `bloom-med-main` |
| `wrangler.jsonc` | Original deployment; also used for local test builds | `bloom-med` |

See [cloudflare-account-migration.md](cloudflare-account-migration.md) before touching the last two.

The join window comes from `CALL_JOIN_EARLY_MINUTES` (default 10) and `CALL_JOIN_LATE_MINUTES` (default 60). To test calls at any time, raise them in `wrangler.nonprod.jsonc`, up to 1440. Values above the defaults work only where `FILES_PREFIX` is `dev/` or `qa/`, so production cannot be widened by copying a setting. An invalid value means the default. `src/call-window.ts` is the only definition, and each snapshot carries the result as `state.joinWindow`.

A merge to `dev` validates, migrates and deploys the dev Worker automatically. Secrets belong in Cloudflare, never in these files.

## Add an endpoint

1. Put it in the file that owns the area, after authentication.
2. For care data, call `access()` and check the role and `recordsAccess`.
3. Parse bodies with `boundedJson()` and validate every field.
4. Audit reads and changes of sensitive data.
5. Test the success, wrong-user, wrong-role and invalid-input cases.

## Checks

```powershell
npm run typecheck:backend
npm run test:cloud
```

`test:cloud` builds the Worker and runs it in Miniflare with local D1 and R2. If you add a test file, connect it to a script that `package.json` runs, or CI will skip it.
