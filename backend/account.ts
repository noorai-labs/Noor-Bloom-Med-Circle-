import { doctorDashboardId } from "../src/care-space-ids";
import type { ClinicState } from "../src/clinic";
import { verificationDay } from "../src/verification-types";
import { closeCall, type CallEnv } from "./calls";
import { D1Adapter } from "./db/adapter";
import { HttpError } from "./http-error";
import { wakeReminders, type ReminderEnv } from "./reminders";
import { fileKey } from "./storage";
import { D1VoiceRepository } from "./voice-agent/d1-repository";
import { isOperator, readJson, type VoiceAgentEnv } from "./voice-agent/routes";

type Env = ReminderEnv & CallEnv & VoiceAgentEnv & { FILES: R2Bucket; FILES_PREFIX?: string };

const CONFIRM_WORD = "DELETE";
const RECENT_SIGN_IN_MINUTES = 10;
/** Finished deletions are swept again this long, to catch a write that was already running. */
const RESWEEP_MS = 2 * 86_400_000;
const NIGHTLY_LIMIT = 20;

// In every query below ?1 is the user and ?2 is their own care space.
const SESSIONS = "SELECT id FROM voice_sessions WHERE user_id=?1 OR space_id=?2";
const CONVERSATIONS = "SELECT id FROM conversations WHERE user_id=?1 OR space_id=?2";
const ROOMS = "SELECT room_id FROM consultation_calls WHERE space_id=?2";
const APPLICATIONS = "SELECT id FROM verification_applications WHERE user_id=?1";
const DOCUMENTS = "SELECT id FROM verification_documents WHERE user_id=?1";

/** What a deletion removes, children before the rows they reference. */
export const DELETED: [table: string, where: string][] = [
  ["voice_booking_results", `session_id IN (${SESSIONS})`],
  ["voice_offers", `session_id IN (${SESSIONS})`],
  ["voice_tickets", `session_id IN (${SESSIONS})`],
  ["voice_reservations", `session_id IN (${SESSIONS})`],
  ["voice_budgets", `session_id IN (${SESSIONS})`],
  ["voice_sessions", "user_id=?1 OR space_id=?2"],
  ["conversation_messages", `conversation_id IN (${CONVERSATIONS})`],
  ["conversations", "user_id=?1 OR space_id=?2"],
  ["voice_rate_limits", "bucket IN ('stt-token:'||?1,'tts:'||?1,'record-upload:'||?1,'record-scan:'||?1,'call-join:'||?1,'chat-send:'||?1)"],
  ["reminder_deliveries", "user_id=?1 OR space_id=?2"],
  ["reminder_devices", "user_id=?1 OR space_id=?2"],
  ["reminder_settings", "user_id=?1 OR space_id=?2"],
  ["reminder_revoked_sessions", "user_id=?1"],
  ["consultation_call_slots", `room_id IN (${ROOMS})`],
  ["consultation_call_participants", `user_id=?1 OR room_id IN (${ROOMS})`],
  ["consultation_calls", "space_id=?2"],
  ["appointment_slots", "space_id=?2"],
  ["completed_operations", "space_id=?2"],
  ["record_versions", "space_id=?2"],
  ["attachments", "space_id=?2"],
  ["workspace_join_requests", "user_id=?1 OR space_id=?2"],
  ["workspace_organizations", "space_id=?2"],
  ["provider_favorites", "user_id=?1"],
  ["verification_submission_documents", `application_id IN (${APPLICATIONS}) OR document_id IN (${DOCUMENTS})`],
  ["verification_events", `application_id IN (${APPLICATIONS})`],
  ["verification_applications", "user_id=?1"],
  ["verification_documents", "user_id=?1"],
  ["memberships", "user_id=?1 OR space_id=?2"],
  ["care_spaces", "id=?2"],
];

/**
 * What stays after a deletion. How long is a product and legal decision that has not been made.
 * To delete a category as well, move its table to DELETED.
 */
export const KEPT: Record<string, string> = {
  security_audit: "Who did what and when: ids and action names only",
  account_deletions: "The deleted id, so it cannot be used again",
  voice_usage_events: "Cost totals, with the call id removed",
  chat_usage: "Cost totals, with the conversation id removed",
  voice_daily_spend: "Cost totals per day, for all users together",
};
const UNLINKED = [
  `UPDATE voice_usage_events SET attempt_id='deleted:'||lower(hex(randomblob(16))),session_id='deleted' WHERE session_id IN (${SESSIONS})`,
  `UPDATE chat_usage SET request_id='deleted',conversation_id='deleted' WHERE conversation_id IN (${CONVERSATIONS})`,
];

/** Tables that hold no patient data. Staff rows here make the deletion refuse. */
export const NOT_PATIENT_DATA = [
  "organizations",
  "voice_workers",
  "voice_rate_cards",
  "voice_route_versions",
  "verification_reviewers",
  "organization_admins",
  "doctor_availability",
];

const STAFF_MESSAGE =
  "This account is used for professional or administrative work, so it cannot be deleted here. Contact the MedBloom team.";
// ?3 is the time now in milliseconds and ?4 is today in India.
const BLOCKERS: [where: string, message: string][] = [
  ["memberships WHERE user_id=?1 AND role IN ('Doctor','Nurse','Admin')", STAFF_MESSAGE],
  ["verification_applications WHERE user_id=?1 AND kind<>'Patient'", STAFF_MESSAGE],
  ["verification_reviewers WHERE user_id=?1", STAFF_MESSAGE],
  ["organization_admins WHERE user_id=?1", STAFF_MESSAGE],
  ["doctor_availability WHERE user_id=?1", STAFF_MESSAGE],
  ["appointment_slots WHERE provider_id=?1", STAFF_MESSAGE],
  ["voice_route_versions WHERE created_by=?1", STAFF_MESSAGE],
  [
    "memberships WHERE role='Patient' AND ((user_id=?1 AND space_id<>?2) OR (space_id=?2 AND user_id<>?1))",
    "This account shares a care space with another patient, so it cannot be deleted here. Contact the MedBloom team.",
  ],
  [
    "consultation_calls WHERE space_id=?2 AND state<>'closed' AND ends_at>?3",
    "A consultation call is open. End it, then delete your account.",
  ],
  [
    "voice_sessions WHERE user_id=?1 AND state IN ('pending','active') AND lease_expires_ms>?3",
    "A Bloom voice call is open. End it, then delete your account.",
  ],
  [
    "appointment_slots WHERE space_id=?2 AND status='In Progress' AND date>=?4",
    "A visit is in progress. Delete your account after it is completed.",
  ],
];

const spaceOf = (user: string) => "personal_" + user;
const STARTED = "EXISTS (SELECT 1 FROM account_deletions WHERE user_id=?1)";

export async function accountDeleted(db: D1Database, user: string) {
  return !!(await db.prepare("SELECT 1 FROM account_deletions WHERE user_id=?").bind(user).first());
}

export async function refuseDeletedAccount(db: D1Database, user: string) {
  if (await accountDeleted(db, user))
    throw new HttpError(403, "This account was deleted. Its data cannot be opened or changed.");
}

/** Blocks the account, hides its care space from everyone else and cancels its visits, all at once. */
async function start(env: Env, user: string) {
  const space = spaceOf(user);
  if (isOperator(env, user)) throw new HttpError(409, STAFF_MESSAGE);
  const now = Date.now();
  const today = verificationDay();
  const values = [user, space, now, today];
  const row = await env.DB.prepare(
    `SELECT ${BLOCKERS.map(([where], i) => `EXISTS(SELECT 1 FROM ${where}) AS b${i}`).join(",")}`,
  )
    .bind(...values)
    .first<Record<string, number>>();
  const blocked = BLOCKERS.find((_, i) => row?.["b" + i]);
  if (blocked) throw new HttpError(409, blocked[1]);

  const saved = await env.DB.prepare("SELECT state FROM care_spaces WHERE id=?").bind(space).first<{ state: string }>();
  const visits = saved ? (JSON.parse(saved.state) as ClinicState).visits : [];
  const [started] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO account_deletions(user_id,requested_ms,attempted_ms)
       SELECT ?1,?3,?3 WHERE ${BLOCKERS.map(([where]) => `NOT EXISTS (SELECT 1 FROM ${where})`).join(" AND ")}
       ON CONFLICT(user_id) DO NOTHING`,
    ).bind(...values),
    env.DB.prepare(
      "INSERT INTO security_audit(actor_id,space_id,action) SELECT ?,?,'account.delete.start' WHERE changes()>0",
    ).bind(user, space),
    // The care space disappears, so a cancelled entry without patient details goes to the doctor's own dashboard.
    ...visits
      .filter((v) => ["Requested", "Confirmed"].includes(v.status) && v.date >= today)
      .map((v) =>
        env.DB.prepare(
          `UPDATE care_spaces SET state=json_insert(state,'$.visits[#]',json(?2)),revision=revision+1
           WHERE id=?3 AND ${STARTED} AND EXISTS (SELECT 1 FROM appointment_slots
             WHERE space_id=?4 AND visit_id=?5 AND status IN ('Requested','Confirmed'))`,
        ).bind(
          user,
          JSON.stringify({
            id: "visit-closed-" + crypto.randomUUID(),
            providerId: v.providerId,
            providerKind: v.providerKind,
            date: v.date,
            time: v.time,
            service: v.service,
            frequency: "",
            address: "",
            reason: "",
            status: "Cancelled",
            checklist: [false, false, false, false],
            notes: "",
          }),
          doctorDashboardId(v.providerId),
          space,
          v.id,
        ),
      ),
    ...cutOff(env, user),
  ]);
  if (!started.meta.changes && !(await accountDeleted(env.DB, user)))
    throw new HttpError(409, "Your account changed a moment ago. Try again.");
}

/** Frees the visit slots and removes everyone else's access. Safe to repeat. */
function cutOff(env: Env, user: string) {
  const space = spaceOf(user);
  return [
    env.DB.prepare(`DELETE FROM appointment_slots WHERE space_id=?2 AND ${STARTED}`).bind(user, space),
    env.DB.prepare(`DELETE FROM memberships WHERE space_id=?2 AND user_id<>?1 AND ${STARTED}`).bind(user, space),
    env.DB.prepare(
      `UPDATE voice_sessions SET state='revoked',grant_hash=NULL,lease_expires_ms=?3,end_reason='account_deleted'
       WHERE (user_id=?1 OR space_id=?2) AND state NOT IN ('ended','revoked') AND ${STARTED}`,
    ).bind(user, space, Date.now()),
  ];
}

async function emptyPrefix(env: Env, prefix: string) {
  for (;;) {
    const { objects } = await env.FILES.list({ prefix });
    if (!objects.length) return;
    await env.FILES.delete(objects.map(({ key }) => key));
  }
}

/** Every step can be repeated. It throws unless nothing is left. */
async function purge(env: Env, user: string) {
  const db = env.DB;
  if (!(await accountDeleted(db, user))) throw new Error("Deletion was not started");
  const space = spaceOf(user);
  await db.prepare("UPDATE account_deletions SET attempted_ms=? WHERE user_id=?").bind(Date.now(), user).run();
  await db.batch(cutOff(env, user));

  const calls = await db
    .prepare("SELECT visit_id FROM consultation_calls WHERE space_id=? AND state<>'closed'")
    .bind(space)
    .all<{ visit_id: string }>();
  for (const call of calls.results) await closeCall(env, space, call.visit_id);

  // Open reservations count against everyone's daily limit, so they are settled before they go.
  const voice = new D1VoiceRepository(new D1Adapter(db));
  const open = await db
    .prepare(
      `SELECT r.attempt_id,r.session_id,r.amount_micros,s.price_version FROM voice_reservations r
       JOIN voice_sessions s ON s.id=r.session_id WHERE r.state='reserved' AND r.session_id IN (${SESSIONS})`,
    )
    .bind(user, space)
    .all<{ attempt_id: string; session_id: string; amount_micros: number; price_version: number }>();
  for (const r of open.results)
    await voice.settle({
      attemptId: r.attempt_id, sessionId: r.session_id, units: 0, amountMicros: r.amount_micros,
      priceVersion: r.price_version, outcome: "reconciled",
    });

  // The scheduler wipes itself when it sees a deleted account. 410 proves that it did.
  if ((await wakeReminders(env, user, space)).status !== 410) throw new Error("Reminder scheduler was not cleared");

  const files = [fileKey(env, space + "/"), fileKey(env, "record-reports/" + encodeURIComponent(space) + "/")];
  for (const prefix of files) await emptyPrefix(env, prefix);
  const documents = await db
    .prepare("SELECT id FROM verification_documents WHERE user_id=?")
    .bind(user)
    .all<{ id: string }>();
  for (let i = 0; i < documents.results.length; i += 1000)
    await env.FILES.delete(documents.results.slice(i, i + 1000).map(({ id }) => fileKey(env, "verification/" + id)));

  await db.batch([
    ...UNLINKED.map((sql) => db.prepare(sql).bind(user, space)),
    ...DELETED.map(([table, where]) => bindOwner(db, `DELETE FROM ${table} WHERE ${where}`, user)),
  ]);

  // An upload that was running may have stored its file after the first pass.
  for (const prefix of files) await emptyPrefix(env, prefix);
  const left = await db.batch<{ found: number }>(
    DELETED.map(([table, where]) => bindOwner(db, `SELECT EXISTS(SELECT 1 FROM ${table} WHERE ${where}) AS found`, user)),
  );
  if (left.some(({ results }) => results[0].found)) throw new Error("Some rows were written during the deletion");
  await db.batch([
    db.prepare(
      "UPDATE account_deletions SET completed_ms=? WHERE user_id=? AND completed_ms IS NULL",
    ).bind(Date.now(), user),
    db.prepare(
      "INSERT INTO security_audit(actor_id,space_id,action) SELECT ?,?,'account.delete.done' WHERE changes()>0",
    ).bind(user, space),
  ]);
}

const bindOwner = (db: D1Database, sql: string, user: string) =>
  sql.includes("?2") ? db.prepare(sql).bind(user, spaceOf(user)) : db.prepare(sql).bind(user);

export async function accountRoute(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  user: string,
  signedInMinutesAgo: number,
): Promise<Response> {
  if (request.method !== "POST") throw new HttpError(405, "Method not allowed.");
  const { body } = await readJson(request);
  if (body.confirm !== CONFIRM_WORD) throw new HttpError(400, `Type ${CONFIRM_WORD} to confirm.`);
  if (!(await accountDeleted(env.DB, user))) {
    if (signedInMinutesAgo < 0 || signedInMinutesAgo > RECENT_SIGN_IN_MINUTES)
      throw new HttpError(
        403,
        `For your safety, sign out and sign in again. Then delete your account within ${RECENT_SIGN_IN_MINUTES} minutes.`,
      );
    await start(env, user);
  }
  const work = purge(env, user);
  ctx.waitUntil(work.catch(() => {}));
  try {
    await work;
  } catch {
    console.error("Account deletion will retry");
    throw new HttpError(
      503,
      "Your account is closed, but deleting its data has not finished. Try again now, or we will finish it tonight.",
    );
  }
  return Response.json({ deleted: true });
}

export async function finishAccountDeletions(env: Env) {
  const rows = await env.DB.prepare(
    "SELECT user_id FROM account_deletions WHERE completed_ms IS NULL OR completed_ms>? ORDER BY completed_ms IS NOT NULL,attempted_ms LIMIT ?",
  )
    .bind(Date.now() - RESWEEP_MS, NIGHTLY_LIMIT)
    .all<{ user_id: string }>();
  for (const { user_id } of rows.results)
    await purge(env, user_id).catch(() => console.error("Account deletion will retry"));
}
