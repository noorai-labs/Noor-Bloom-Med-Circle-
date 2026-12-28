import { HttpError } from "./http-error";
import {
  AccessToken,
  ParticipantInfo_State,
  RoomServiceClient,
  TrackSource,
} from "livekit-server-sdk";
import type { CallPhase, CallRefusal, CallState, CallStatus, Presence } from "../src/call-state";
import { callExitCodes, callExitKinds } from "../src/call-types";
import { readJoinWindow, type JoinWindow, type JoinWindowEnv } from "../src/call-window";
import { visitStart, type ClinicState, type Visit } from "../src/clinic";
import { cloudTransition } from "../src/cloud-transition";
import { verificationDay } from "../src/verification-types";
export type CallEnv = JoinWindowEnv & {
  DB: D1Database;
  LIVEKIT_URL?: string;
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
  LIVEKIT_E2EE_SECRET?: string;
};
type CallRow = {
  space_id: string;
  visit_id: string;
  room_id: string;
  schedule_key: string;
  state: "open" | "closing" | "closed";
  ends_at: number;
  started_at: number | null;
  ended_at: number | null;
  patient_joined_at: number | null;
  doctor_joined_at: number | null;
  patient_present: number;
  doctor_present: number;
  presence_at: number;
};
/** Everyone waiting polls every few seconds. They share one LiveKit check per this long. */
const PRESENCE_MS = 2500;
const PRESENCE_TIMEOUT_SECONDS = 2;
const JOINS_PER_MINUTE = 20;
/** Tokens last 90 seconds. LiveKit recreates a deleted room for a late one, so closed rooms are checked again for longer than that. */
const TOKEN_SECONDS = 90;
const RECHECK_CLOSED_MS = 5 * 60000;
export class CallError extends HttpError {}
const fail = (status: number, message: string, reason?: CallRefusal): never => {
  throw new CallError(status, message, reason && { reason });
};
const refusal = (status: number, message: string, reason: CallRefusal) =>
  new CallError(status, message, { reason });
function config(env: CallEnv, requestTimeout = 8) {
  if (
    !env.LIVEKIT_URL ||
    !env.LIVEKIT_API_KEY ||
    !env.LIVEKIT_API_SECRET ||
    !env.LIVEKIT_E2EE_SECRET ||
    env.LIVEKIT_E2EE_SECRET.length < 32
  )
    fail(
      503,
      "Online consultations are not configured yet. Please contact your care team.",
    );
  const url = new URL(env.LIVEKIT_URL!);
  if (
    url.protocol !== "wss:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    fail(503, "The consultation server configuration is invalid.");
  return {
    url: env.LIVEKIT_URL!,
    client: new RoomServiceClient(
      "https://" + url.host,
      env.LIVEKIT_API_KEY!,
      env.LIVEKIT_API_SECRET!,
      { requestTimeout },
    ),
  };
}
export function callWindow(visit: Pick<Visit, "date" | "time">, window: JoinWindow) {
  const match = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(visit.time);
  if (
    !match ||
    +match[1] < 1 ||
    +match[1] > 12 ||
    +match[2] > 59 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(visit.date)
  )
    fail(400, "The appointment time is invalid.");
  const starts = visitStart(visit);
  if (!Number.isFinite(starts)) fail(400, "The appointment date is invalid.");
  return {
    opens: starts - window.early * 60000,
    starts,
    ends: starts + window.late * 60000,
  };
}
async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)),
  );
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
const identityOf = async (env: CallEnv, room: string, user: string) =>
  "member-" + (await hmac(env.LIVEKIT_E2EE_SECRET!, room + ":identity:" + user)).slice(0, 24);
const notFound = (error: unknown) => (error as { code?: string }).code === "not_found";
const plural = (minutes: number) => minutes + (minutes === 1 ? " minute" : " minutes");

/** Says whose verification is missing. The other person can only wait. */
const verificationMessage = (role: string, mineApproved: boolean) =>
  !mineApproved
    ? "Your identity verification is incomplete or has expired. Please complete it to join this consultation."
    : role === "Doctor"
      ? "The patient's identity verification is incomplete or has expired. You can join once it is approved."
      : "Your doctor's verification is incomplete or has expired. You can join once it is approved.";

/** Everything about one call that its patient or assigned doctor may know. Refuses everyone else. */
async function load(env: CallEnv, user: string, space: string, visitId: string) {
  const [members, visits, calls] = await env.DB.batch([
    env.DB.prepare(
      `SELECT m.user_id,m.role,m.provider_id,EXISTS(SELECT 1 FROM verification_applications v
         WHERE v.user_id=m.user_id AND v.kind=m.role AND v.status='Approved' AND v.valid_until>?) AS approved
       FROM memberships m WHERE m.space_id=?`,
    ).bind(verificationDay(), space),
    env.DB.prepare(
      `SELECT j.value AS visit,EXISTS(SELECT 1 FROM json_each(c.state,'$.consultations') n
         WHERE json_extract(n.value,'$.visitId')=json_extract(j.value,'$.id')) AS noted FROM care_spaces c,json_each(c.state,'$.visits') j WHERE c.id=? AND json_extract(j.value,'$.id')=?`,
    ).bind(space, visitId),
    env.DB.prepare("SELECT * FROM consultation_calls WHERE space_id=? AND visit_id=?").bind(space, visitId),
  ]);
  const team = members.results as { user_id: string; role: string; provider_id: string; approved: number }[];
  const me = team.find((m) => m.user_id === user);
  if (!me || !["Patient", "Doctor"].includes(me.role))
    fail(403, "Only this appointment's patient and assigned doctor can join.", "access");
  const found = (visits.results as { visit: string; noted: number }[])[0];
  if (!found) fail(404, "Appointment not found.", "access");
  const visit: Visit = JSON.parse(found.visit);
  if (me!.role === "Doctor" && me!.provider_id !== visit.providerId)
    fail(403, "This consultation is assigned to another doctor.", "access");
  if (visit.service !== "Online Consultation")
    fail(409, "This appointment is not an online consultation.", "access");
  const patients = team.filter((m) => m.role === "Patient");
  const doctors = team.filter((m) => m.role === "Doctor" && m.provider_id === visit.providerId);
  const paired = patients.length === 1 && doctors.length === 1;
  const schedule = visit.date + " " + visit.time;
  const row = (calls.results as CallRow[])[0] as CallRow | undefined;
  return {
    visit,
    noted: !!found.noted,
    visitId,
    space,
    schedule,
    role: me!.role as "Patient" | "Doctor",
    ...callWindow(visit, readJoinWindow(env)),
    patient: patients[0]?.user_id,
    doctor: doctors[0]?.user_id,
    needsVerification: !me!.approved,
    blocked: !paired
      ? refusal(409, "The doctor or patient for this appointment has not been assigned correctly. Please contact your care team.", "access")
      : !patients[0].approved || !doctors[0].approved
        ? refusal(403, verificationMessage(me!.role, !!me!.approved), "access")
        : null,
    // The stored row, which may belong to an earlier time of this visit.
    row,
    // The same row, only when it is about the current time.
    call: row?.schedule_key === schedule ? row : undefined,
  };
}
type Call = Awaited<ReturnType<typeof load>>;

/** Why nobody can be in this call now, or null. */
function refused(env: CallEnv, call: Call) {
  const { status } = call.visit;
  if (status === "Cancelled") return refusal(409, "This appointment has been cancelled.", "cancelled");
  if (status === "Completed") return refusal(409, "This consultation has been completed.", "completed");
  if (status !== "Confirmed" && status !== "In Progress")
    return refusal(409, "This appointment has not been confirmed yet.", "access");
  if (call.blocked) return call.blocked;
  const now = Date.now();
  if (now >= call.ends) return refusal(403, "The appointment time is over, so joining is closed.", "expired");
  if (now < call.opens) {
    const { early, late } = readJoinWindow(env);
    return refusal(
      403,
      `You can join from ${plural(early)} before your appointment until ${plural(late)} after it starts.`,
      "early",
    );
  }
  return null;
}
async function audit(
  env: CallEnv,
  user: string,
  space: string,
  action: string,
  target: string,
) {
  await env.DB.prepare(
    "INSERT INTO security_audit(actor_id,space_id,action,target_id) VALUES (?,?,?,?)",
  )
    .bind(user, space, action, target)
    .run();
}
async function deleteRoom(env: CallEnv, room: string) {
  try {
    await config(env).client.deleteRoom(room);
  } catch (error) {
    if (!notFound(error)) throw error;
  }
}
/** Removes one room everywhere. Safe to repeat. If LiveKit fails, the row stays "closing" and maintenance retries. */
async function closeRoom(env: CallEnv, room: string) {
  await env.DB.prepare(
    "UPDATE consultation_calls SET state='closing' WHERE room_id=? AND state='open'",
  )
    .bind(room)
    .run();
  await deleteRoom(env, room);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE consultation_calls SET state='closed',patient_present=0,doctor_present=0,last_checked=? WHERE room_id=?",
    ).bind(Date.now(), room),
    env.DB.prepare("DELETE FROM consultation_call_participants WHERE room_id=?").bind(room),
    env.DB.prepare("DELETE FROM consultation_call_slots WHERE room_id=?").bind(room),
  ]);
}
/** Closes the visit's room. After a move, pass the new visit: it forgets the old time's call and keeps a room already opened for the new one. */
export async function closeCall(
  env: CallEnv,
  space: string,
  visitId: string,
  moved?: Pick<Visit, "date" | "time">,
) {
  if (moved)
    await env.DB.prepare(
      `UPDATE consultation_calls SET started_at=NULL,ended_at=NULL,ended_by=NULL,patient_joined_at=NULL,doctor_joined_at=NULL
       WHERE space_id=? AND visit_id=? AND schedule_key<>?`,
    )
      .bind(space, visitId, moved.date + " " + moved.time)
      .run();
  const row = await env.DB.prepare(
    "SELECT room_id,schedule_key FROM consultation_calls WHERE space_id=? AND visit_id=? AND state<>'closed'",
  )
    .bind(space, visitId)
    .first<Pick<CallRow, "room_id" | "schedule_key">>();
  if (row && !(moved && row.schedule_key === moved.date + " " + moved.time))
    await closeRoom(env, row.room_id);
}

/** Records that both people met, once, and moves the visit from Confirmed to In Progress. */
async function markStarted(env: CallEnv, call: Call, room: string, actor: string) {
  const at = Date.now();
  for (let attempt = 0; attempt < 4; attempt++) {
    const saved = await env.DB.prepare("SELECT state,revision FROM care_spaces WHERE id=?")
      .bind(call.space)
      .first<{ state: string; revision: number }>();
    if (!saved) return;
    const state: ClinicState = JSON.parse(saved.state);
    const visit = state.visits.find((v) => v.id === call.visitId);
    if (!visit || visit.date + " " + visit.time !== call.schedule) return;
    if (visit.status !== "Confirmed") {
      // Someone else moved it first, or the doctor started the visit by hand.
      if (visit.status === "In Progress")
        await env.DB.prepare(
          "UPDATE consultation_calls SET started_at=? WHERE room_id=? AND started_at IS NULL",
        )
          .bind(at, room)
          .run();
      return;
    }
    const next = cloudTransition(
      { ...state, session: { role: "Doctor", providerId: visit.providerId, identifier: "" } },
      { type: "status", visitId: visit.id, status: "In Progress" },
      crypto.randomUUID(),
    );
    // Each statement runs only if the one before it changed a row, so a lost race changes nothing.
    const [moved] = await env.DB.batch([
      env.DB.prepare(
        "UPDATE care_spaces SET state=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND revision=?",
      ).bind(JSON.stringify({ ...next, session: null }), call.space, saved.revision),
      env.DB.prepare(
        "INSERT INTO security_audit(actor_id,space_id,action,target_id) SELECT ?,?,'call.start',? WHERE changes()>0",
      ).bind(actor, call.space, visit.id),
      env.DB.prepare(
        "UPDATE consultation_calls SET started_at=COALESCE(started_at,?) WHERE space_id=? AND visit_id=? AND changes()>0",
      ).bind(at, call.space, visit.id),
      env.DB.prepare(
        "UPDATE appointment_slots SET status='In Progress',updated_at=CURRENT_TIMESTAMP WHERE space_id=? AND visit_id=? AND changes()>0",
      ).bind(call.space, visit.id),
    ]);
    if (moved.meta.changes) return;
  }
}

/** Asks LiveKit who is in the room. Returns the last known answer when it was asked just now or does not reply. */
async function observe(env: CallEnv, call: Call, actor: string, force = false) {
  const row = call.call;
  if (!row || row.state !== "open" || !call.patient || !call.doctor) return row;
  const now = Date.now();
  const claimed = await env.DB.prepare(
    "UPDATE consultation_calls SET presence_at=? WHERE room_id=? AND state='open' AND (? OR presence_at<=?)",
  )
    .bind(now, row.room_id, force ? 1 : 0, now - PRESENCE_MS)
    .run();
  if (!claimed.meta.changes) return row;
  let inside: Set<string>;
  try {
    const people = await config(env, PRESENCE_TIMEOUT_SECONDS).client.listParticipants(row.room_id);
    inside = new Set(
      people.filter((p) => p.state === ParticipantInfo_State.ACTIVE).map((p) => p.identity),
    );
  } catch (error) {
    if (!notFound(error)) return row;
    inside = new Set();
  }
  const patient = inside.has(await identityOf(env, row.room_id, call.patient)) ? 1 : 0;
  const doctor = inside.has(await identityOf(env, row.room_id, call.doctor)) ? 1 : 0;
  await env.DB.prepare(
    `UPDATE consultation_calls SET patient_present=?1,doctor_present=?2,
       patient_joined_at=COALESCE(patient_joined_at,CASE WHEN ?1 THEN ?3 END),
       doctor_joined_at=COALESCE(doctor_joined_at,CASE WHEN ?2 THEN ?3 END)
     WHERE room_id=?4 AND state='open' AND presence_at=?3`,
  )
    .bind(patient, doctor, now, row.room_id)
    .run();
  if (patient && doctor && !row.started_at) await markStarted(env, call, row.room_id, actor);
  return (
    (await env.DB.prepare("SELECT * FROM consultation_calls WHERE room_id=?")
      .bind(row.room_id)
      .first<CallRow>()) ?? row
  );
}

function presence(row: CallRow | undefined, who: "patient" | "doctor"): Presence {
  if (row?.state === "open" && row[`${who}_present`]) return "present";
  return row?.[`${who}_joined_at`] ? "left" : "absent";
}
async function callState(env: CallEnv, call: Call, user: string): Promise<CallState> {
  const { visit, role } = call;
  const now = Date.now();
  const active = visit.status === "Confirmed" || visit.status === "In Progress";
  const row = active && now < call.ends ? await observe(env, call, user) : call.call;
  const phase: CallPhase = !active
    ? "closed"
    : now >= call.ends
      ? "expired"
      : row?.ended_at
        ? "ended"
        : now < call.opens
          ? "early"
          : "open";
  let blocked = active && phase !== "expired" ? call.blocked : null;
  if (active && phase !== "expired" && !blocked)
    try {
      config(env);
    } catch (error) {
      blocked = error as CallError;
    }
  return {
    serverNow: now,
    opensAt: call.opens,
    startsAt: call.starts,
    endsAt: call.ends,
    // Seeing both people just now may have started the visit.
    visitStatus: visit.status === "Confirmed" && row?.started_at ? "In Progress" : visit.status,
    phase,
    startedAt: row?.started_at ?? null,
    endedAt: row?.ended_at ?? null,
    patient: presence(row, "patient"),
    doctor: presence(row, "doctor"),
    canJoin: !blocked && (phase === "open" || (phase === "ended" && role === "Doctor" && now >= call.opens)),
    canEnd: role === "Doctor" && phase === "open" && row?.state === "open",
    canStartNow:
      role === "Doctor" &&
      (phase === "early" || phase === "expired") &&
      (visit.status === "Confirmed" || !call.noted),
    blocked: blocked?.message ?? null,
    needsVerification: !!blocked && blocked === call.blocked && call.needsVerification,
  };
}
export async function revokeCallSession(
  env: CallEnv,
  user: string,
  session: string,
) {
  const rows = (
    await env.DB.prepare(
      "SELECT DISTINCT c.* FROM consultation_calls c JOIN consultation_call_participants p ON p.room_id=c.room_id WHERE p.user_id=? AND p.session_id=? AND c.state<>'closed'",
    )
      .bind(user, session)
      .all<CallRow>()
  ).results;
  for (const row of rows) await closeRoom(env, row.room_id);
}
async function callRefused(env: CallEnv, row: CallRow) {
  const patient = await env.DB.prepare(
    "SELECT user_id FROM memberships WHERE space_id=? AND role='Patient' LIMIT 1",
  )
    .bind(row.space_id)
    .first<{ user_id: string }>();
  if (!patient) return true;
  try {
    const call = await load(env, patient.user_id, row.space_id, row.visit_id);
    return !call.call || !!refused(env, call);
  } catch (error) {
    if (error instanceof CallError) return true;
    throw error;
  }
}
export async function maintainCalls(env: CallEnv) {
  const slots = (
    await env.DB.prepare(
      "SELECT room_id,reserved_at FROM consultation_call_slots WHERE reserved_at<?",
    )
      .bind(Date.now() - 30000)
      .all<{ room_id: string; reserved_at: number }>()
  ).results;
  const closed = (
    await env.DB.prepare(
      "SELECT room_id FROM consultation_calls WHERE state='closed' AND last_checked>?",
    )
      .bind(Date.now() - RECHECK_CLOSED_MS)
      .all<{ room_id: string }>()
  ).results;
  if (slots.length || closed.length) {
    try {
      const live = new Set(
        (
          await config(env).client.listRooms([...slots, ...closed].map((s) => s.room_id))
        ).map((r) => r.name),
      );
      for (const { room_id } of closed) if (live.has(room_id)) await deleteRoom(env, room_id);
      for (const slot of slots)
        if (!live.has(slot.room_id))
          await env.DB.prepare(
            "DELETE FROM consultation_call_slots WHERE room_id=? AND reserved_at=?",
          )
            .bind(slot.room_id, slot.reserved_at)
            .run();
    } catch {
      console.error("Consultation capacity check will retry");
    }
  }
  const rows = (
    await env.DB.prepare(
      "SELECT * FROM consultation_calls WHERE state<>'closed' ORDER BY last_checked LIMIT 50",
    ).all<CallRow>()
  ).results;
  for (const row of rows)
    try {
      await env.DB.prepare(
        "UPDATE consultation_calls SET last_checked=? WHERE room_id=?",
      )
        .bind(Date.now(), row.room_id)
        .run();
      if (
        row.state === "closing" ||
        row.ends_at <= Date.now() ||
        (await callRefused(env, row))
      )
        await closeRoom(env, row.room_id);
    } catch {
      console.error("Consultation call check will retry");
    }
}
/** Only fixed words are stored. Anything else, or an older app that sends nothing, is a plain leave. */
function leaveAction(reason: unknown) {
  const [kind, code, more] = typeof reason === "string" ? reason.split(".") : [];
  const known =
    more === undefined &&
    (callExitKinds as readonly string[]).includes(kind) &&
    (callExitCodes as readonly string[]).includes(code);
  return known ? `call.leave.${kind}.${code}` : "call.leave";
}
async function leave(
  env: CallEnv,
  user: string,
  session: string,
  space: string,
  visitId: string,
  joinId: unknown,
  reason: unknown,
) {
  const mine = await env.DB.prepare(
    `SELECT p.room_id,p.identity,p.last_issued FROM consultation_call_participants p
     JOIN consultation_calls c ON c.room_id=p.room_id
     WHERE c.space_id=? AND c.visit_id=? AND p.user_id=? AND p.session_id=?`,
  )
    .bind(space, visitId, user, session)
    .first<{ room_id: string; identity: string; last_issued: number }>();
  // An older join, such as another tab or a delayed request, must not remove the newer one.
  if (!mine || (typeof joinId === "number" && joinId !== mine.last_issued)) return;
  const { client } = config(env);
  try {
    await client.removeParticipant(mine.room_id, mine.identity);
  } catch (error) {
    if (!notFound(error)) throw error;
  }
  const left = await env.DB.prepare(
    "DELETE FROM consultation_call_participants WHERE room_id=? AND user_id=? AND session_id=? AND last_issued=?",
  )
    .bind(mine.room_id, user, session, mine.last_issued)
    .run();
  if (!left.meta.changes) return;
  await audit(env, user, space, leaveAction(reason), visitId);
  const waiting = await env.DB.prepare(
    "SELECT 1 FROM consultation_call_participants WHERE room_id=? LIMIT 1",
  )
    .bind(mine.room_id)
    .first();
  if (waiting) return;
  const remaining = await client.listParticipants(mine.room_id).catch((error) => {
    if (notFound(error)) return [];
    throw error;
  });
  if (remaining.length) return;
  // Checked in the same statement, so a person joining at this moment keeps the room.
  const empty = await env.DB.prepare(
    "UPDATE consultation_calls SET state='closing' WHERE room_id=?1 AND state='open' AND NOT EXISTS (SELECT 1 FROM consultation_call_participants WHERE room_id=?1)",
  )
    .bind(mine.room_id)
    .run();
  if (empty.meta.changes) await closeRoom(env, mine.room_id);
}

async function end(env: CallEnv, user: string, call: Call) {
  if (call.role !== "Doctor")
    fail(403, "Only the assigned doctor can end the consultation for everyone.", "access");
  if (!call.call) return;
  // A short call may end before any check saw both people.
  const row = (await observe(env, call, user, true))!;
  const ended = await env.DB.prepare(
    "UPDATE consultation_calls SET ended_at=?,ended_by=?,state=CASE state WHEN 'open' THEN 'closing' ELSE state END WHERE room_id=? AND ended_at IS NULL",
  )
    .bind(Date.now(), user, row.room_id)
    .run();
  if (ended.meta.changes) await audit(env, user, call.space, "call.end", call.visitId);
  if (row.state !== "closed")
    try {
      await closeRoom(env, row.room_id);
    } catch {
      // It is recorded as ended, so every status check already refuses. Maintenance deletes the room.
      console.error("Ended consultation cleanup will retry");
    }
}

async function limitJoins(env: CallEnv, user: string) {
  const bucket = "call-join:" + user,
    minute = Math.floor(Date.now() / 60000);
  const [, counted] = await env.DB.batch<{ count: number }>([
    env.DB.prepare("DELETE FROM voice_rate_limits WHERE bucket=? AND window<?").bind(bucket, minute),
    env.DB.prepare(
      "INSERT INTO voice_rate_limits(bucket,window,count) VALUES (?,?,1) ON CONFLICT(bucket,window) DO UPDATE SET count=count+1 RETURNING count",
    ).bind(bucket, minute),
  ]);
  if (counted.results[0].count > JOINS_PER_MINUTE)
    fail(429, "Too many attempts to join. Wait a minute, then try again.");
}

function checkJoin(env: CallEnv, call: Call) {
  const reason = refused(env, call);
  if (reason) throw reason;
  if (call.role === "Patient" && call.call?.ended_at)
    fail(409, "Your doctor ended this consultation.", "ended");
}

/** The open room for this visit time, made or reopened if needed. Undefined when someone else changed it meanwhile. */
async function openRoom(env: CallEnv, call: Call) {
  const { row, space, visitId, schedule } = call;
  const room = "bloom-" + crypto.randomUUID();
  if (row && (row.state !== "open" || !call.call)) {
    if (row.state !== "closed") await closeRoom(env, row.room_id);
    // A new room has a new encryption key. The history stays unless the visit has a new time.
    await env.DB.prepare(
      `UPDATE consultation_calls SET room_id=?1,state='open',ends_at=?2,presence_at=0,ended_at=NULL,ended_by=NULL,
         started_at=CASE WHEN schedule_key=?3 THEN started_at END,
         patient_joined_at=CASE WHEN schedule_key=?3 THEN patient_joined_at END,
         doctor_joined_at=CASE WHEN schedule_key=?3 THEN doctor_joined_at END,
         schedule_key=?3
       WHERE room_id=?4 AND state='closed' AND (ended_at IS NULL OR schedule_key<>?3 OR ?5='Doctor')`,
    )
      .bind(room, call.ends, schedule, row.room_id, call.role)
      .run();
  } else if (!row)
    await env.DB.prepare(
      "INSERT OR IGNORE INTO consultation_calls(space_id,visit_id,room_id,schedule_key,ends_at,created_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(space, visitId, room, schedule, call.ends, Date.now())
      .run();
  else return row;
  const opened = await env.DB.prepare(
    "SELECT * FROM consultation_calls WHERE space_id=? AND visit_id=? AND state='open' AND schedule_key=?",
  )
    .bind(space, visitId, schedule)
    .first<CallRow>();
  return opened ?? undefined;
}

/** One try at joining. Undefined means the call changed meanwhile and the caller should look again. */
async function tryJoin(env: CallEnv, user: string, session: string, space: string, visitId: string) {
  const call = await load(env, user, space, visitId);
  checkJoin(env, call);
  const settings = config(env);
  const row = await openRoom(env, call);
  if (!row) return;
  await env.DB.prepare(
    "INSERT OR IGNORE INTO consultation_call_slots(slot,room_id,reserved_at) SELECT candidate,?,? FROM (SELECT 1 AS candidate UNION ALL SELECT 2 UNION ALL SELECT 3) WHERE NOT EXISTS (SELECT 1 FROM consultation_call_slots WHERE room_id=?) AND NOT EXISTS (SELECT 1 FROM consultation_call_slots WHERE slot=candidate) ORDER BY candidate LIMIT 1",
  )
    .bind(row.room_id, Date.now(), row.room_id)
    .run();
  const slot = await env.DB.prepare(
    "UPDATE consultation_call_slots SET reserved_at=? WHERE room_id=?",
  )
    .bind(Date.now(), row.room_id)
    .run();
  if (!slot.meta.changes)
    fail(
      503,
      "All three consultation slots are busy. Please try again after a call ends.",
    );
  try {
    await settings.client.createRoom({
      name: row.room_id,
      emptyTimeout: 120,
      departureTimeout: 20,
      maxParticipants: 2,
    });
    const again = await load(env, user, space, visitId);
    checkJoin(env, again);
    if (again.schedule !== call.schedule)
      fail(409, "This consultation has a new time. Refresh before joining.", "rescheduled");
  } catch (error) {
    try {
      // Unless access was refused, keep the room for anyone else in it. Maintenance frees the slot once the room is gone.
      const closing = await env.DB.prepare(
        "UPDATE consultation_calls SET state='closing' WHERE room_id=? AND state<>'closed' AND (? OR NOT EXISTS (SELECT 1 FROM consultation_call_participants WHERE room_id=? AND user_id<>?))",
      )
        .bind(row.room_id, error instanceof CallError ? 1 : 0, row.room_id, user)
        .run();
      if (closing.meta.changes || error instanceof CallError) await closeRoom(env, row.room_id);
    } catch {
      console.error("Failed call provisioning cleanup will retry");
    }
    throw error;
  }
  const identity = await identityOf(env, row.room_id, user);
  const registered = await env.DB.prepare(
    `INSERT INTO consultation_call_participants(room_id,user_id,session_id,identity,last_issued)
     SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM consultation_calls WHERE room_id=? AND state='open')
       AND NOT EXISTS (SELECT 1 FROM reminder_revoked_sessions WHERE user_id=? AND session_id=?)
     ON CONFLICT(room_id,user_id) DO UPDATE SET session_id=excluded.session_id,identity=excluded.identity,
       last_issued=MAX(excluded.last_issued,last_issued+1) RETURNING last_issued`,
  )
    .bind(row.room_id, user, session, identity, Date.now(), row.room_id, user, session)
    .first<{ last_issued: number }>();
  if (!registered) {
    // The call was closed while this join was running. Remove the room and slot it may have made again.
    const current = await env.DB.prepare("SELECT 1 FROM consultation_calls WHERE room_id=? AND state='open'")
      .bind(row.room_id)
      .first();
    if (!current) await closeRoom(env, row.room_id);
    return;
  }
  const token = new AccessToken(env.LIVEKIT_API_KEY!, env.LIVEKIT_API_SECRET!, {
    identity,
    name: call.role,
    ttl: TOKEN_SECONDS,
  });
  token.addGrant({
    room: row.room_id,
    roomJoin: true,
    canSubscribe: true,
    canPublish: true,
    canPublishData: false,
    canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA],
    canUpdateOwnMetadata: false,
  });
  await audit(env, user, space, "call.join", visitId);
  return {
    serverUrl: settings.url,
    token: await token.toJwt(),
    roomId: row.room_id,
    sharedKey: await hmac(env.LIVEKIT_E2EE_SECRET!, row.room_id + ":media"),
    endsAt: call.ends,
    startedAt: row.started_at,
    role: call.role,
    encryption: "required",
    joinId: registered.last_issued,
  };
}

export async function callRoute(
  request: Request,
  env: CallEnv,
  user: string,
  session: string,
) {
  const url = new URL(request.url),
    match = url.pathname.match(/^\/v1\/calls\/([^/]+)\/(join|status|state|leave|end)$/);
  if (!match) fail(404, "Call endpoint not found.");
  const [visitId, operation] = [decodeURIComponent(match![1]), match![2]],
    space = url.searchParams.get("space") || "";
  if (!space || space.length > 200 || visitId.length > 200)
    fail(400, "Choose an appointment and care space.");
  if (request.method !== (operation === "status" || operation === "state" ? "GET" : "POST"))
    fail(405, "Unsupported call request.");
  if (operation === "leave") {
    const body = (await request.json().catch(() => null)) as { joinId?: unknown; reason?: unknown } | null;
    await leave(env, user, session, space, visitId, body?.joinId, body?.reason);
    return Response.json({ ok: true });
  }
  if (operation === "join") {
    if (
      await env.DB.prepare(
        "SELECT 1 FROM reminder_revoked_sessions WHERE user_id=? AND session_id=?",
      )
        .bind(user, session)
        .first()
    )
      fail(401, "Sign in again before joining a call.");
    await limitJoins(env, user);
    for (let attempt = 0; attempt < 4; attempt++) {
      const joined = await tryJoin(env, user, session, space, visitId);
      if (joined) return Response.json(joined);
    }
    fail(409, "This call just changed. Try joining again.");
  }
  const call = await load(env, user, space, visitId);
  if (operation === "state") return Response.json(await callState(env, call, user));
  if (operation === "end") {
    await end(env, user, call);
    return Response.json({ ok: true });
  }
  const { status } = call.visit;
  if (call.row && !call.call && (status === "Confirmed" || status === "In Progress"))
    fail(409, "This consultation has a new time.", "rescheduled");
  const reason = refused(env, call);
  if (reason) throw reason;
  if (call.call?.ended_at) fail(409, "Your doctor ended this consultation.", "ended");
  const member =
    call.call?.state === "open" &&
    (await env.DB.prepare(
      "SELECT 1 FROM consultation_call_participants WHERE room_id=? AND user_id=? AND session_id=?",
    )
      .bind(call.call.room_id, user, session)
      .first());
  if (!member) fail(403, "Your call session has ended.", "access");
  const row = await observe(env, call, user);
  return Response.json({
    allowed: true,
    endsAt: call.ends,
    startedAt: row?.started_at ?? null,
  } satisfies CallStatus);
}
