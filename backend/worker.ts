import { validateSchedule } from "./availability";
import { D1Adapter } from "./db/adapter";
import { accountRoute, finishAccountDeletions, refuseDeletedAccount } from "./account";
import { D1VoiceRepository } from "./voice-agent/d1-repository";
import { scanDoctorMatch, scanPrescription, validateMedicalUpload } from "./prescription";
import { doctorDashboardId } from "../src/care-space-ids";
import { fileKey } from "./storage";
import {
  cleanupAttachments,
  deleteAttachment,
  reportPrefix,
  useDailyAllowance,
  type AttachmentEnv,
} from "./attachments";
import { HttpError } from "./http-error";
import { verifyToken } from "@clerk/backend";
import {
  canRead,
  createState,
  providers,
  type Action,
  indiaSlot,
  overlapMessage,
  slotsOverlap,
  type ClinicState,
  type Role,
} from "../src/clinic";
import { readJoinWindow } from "../src/call-window";
import { cloudTransition } from "../src/cloud-transition";
import { reminderStub, wakeReminders, type ReminderEnv } from "./reminders";
import { verificationRoute, cleanupVerificationEvidence } from "./verification";
import { verificationDay } from "../src/verification-types";
import {
  callRoute,
  closeCall,
  revokeCallSession,
  maintainCalls,
  type CallEnv,
} from "./calls";
import { providerRoute } from "./providers";
import {
  voiceAgentUserRoute,
  voiceAgentWorkerRoute,
  type VoiceAgentDeps,
  type VoiceAgentEnv,
} from "./voice-agent/routes";
import {
  availabilityRoute,
  checkDoctorAvailabilityForSlot,
} from "./availability";
import { workspaceRoute } from "./workspaces";
import { expireConversations } from "../chat/api/conversations";
import { chatUserRoute, chatWorkerRoute } from "../chat/api/routes";
import type { ChatDeps } from "../chat/api/tools";
export { MedicineReminderScheduler } from "./reminders";

type Env = ReminderEnv &
  CallEnv &
  VoiceAgentEnv &
  AttachmentEnv & {
    GEMINI_PRESCRIPTION_API_KEY?: string;
    GOOGLE_CALENDAR_CLIENT_ID?: string;
    GOOGLE_CALENDAR_CLIENT_SECRET?: string;
    GOOGLE_CALENDAR_WEB_REDIRECT?: string;
    CLERK_JWT_KEY: string;
    CLERK_ISSUER: string;
    ALLOWED_ORIGINS: string;
    AUTHORIZED_PARTIES: string;
    PATIENT_VERIFICATION_REQUIRED?: string;
  };
type Member = { role: Role; provider_id: string; records_access: number };
type Row = { state: string; revision: number };

const actions = new Set([
  "profile",
  "book",
  "status",
  "reschedule",
  "requestReschedule",
  "startNow",
  "check",
  "visitNote",
  "consult",
  "medicine",
  "dose",
  "archiveMedicine",
  "record",
  "deleteRecord",
  "read",
  "approve",
  "issue",
  "resolve",
  "sos",
]);
const allowedMime = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const split = (value: string) =>
  value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

/** What the server adds to each snapshot is never saved. */
const storedState = (state: ClinicState) =>
  JSON.stringify({ ...state, session: null, joinWindow: undefined });
function emptyState() {
  const state = createState();
  state.profile = {
    name: "",
    age: "",
    gender: "Prefer not to say",
    contact: "",
    language: "English",
    conditions: "",
    allergies: "",
    medicines: "",
    notes: "",
    consent: false,
    address: "",
  };
  state.visits = [];
  state.medicines = [];
  state.records = [];
  state.activities = [];
  return state;
}
async function userId(request: Request, env: Env) {
  if (!env.CLERK_JWT_KEY || !env.CLERK_ISSUER)
    throw new HttpError(503, "Authentication is not configured on the server.");
  const token = request.headers
    .get("Authorization")
    ?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new HttpError(401, "Sign in to continue.");
  try {
    const claims = await verifyToken(token, {
      jwtKey: env.CLERK_JWT_KEY,
      ...(split(env.AUTHORIZED_PARTIES).length
        ? { authorizedParties: split(env.AUTHORIZED_PARTIES) }
        : {}),
    });
    if (claims.iss !== env.CLERK_ISSUER || !claims.sub || !claims.sid)
      throw new Error("Invalid session");
    return { user: claims.sub, session: claims.sid, signedInMinutesAgo: claims.fva?.[0] ?? -1 };
  } catch {
    throw new HttpError(401, "Session expired. Sign in again.");
  }
}
async function ensureAccount(env: Env, user: string) {
  const space = "personal_" + user;
  const dashboard = doctorDashboardId(user);
  const known = await env.DB.prepare(
    `SELECT
       EXISTS(SELECT 1 FROM memberships WHERE user_id=?1 AND space_id=?2 AND role='Patient') AS personal,
       EXISTS(SELECT 1 FROM verification_applications WHERE user_id=?1 AND kind='Doctor' AND status='Approved' AND valid_until>?4) AS doctor,
       EXISTS(SELECT 1 FROM memberships WHERE user_id=?1 AND space_id=?3) AS dashboard`,
  )
    .bind(user, space, dashboard, verificationDay())
    .first<{ personal: number; doctor: number; dashboard: number }>();
  const doctorApp = !!known?.doctor;
  if (known?.personal && (!doctorApp || known.dashboard)) return space;
  const state = JSON.stringify(emptyState());
  const kept = "WHERE NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id=?)";
  const statements = [
    env.DB.prepare(
      `INSERT OR IGNORE INTO care_spaces (id,state) SELECT ?,? ${kept}`,
    ).bind(space, state, user),
    env.DB.prepare(
      `INSERT OR IGNORE INTO memberships (user_id,space_id,role) SELECT ?,?,'Patient' ${kept}`,
    ).bind(user, space, user),
    env.DB.prepare(
      "UPDATE memberships SET role='Patient', provider_id='' WHERE user_id=? AND space_id=? AND role='Doctor' AND provider_id=?",
    ).bind(user, space, user),
  ];
  if (doctorApp) {
    statements.push(
      env.DB.prepare(
        "INSERT OR IGNORE INTO care_spaces (id,state) VALUES (?,?)",
      ).bind(dashboard, state),
      env.DB.prepare(
        "INSERT OR IGNORE INTO memberships (user_id,space_id,role,provider_id) VALUES (?,?,'Doctor',?)",
      ).bind(user, dashboard, user),
    );
  }
  await env.DB.batch(statements);
  return space;
}
type ProfessionalKind = "Doctor" | "Nurse";
type ProfessionalVerification = {
  status: string | null;
  valid_until: string | null;
};
const isProfessional = (role: Role): role is ProfessionalKind =>
  role === "Doctor" || role === "Nurse";
const professionalAllowed = (
  user: string,
  member: Pick<Member, "provider_id"> & ProfessionalVerification,
) =>
  member.status === null
    ? member.provider_id !== user
    : member.status === "Approved" &&
      (member.valid_until ?? "") > verificationDay();
const hasAssignedVisit = (state: ClinicState, providerId: string) =>
  state.visits.some(
    (v) => v.providerId === providerId && v.status !== "Cancelled",
  );

async function access(env: Env, user: string, space: string) {
  const member = await env.DB.prepare(
    `SELECT m.role,m.provider_id,m.records_access,v.status,v.valid_until
     FROM memberships m LEFT JOIN verification_applications v
       ON v.user_id=m.user_id AND v.kind=m.role
     WHERE m.user_id=? AND m.space_id=?`,
  )
    .bind(user, space)
    .first<Member & ProfessionalVerification>();
  if (!member)
    throw new HttpError(403, "You do not have access to this care space.");
  if (isProfessional(member.role) && !professionalAllowed(user, member))
    throw new HttpError(
      403,
      "Professional verification is pending, suspended or expired. Open your personal care space to review your application.",
    );
  if (member.role === "Admin")
    throw new HttpError(
      403,
      "Operations access does not include clinical care spaces.",
    );
  const row = await env.DB.prepare(
    "SELECT state,revision FROM care_spaces WHERE id=?",
  )
    .bind(space)
    .first<Row>();
  if (!row) throw new HttpError(404, "Care space not found.");
  const state: ClinicState = JSON.parse(row.state);
  state.session = {
    role: member.role,
    providerId: member.provider_id,
    identifier: user,
  };
  state.joinWindow = readJoinWindow(env);
  if (!canRead(state))
    throw new HttpError(
      403,
      "Family consent is not enabled for this care space.",
    );
  if (
    isProfessional(member.role) &&
    !(member.role === "Doctor" && space === doctorDashboardId(user)) &&
    !hasAssignedVisit(state, member.provider_id)
  )
    throw new HttpError(403, "An active assigned visit is required.");
  return {
    state,
    revision: row.revision,
    spaceId: space,
    recordsAccess: member.role === "Patient" || !!member.records_access,
  };
}
function visibleSnapshot(snapshot: Awaited<ReturnType<typeof access>>) {
  const { recordsAccess, ...result } = snapshot;
  const session = result.state.session;
  if (session && isProfessional(session.role)) {
    result.state = {
      ...result.state,
      visits: result.state.visits.filter(
        (v) => v.providerId === session.providerId,
      ),
    };
  }
  if (session?.role !== "Patient") {
    result.state = {
      ...result.state,
      profile: { ...result.state.profile, dateOfBirth: undefined },
    };
  }
  if (recordsAccess) return { ...result, recordsAccess: true };
  const assignedVisitIds = new Set(result.state.visits.map((v) => v.id));
  return {
    ...result,
    recordsAccess: false,
    state: {
      ...result.state,
      records: [],
      consultations: [],
      ...(session?.role === "Doctor"
        ? {
            savedConsultationVisitIds: result.state.consultations
              .filter((note) => assignedVisitIds.has(note.visitId))
              .map((note) => note.visitId),
          }
        : {}),
      medicines: [],
      activities: [],
      // A nurse's visits are already limited to their own above, and they write these notes.
      visits: result.state.visits.map((v) => ({ ...v, notes: session?.role === "Nurse" ? v.notes : "", reason: "" })),
      profile: {
        ...result.state.profile,
        conditions: "",
        allergies: "",
        medicines: "",
        notes: "",
      },
    },
  };
}
async function audit(
  env: Env,
  actor: string,
  space: string,
  action: string,
  target = "",
) {
  await env.DB.prepare(
    "INSERT INTO security_audit(actor_id,space_id,action,target_id) VALUES (?,?,?,?)",
  )
    .bind(actor, space, action, target)
    .run();
}
function recordAuthor(record: ClinicState["records"][number]) {
  const author = record.provenance?.authorId;
  return author === "unknown" ? undefined : author;
}

function reportKey(env: Env, space: string, user: string, fileId: string) {
  return reportPrefix(env, space, fileId) + encodeURIComponent(user);
}

async function saveReport(env: Env, attachmentKey: string, etag: string, summaryKey: string, bytes: ArrayBuffer, mime: string, key: string) {
  const report = await scanDoctorMatch(bytes, mime, key);
  await env.FILES.put(summaryKey, JSON.stringify(report));
  if ((await env.FILES.head(attachmentKey))?.etag !== etag) {
    await env.FILES.delete(summaryKey);
    throw new HttpError(404, "Report attachment not found.");
  }
  return report;
}

async function boundedJson(request: Request) {
  const text = await request.text();
  if (text.length > 128000) throw new HttpError(413, "Request is too large.");
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Object required");
    return value;
  } catch {
    throw new HttpError(400, "Invalid JSON.");
  }
}
async function route(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health" && request.method === "GET")
    return Response.json({ ok: true });
  if (
    url.pathname === "/branding/bloom-logo-v2.png" &&
    request.method === "GET"
  ) {
    const logo = await env.FILES.get("branding/bloom-logo-v2.png");
    if (!logo) return new Response("Not found", { status: 404 });
    return new Response(logo.body, {
      headers: { "Content-Type": "image/png" },
    });
  }
  if (url.pathname.startsWith("/v1/voice/") && request.headers.has("X-Voice-Worker"))
    return voiceAgentWorkerRoute(request, env, voiceDeps(env, ctx));
  if (url.pathname.startsWith("/v1/chat/worker/"))
    return chatWorkerRoute(request, env, chatDeps(env, ctx));
  if (url.pathname === "/v1/calendar/callback" && request.method === "GET" && env.GOOGLE_CALENDAR_CLIENT_ID) {
    const target = new URL("bloommed://calendar-callback");
    for (const key of ["code", "state", "error"]) {
      const value = url.searchParams.get(key);
      if (value) target.searchParams.set(key, value);
    }
    return Response.redirect(target.href, 302);
  }
  const { user, session, signedInMinutesAgo } = await userId(request, env);
  if (url.pathname === "/v1/account/delete")
    return accountRoute(request, env, ctx, user, signedInMinutesAgo);
  if (url.pathname === "/v1/calendar/exchange" && request.method === "POST") {
    const client_id = env.GOOGLE_CALENDAR_CLIENT_ID;
    const client_secret = env.GOOGLE_CALENDAR_CLIENT_SECRET;
    if (!client_id || !client_secret) throw new HttpError(503, "Calendar is not configured.");
    const { code, code_verifier, redirect_uri } = await boundedJson(request);
    if (typeof code !== "string" || !code || code.length > 4096 ||
        typeof code_verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(code_verifier) ||
        typeof redirect_uri !== "string" || !redirect_uri ||
        (redirect_uri !== url.origin + "/v1/calendar/callback" && redirect_uri !== env.GOOGLE_CALENDAR_WEB_REDIRECT))
      throw new HttpError(400, "Invalid calendar authorization.");
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ client_id, client_secret, code, code_verifier, redirect_uri, grant_type: "authorization_code" }),
    });
    if (!response.ok) throw new HttpError(400, "Please reconnect Google Calendar.");
    const result = await response.json<{ access_token: string; expires_in: number; scope: string }>();
    if (!result.access_token || !(result.expires_in > 0) ||
        !result.scope?.split(" ").includes("https://www.googleapis.com/auth/calendar.events.owned"))
      throw new HttpError(403, "Calendar permission was not granted.");
    return Response.json({ token: result.access_token, expiresIn: result.expires_in });
  }
  return routeAs(request, env, ctx, user, session);
}

function voiceDeps(env: Env, ctx: ExecutionContext): VoiceAgentDeps {
  return {
    access: (user, space) => access(env, user, space),
    audit: (actor, space, action, target) => audit(env, actor, space, action, target),
    async runAction(user, authSession, space, body) {
      const request = new Request(
        `https://voice.internal/v1/actions?space=${encodeURIComponent(space)}`,
        { method: "POST", body: JSON.stringify(body) },
      );
      try {
        return await routeAs(request, env, ctx, user, authSession);
      } catch (e) {
        if (e instanceof HttpError)
          return Response.json({ error: e.message }, { status: e.status });
        throw e;
      }
    },
  };
}

function chatDeps(env: Env, ctx: ExecutionContext): ChatDeps {
  return {
    ...voiceDeps(env, ctx),
    snapshot: async (user, space) => visibleSnapshot(await access(env, user, space)),
  };
}

async function routeAs(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  user: string,
  session: string,
): Promise<Response> {
  const url = new URL(request.url);
  await refuseDeletedAccount(env.DB, user);
  if (url.pathname.startsWith("/v1/voice/"))
    return (
      (await voiceAgentUserRoute(request, env, voiceDeps(env, ctx), user, session)) ??
      Response.json({ error: "Voice endpoint not found." }, { status: 404 })
    );
  if (url.pathname.startsWith("/v1/chat/"))
    return chatUserRoute(request, env, chatDeps(env, ctx), user, session);
  if (url.pathname.startsWith("/v1/calls/"))
    return callRoute(request, env, user, session);
  if (url.pathname.startsWith("/v1/verification")) {
    const response = await verificationRoute(request, env, user);
    if (
      url.pathname === "/v1/verification/review" &&
      request.method === "POST" &&
      response.ok
    ) {
      ctx.waitUntil(maintainCalls(env));
    }
    return response;
  }
  if (
    url.pathname === "/v1/providers" ||
    url.pathname.startsWith("/v1/providers/")
  )
    return providerRoute(request, env, user);
  if (url.pathname === "/v1/availability")
    return availabilityRoute(request, env, user);
  if (url.pathname === "/v1/organizations" && request.method === "GET") {
    const search = url.searchParams.get("search")?.trim().toLowerCase() || "";
    let query = "SELECT id, name, code FROM organizations";
    const bindings: unknown[] = [];
    if (search) {
      query += " WHERE LOWER(name) LIKE ? OR LOWER(code) LIKE ?";
      bindings.push("%" + search + "%", "%" + search + "%");
    }
    query += " ORDER BY name ASC LIMIT 50";
    const rows = await env.DB.prepare(query)
      .bind(...bindings)
      .all();
    return Response.json({ organizations: rows.results });
  }
  if (
    url.pathname === "/v1/workspaces" ||
    url.pathname.startsWith("/v1/workspaces/")
  )
    return workspaceRoute(request, env, user);
  if (
    url.pathname === "/v1/reminders/revoke-session" &&
    request.method === "POST"
  ) {
    const spaces = await env.DB.prepare(
      "SELECT DISTINCT space_id FROM reminder_devices WHERE user_id=? AND session_id=?",
    )
      .bind(user, session)
      .all<{ space_id: string }>();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO reminder_revoked_sessions(user_id,session_id) VALUES (?,?)",
      ).bind(user, session),
      env.DB.prepare(
        "DELETE FROM reminder_devices WHERE user_id=? AND session_id=?",
      ).bind(user, session),
      env.DB.prepare(
        "UPDATE consultation_calls SET state='closing' WHERE room_id IN (SELECT room_id FROM consultation_call_participants WHERE user_id=? AND session_id=?) AND state<>'closed'",
      ).bind(user, session),
      env.DB.prepare(
        "UPDATE voice_sessions SET state='revoked', grant_hash=NULL, lease_expires_ms=CAST(unixepoch('subsec')*1000 AS INTEGER), end_reason='signed_out' WHERE user_id=? AND auth_session_id=? AND state NOT IN ('ended','revoked')",
      ).bind(user, session),
    ]);
    ctx.waitUntil(
      revokeCallSession(env, user, session).catch(() => {
        console.error("Call sign-out cleanup will retry");
      }),
    );
    ctx.waitUntil(
      Promise.all(
        spaces.results.map((row) => wakeReminders(env, user, row.space_id)),
      ),
    );
    return Response.json({ ok: true });
  }
  const personal = await ensureAccount(env, user);
  if (url.pathname === "/v1/spaces" && request.method === "GET") {
    const dashboard = doctorDashboardId(user);
    const rows = await env.DB.prepare(
      `SELECT c.id,m.role,m.provider_id,v.status,v.valid_until,
         json_extract(c.state,'$.profile.name') AS name,
         json_extract(c.state,'$.profile.consent') AS consent,
         CASE WHEN m.role IN ('Doctor','Nurse') THEN EXISTS(
           SELECT 1 FROM json_each(c.state,'$.visits') j
           WHERE json_extract(j.value,'$.providerId')=m.provider_id
             AND json_extract(j.value,'$.status')<>'Cancelled') ELSE 0 END AS has_visit,
         m.role='Doctor' AND EXISTS(
           SELECT 1 FROM json_each(c.state,'$.visits') j
           WHERE json_extract(j.value,'$.providerId')=m.provider_id
             AND json_extract(j.value,'$.status')='Confirmed'
             AND json_extract(j.value,'$.rescheduleRequested')) AS new_time_requested
       FROM memberships m JOIN care_spaces c ON c.id=m.space_id
       LEFT JOIN verification_applications v ON v.user_id=m.user_id AND v.kind=m.role
       WHERE m.user_id=?
       ORDER BY (c.id=?) DESC`,
    )
      .bind(user, dashboard)
      .all<
        {
          id: string;
          role: Role;
          provider_id: string;
          name: string | null;
          consent: number | null;
          has_visit: number;
          new_time_requested: number;
        } & ProfessionalVerification
      >();
    return Response.json(
      rows.results.flatMap((r) => {
        const isDashboard = r.role === "Doctor" && r.id === dashboard;
        if (
          isProfessional(r.role) &&
          (!professionalAllowed(user, r) || (!isDashboard && !r.has_visit))
        )
          return [];
        return [
          {
            id: r.id,
            name: isDashboard
              ? "Doctor Dashboard"
              : r.role === "Family" && !r.consent
                ? "Consent required"
                : r.name || "My care space",
            role: r.role,
            providerId: r.provider_id,
            newTimeRequested: !!r.new_time_requested,
          },
        ];
      }),
    );
  }
  const space = url.searchParams.get("space") || personal;
  const snapshot = await access(env, user, space);
  if (url.pathname.startsWith("/v1/reminders")) {
    if (snapshot.state.session?.role !== "Patient")
      throw new HttpError(403, "Only patients can manage medicine reminders.");
    const operation =
      url.pathname === "/v1/reminders" && request.method === "GET"
        ? "read"
        : request.method === "POST"
          ? (
              {
                "/v1/reminders": "save",
                "/v1/reminders/device": "device",
                "/v1/reminders/test": "test",
              } as Record<string, string>
            )[url.pathname]
          : undefined;
    if (!operation) throw new HttpError(404, "Reminder endpoint not found.");
    const data = request.method === "POST" ? await boundedJson(request) : {};
    return reminderStub(env, user, space).fetch("https://reminders/internal", {
      method: "POST",
      body: JSON.stringify({ user, session, space, operation, data }),
    });
  }
  if (url.pathname === "/v1/state" && request.method === "GET") {
    await audit(env, user, space, "care_space.read");
    return Response.json(visibleSnapshot(snapshot));
  }
  if (url.pathname === "/v1/records/access" && request.method === "GET") {
    if (snapshot.state.session?.role !== "Patient")
      throw new HttpError(403, "Only the patient manages record sharing.");
    const rows = await env.DB.prepare(
      "SELECT user_id AS userId,role,records_access AS granted FROM memberships WHERE space_id=? AND user_id<>? AND role<>'Admin'",
    )
      .bind(space, user)
      .all();
    return Response.json(rows.results);
  }
  if (url.pathname === "/v1/records/access" && request.method === "POST") {
    if (snapshot.state.session?.role !== "Patient")
      throw new HttpError(403, "Only the patient manages record sharing.");
    const input = await boundedJson(request);
    if (
      typeof input.userId !== "string" ||
      typeof input.granted !== "boolean" ||
      input.userId === user
    )
      throw new HttpError(400, "Select an existing care team member.");
    const member = await env.DB.prepare(
      "SELECT role FROM memberships WHERE space_id=? AND user_id=?",
    )
      .bind(space, input.userId)
      .first<{ role: string }>();
    if (!member || member.role === "Admin" || member.role === "Patient")
      throw new HttpError(
        403,
        "Record sharing is unavailable for this member.",
      );
    if (
      member.role === "Family" &&
      input.granted &&
      !snapshot.state.profile.consent
    )
      throw new HttpError(
        400,
        "Enable family consent in your profile before sharing documents.",
      );
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE memberships SET records_access=? WHERE space_id=? AND user_id=?",
      ).bind(input.granted ? 1 : 0, space, input.userId),
      env.DB.prepare(
        "INSERT INTO security_audit(actor_id,space_id,action,target_id) VALUES (?,?,?,?)",
      ).bind(
        user,
        space,
        input.granted ? "record.access.grant" : "record.access.revoke",
        input.userId,
      ),
    ]);
    return Response.json({ ok: true });
  }
  const historyMatch = url.pathname.match(/^\/v1\/records\/([^/]+)\/history$/);
  if (historyMatch && request.method === "GET") {
    if (!snapshot.recordsAccess)
      throw new HttpError(403, "Record access is not granted.");
    const recordId = decodeURIComponent(historyMatch[1]);
    if (!snapshot.state.records.some((r) => r.id === recordId))
      throw new HttpError(404, "Record not found.");
    const history = await env.DB.prepare(
      "SELECT version,metadata,actor_id AS actorId,reason,created_at AS createdAt FROM record_versions WHERE space_id=? AND record_id=? ORDER BY version DESC",
    )
      .bind(space, recordId)
      .all();
    await audit(env, user, space, "record.history.read", recordId);
    return Response.json(history.results);
  }
  const amendMatch = url.pathname.match(/^\/v1\/records\/([^/]+)\/amend$/);
  if (amendMatch && request.method === "POST") {
    if (snapshot.state.session?.role !== "Patient")
      throw new HttpError(
        403,
        "Only the patient can amend their uploaded records.",
      );
    const recordId = decodeURIComponent(amendMatch[1]);
    const record = snapshot.state.records.find((r) => r.id === recordId);
    if (!record) throw new HttpError(404, "Record not found.");
    const author = recordAuthor(record);
    if (author && author !== user)
      throw new HttpError(
        403,
        "This record must be corrected by its original author.",
      );
    const input = await boundedJson(request);
    if (input.revision !== snapshot.revision)
      throw new HttpError(409, "Care data changed. Refresh and retry.");
    if (
      typeof input.reason !== "string" ||
      !input.reason.trim() ||
      input.reason.length > 500 ||
      typeof input.detail !== "string" ||
      input.detail.length > 4000
    )
      throw new HttpError(
        400,
        "Enter a correction and a reason (up to 500 characters).",
      );
    const previousVersion = record.provenance?.version || 1;
    const now = new Date().toISOString();
    const amendmentId = crypto.randomUUID();
    const revised = {
      ...record,
      detail: input.detail.trim(),
      provenance: {
        source:
          record.provenance?.source ||
          "Legacy upload - original source unverified",
        authorId: record.provenance?.authorId || "unknown",
        createdAt: record.provenance?.createdAt || "unknown",
        version: previousVersion + 1,
        updatedAt: now,
        amendmentId,
      },
    };
    const next = {
      ...snapshot.state,
      records: snapshot.state.records.map((r) =>
        r.id === recordId ? revised : r,
      ),
    };
    const result = await env.DB.batch([
      env.DB.prepare(
        "UPDATE care_spaces SET state=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND revision=?",
      ).bind(storedState(next), space, input.revision),
      env.DB.prepare(
        "INSERT OR IGNORE INTO record_versions(space_id,record_id,version,metadata,actor_id,reason) SELECT ?,?,?,?,?,? WHERE changes()>0",
      ).bind(
        space,
        recordId,
        previousVersion,
        JSON.stringify(record),
        user,
        "Before amendment",
      ),
      env.DB.prepare(
        "INSERT INTO record_versions(space_id,record_id,version,metadata,actor_id,reason) SELECT ?,?,?,?,?,? WHERE json_extract((SELECT state FROM care_spaces WHERE id=?),?)=? AND NOT EXISTS(SELECT 1 FROM record_versions WHERE space_id=? AND record_id=? AND version=?)",
      ).bind(
        space,
        recordId,
        previousVersion + 1,
        JSON.stringify(revised),
        user,
        input.reason.trim(),
        space,
        "$.records[" +
          snapshot.state.records.findIndex((r) => r.id === recordId) +
          "].provenance.amendmentId",
        amendmentId,
        space,
        recordId,
        previousVersion + 1,
      ),
      env.DB.prepare(
        "INSERT INTO security_audit(actor_id,space_id,action,target_id) SELECT ?,?,?,? WHERE json_extract((SELECT state FROM care_spaces WHERE id=?),?)=?",
      ).bind(
        user,
        space,
        "record.amend",
        recordId,
        space,
        "$.records[" +
          snapshot.state.records.findIndex((r) => r.id === recordId) +
          "].provenance.amendmentId",
        amendmentId,
      ),
    ]);
    if (!result[0].meta.changes)
      throw new HttpError(409, "Care data changed. Refresh and retry.");
    return Response.json({ ok: true });
  }
  if (url.pathname === "/v1/actions" && request.method === "POST") {
    const { revision, action, operationId } = (await boundedJson(request)) as {
      revision: number;
      action: Action;
      operationId: string;
    };
    if (!/^[a-f0-9-]{36}$/.test(operationId || ""))
      throw new HttpError(400, "Invalid operation ID.");
    if (!action || !actions.has(action.type))
      throw new HttpError(
        400,
        "Unsupported action. Roles are assigned by the server.",
      );
    if (
      action.type === "book" &&
      env.PATIENT_VERIFICATION_REQUIRED === "true"
    ) {
      const patient = await env.DB.prepare(
        "SELECT v.id FROM verification_applications v JOIN memberships m ON m.user_id=v.user_id WHERE m.space_id=? AND m.role='Patient' AND v.kind='Patient' AND v.status='Approved' AND v.valid_until>?",
      )
        .bind(space, verificationDay())
        .first();
      if (!patient)
        throw new HttpError(
          403,
          "The patient needs an active manual identity review before booking.",
        );
    }
    const recordedOp = await env.DB.prepare(
      "SELECT 1 FROM completed_operations WHERE space_id=? AND operation_id=?",
    )
      .bind(space, operationId)
      .first();
    if (recordedOp) {
      return Response.json(visibleSnapshot(snapshot), {
        headers: { "X-Idempotent-Replay": "true" },
      });
    }
    if (revision !== snapshot.revision)
      throw new HttpError(
        409,
        "Care data changed on another device. Refresh and try again.",
      );
    let verifiedProvider:
      { user_id: string; kind: ProfessionalKind } | undefined;
    if (action.type === "book") {
      if (
        !action.visit ||
        typeof action.visit !== "object" ||
        typeof action.visit.providerId !== "string" ||
        typeof action.visit.date !== "string" ||
        typeof action.visit.time !== "string"
      ) {
        throw new HttpError(400, "Invalid booking request.");
      }
      const provider = await env.DB.prepare(
        `SELECT v.user_id,v.kind,m.role AS member_role,m.provider_id AS member_provider_id
         FROM verification_applications v
         LEFT JOIN memberships m ON m.user_id=v.user_id AND m.space_id=?
         WHERE v.user_id=? AND v.kind IN ('Doctor','Nurse')
           AND v.status='Approved' AND v.valid_until>?
         ORDER BY COALESCE(m.role=v.kind,0) DESC,v.kind LIMIT 1`,
      )
        .bind(space, action.visit.providerId, verificationDay())
        .first<{
          user_id: string;
          kind: ProfessionalKind;
          member_role: Role | null;
          member_provider_id: string | null;
        }>();
      if (!provider)
        throw new HttpError(
          400,
          "This professional is not accepting new bookings.",
        );
      if (
        provider.member_role !== null &&
        (provider.member_role !== provider.kind ||
          provider.member_provider_id !== provider.user_id)
      )
        throw new HttpError(
          409,
          "This professional has a different role in this care space.",
        );
      verifiedProvider = provider;
      action.visit = { ...action.visit, providerKind: verifiedProvider.kind };
      const existingSlot = await env.DB.prepare(
        "SELECT 1 FROM appointment_slots WHERE provider_id=? AND date=? AND time=? AND status IN ('Requested', 'Confirmed', 'In Progress') LIMIT 1",
      )
        .bind(action.visit.providerId, action.visit.date, action.visit.time)
        .first();
      if (existingSlot) {
        throw new HttpError(
          409,
          "This slot is already booked for this care professional.",
        );
      }
    }
    if (action.type === "reschedule") {
      if (
        typeof action.visitId !== "string" ||
        typeof action.date !== "string" ||
        typeof action.time !== "string"
      ) {
        throw new HttpError(400, "Invalid reschedule request.");
      }
      const currentVisit = snapshot.state.visits.find(
        (v) => v.id === action.visitId,
      );
      if (currentVisit) {
        const targetSlot = await env.DB.prepare(
          "SELECT 1 FROM appointment_slots WHERE provider_id=? AND date=? AND time=? AND visit_id!=? AND status IN ('Requested', 'Confirmed', 'In Progress') LIMIT 1",
        )
          .bind(
            currentVisit.providerId,
            action.date,
            action.time,
            action.visitId,
          )
          .first();
        if (targetSlot) {
          throw new HttpError(409, "That slot is already booked.");
        }
      }
    }
    if (action.type === "startNow") {
      const visit = snapshot.state.visits.find((v) => v.id === action.visitId);
      const { date, time } = indiaSlot();
      const others = visit
        ? await env.DB.prepare(
            "SELECT time FROM appointment_slots WHERE provider_id=? AND date=? AND NOT (space_id=? AND visit_id=?) AND status IN ('Requested', 'Confirmed', 'In Progress')",
          )
            .bind(visit.providerId, date, space, visit.id)
            .all<{ time: string }>()
        : null;
      const busy =
        snapshot.state.session?.role === "Doctor" &&
        visit?.providerId === snapshot.state.session.providerId &&
        others?.results.find((slot) => slotsOverlap(slot.time, time));
      if (busy) throw new HttpError(409, overlapMessage(busy.time));
    }
    if (
      ["record", "deleteRecord"].includes(action.type) &&
      snapshot.state.session?.role !== "Patient"
    )
      throw new HttpError(403, "Only the patient manages uploaded documents.");
    if (action.type === "record") {
      if ("reportSummary" in action.record)
        throw new HttpError(400, "Report summaries are generated by the server.");
      if (action.record.uri)
        throw new HttpError(
          400,
          "Device file paths cannot be saved to cloud records.",
        );
      if (!action.record.fileId)
        throw new HttpError(400, "Upload the attachment first.");
      const attachment = await env.DB.prepare(
        "SELECT id,name,mime FROM attachments WHERE id=? AND space_id=? AND deleting=0",
      )
        .bind(action.record.fileId, space)
        .first<{ id: string; name: string; mime: string }>();
      if (!attachment)
        throw new HttpError(
          403,
          "Attachment is not available in this care space.",
        );
      action.record = {
        ...action.record,
        name: attachment.name,
        mime: attachment.mime,
        provenance: {
          source: "Patient upload - not clinically verified",
          authorId: user,
          createdAt: new Date().toISOString(),
          version: 1,
        },
      };
    }
    if (action.type === "book" && verifiedProvider?.kind === "Doctor") {
      await checkDoctorAvailabilityForSlot(
        env,
        action.visit.providerId,
        action.visit.date,
        action.visit.time,
      );
    } else if (action.type === "reschedule") {
      const targetVisit = snapshot.state.visits.find(
        (v) => v.id === action.visitId,
      );
      if (targetVisit && targetVisit.providerKind === "Doctor") {
        await checkDoctorAvailabilityForSlot(
          env,
          targetVisit.providerId,
          action.date,
          action.time,
        );
      }
    }
    const stateForTransition =
      verifiedProvider &&
      !snapshot.state.approved.includes(verifiedProvider.user_id)
        ? {
            ...snapshot.state,
            approved: [...snapshot.state.approved, verifiedProvider.user_id],
          }
        : snapshot.state;
    let next: ClinicState;
    try {
      next = cloudTransition(stateForTransition, action, operationId);
    } catch (error) {
      throw new HttpError(
        400,
        error instanceof Error ? error.message : "Invalid care update.",
      );
    }
    const payload = storedState(next);
    if (payload.length > 750000)
      throw new HttpError(413, "Care space storage limit reached.");
    const update =
      "UPDATE care_spaces SET state=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND revision=?";
    const statements = [
      action.type === "record"
        ? env.DB.prepare(
            update + " AND EXISTS (SELECT 1 FROM attachments WHERE id=? AND deleting=0)",
          ).bind(payload, space, revision, action.record.fileId)
        : env.DB.prepare(update).bind(payload, space, revision),
      env.DB.prepare(
        "INSERT INTO security_audit(actor_id,space_id,action,target_id) SELECT ?,?,?,? WHERE changes()>0",
      ).bind(
        user,
        space,
        "care." + action.type,
        action.type === "deleteRecord" ? action.recordId : operationId,
      ),
      env.DB.prepare(
        "INSERT OR IGNORE INTO completed_operations(space_id, operation_id) SELECT ?,? WHERE changes()>0",
      ).bind(space, operationId),
    ];
    if (action.type === "record") {
      const record = next.records[0];
      statements.push(
        env.DB.prepare(
          "INSERT INTO record_versions(space_id,record_id,version,metadata,actor_id,reason) SELECT ?,?,1,?,?,? WHERE EXISTS (SELECT 1 FROM care_spaces,json_each(care_spaces.state,'$.records') WHERE care_spaces.id=? AND json_extract(json_each.value,'$.id')=?)",
        ).bind(
          space,
          record.id,
          JSON.stringify(record),
          user,
          "Original upload",
          space,
          record.id,
        ),
      );
    }
    if (action.type === "book" && verifiedProvider) {
      const newVisit =
        next.visits.find((v) => v.id.includes(operationId)) ||
        next.visits[next.visits.length - 1];
      if (newVisit) {
        statements.push(
          env.DB.prepare(
            "INSERT INTO appointment_slots(id, provider_id, date, time, space_id, visit_id, status) SELECT ?,?,?,?,?,?,? WHERE changes() > 0",
          ).bind(
            `slot_${space}_${newVisit.id}`,
            newVisit.providerId,
            newVisit.date,
            newVisit.time,
            space,
            newVisit.id,
            newVisit.status,
          ),
          env.DB.prepare(
            "INSERT INTO memberships(user_id,space_id,role,provider_id) SELECT ?,?,?,? WHERE changes()>0 ON CONFLICT(user_id,space_id) DO NOTHING",
          ).bind(
            verifiedProvider.user_id,
            space,
            verifiedProvider.kind,
            verifiedProvider.user_id,
          ),
        );
      }
    }
    if (action.type === "reschedule" || action.type === "startNow") {
      const visit = next.visits.find((v) => v.id === action.visitId);
      if (visit) {
        statements.push(
          env.DB.prepare(
            "INSERT INTO appointment_slots(id, provider_id, date, time, space_id, visit_id, status) SELECT ?,?,?,?,?,?,? WHERE changes() > 0 ON CONFLICT(id) DO UPDATE SET date=excluded.date, time=excluded.time, status=excluded.status, updated_at=CURRENT_TIMESTAMP WHERE changes() > 0",
          ).bind(
            `slot_${space}_${action.visitId}`,
            visit.providerId,
            visit.date,
            visit.time,
            space,
            action.visitId,
            visit.status,
          ),
        );
      }
    }
    if (action.type === "status") {
      statements.push(
        env.DB.prepare(
          "UPDATE appointment_slots SET status=?, updated_at=CURRENT_TIMESTAMP WHERE space_id=? AND visit_id=? AND changes() > 0",
        ).bind(action.status, space, action.visitId),
      );
    }
    // Only the file of a deleted record that no remaining record uses.
    const unusedFileId =
      action.type === "deleteRecord"
        ? snapshot.state.records.find(
            (r) =>
              r.id === action.recordId &&
              !next.records.some((other) => other.fileId === r.fileId),
          )?.fileId
        : undefined;
    // Marked in the same save, so the nightly cleanup finishes the job if the attempt below fails.
    if (unusedFileId)
      statements.push(
        env.DB.prepare(
          "UPDATE attachments SET deleting=1 WHERE id=? AND space_id=? AND changes()>0",
        ).bind(unusedFileId, space),
      );
    let saved;
    try {
      saved = await env.DB.batch(statements);
    } catch (dbError: unknown) {
      const msg = dbError instanceof Error ? dbError.message : String(dbError);
      if (
        msg.includes("UNIQUE constraint failed") ||
        msg.includes("constraint failed")
      ) {
        if (action.type === "reschedule" || action.type === "startNow") {
          throw new HttpError(409, "That slot is already booked.");
        }
        throw new HttpError(
          409,
          "This slot is already booked for this care professional.",
        );
      }
      throw dbError;
    }
    if (!saved[0].meta.changes)
      throw new HttpError(409, "Care data changed. Refresh and try again.");
    if (action.type === "reschedule" || action.type === "startNow")
      ctx.waitUntil(
        closeCall(env, space, action.visitId, next.visits.find((v) => v.id === action.visitId)),
      );
    else if (
      action.type === "status" &&
      ["Cancelled", "Completed"].includes(action.status)
    )
      ctx.waitUntil(closeCall(env, space, action.visitId));
    ctx.waitUntil(
      (async () => {
        const patients = await env.DB.prepare(
          "SELECT user_id FROM memberships WHERE space_id=? AND role='Patient'",
        )
          .bind(space)
          .all<{ user_id: string }>();
        for (const patient of patients.results) {
          const response = await wakeReminders(env, patient.user_id, space);
          if (!response.ok)
            throw new Error("Could not refresh reminder scheduler");
        }
      })(),
    );
    if (unusedFileId)
      ctx.waitUntil(deleteAttachment(env, space, unusedFileId));
    return Response.json(
      visibleSnapshot({ ...snapshot, state: next, revision: revision + 1 }),
    );
  }
  if (url.pathname === "/v1/files" && request.method === "POST") {
    if (snapshot.state.session!.role !== "Patient")
      throw new HttpError(403, "Only the patient can upload records.");
    const mime = request.headers.get("Content-Type")?.split(";")[0] || "";
    if (!allowedMime.has(mime))
      throw new HttpError(415, "Choose a PDF, JPEG, PNG or WebP file.");
    const advertisedSize = Number(request.headers.get("Content-Length"));
    if (advertisedSize > 15 * 1024 * 1024)
      throw new HttpError(413, "File exceeds 15 MB.");
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > 15 * 1024 * 1024)
      throw new HttpError(413, "Choose a file between 1 byte and 15 MB.");
    if (url.searchParams.get("validateMedical") !== "1")
      throw new HttpError(400, "Consent is required to validate this medical record.");
    const validationKey = env.GEMINI_PRESCRIPTION_API_KEY;
    if (!validationKey) throw new HttpError(503, "Medical record validation is not configured.");
    await useDailyAllowance(env, user, "upload");
    await validateMedicalUpload(bytes, mime, validationKey);
    const fileId = crypto.randomUUID();
    const name = (url.searchParams.get("name") || "attachment")
      .replace(/[\r\n]/g, "")
      .slice(0, 200);
    const attachmentKey = fileKey(env, space + "/" + fileId);
    let etag: string;
    try {
      ({ etag } = await env.FILES.put(attachmentKey, bytes, {
        httpMetadata: { contentType: mime },
        customMetadata: { reportOwner: user },
      }));
      await env.DB.prepare(
        "INSERT INTO attachments (id,space_id,name,mime,size) VALUES (?,?,?,?,?)",
      )
        .bind(fileId, space, name, mime, bytes.byteLength)
        .run();
    } catch (e) {
      await env.FILES.delete(attachmentKey);
      throw e;
    }
    if (url.searchParams.get("summarize") === "1")
      ctx.waitUntil(
        saveReport(env, attachmentKey, etag, reportKey(env, space, user, fileId), bytes, mime, validationKey).catch(() => {
          console.error("Background record summary failed");
        }),
      );
    return Response.json({ fileId, name, mime });
  }
  const scanMatch = /^\/v1\/records\/([a-zA-Z0-9_-]+)\/scan-prescription$/.exec(url.pathname);
  if (scanMatch && request.method === "POST") {
    if (!snapshot.recordsAccess || snapshot.state.session?.role !== "Patient")
      throw new HttpError(403, "Only patients can scan their prescriptions.");
    const input = await boundedJson(request);
    if (input.consent !== true) throw new HttpError(400, "Scan consent is required.");
    const record = snapshot.state.records.find((item) => item.id === scanMatch[1]);
    if (!record?.fileId || record.category !== "Prescription")
      throw new HttpError(404, "Prescription image not found.");
    const key = env.GEMINI_PRESCRIPTION_API_KEY;
    if (!key) throw new HttpError(503, "Prescription scanning is not configured.");
    const object = await env.FILES.get(fileKey(env, space + "/" + record.fileId));
    if (!object) throw new HttpError(404, "Prescription image not found.");
    const mime = object.httpMetadata?.contentType || "";
    if (!["image/jpeg", "image/png", "image/webp"].includes(mime))
      throw new HttpError(415, "Use a JPEG, PNG, or WebP prescription image.");
    if (object.size > 8 * 1024 * 1024)
      throw new HttpError(413, "Use a prescription image smaller than 8 MB.");
    await useDailyAllowance(env, user, "scan");
    await audit(env, user, space, "record.prescription.scan", record.id);
    const medicines = await scanPrescription(await object.arrayBuffer(), mime, key);
    return Response.json({ medicines }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const doctorMatch = /^\/v1\/records\/([a-zA-Z0-9_-]+)\/doctor-match$/.exec(url.pathname);
  if (doctorMatch && (request.method === "GET" || request.method === "POST")) {
    if (!snapshot.recordsAccess || snapshot.state.session?.role !== "Patient")
      throw new HttpError(403, "Only patients can request doctor matches.");
    if (request.method === "POST") {
      const input = await boundedJson(request);
      if (input.consent !== true) throw new HttpError(400, "Scan consent is required.");
    }
    const record = snapshot.state.records.find((item) => item.id === doctorMatch[1]);
    if (!record?.fileId) throw new HttpError(404, "Report attachment not found.");
    const attachmentKey = fileKey(env, space + "/" + record.fileId);
    const attachment = await env.FILES.head(attachmentKey);
    const owner = attachment?.customMetadata?.reportOwner || recordAuthor(record);
    if (!attachment || (owner && owner !== user))
      throw new HttpError(404, "Report attachment not found.");

    const summaryKey = reportKey(env, space, user, record.fileId);
    const saved = await env.FILES.get(summaryKey);
    let report: { summary: string; specialty: string | null };
    if (saved) {
      report = await saved.json<typeof report>();
    } else {
      if (request.method === "GET") throw new HttpError(404, "Saved report summary not found.");
      if (!owner && space !== personal) {
        const patients = await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM memberships WHERE space_id=? AND role='Patient'",
        ).bind(space).first<{ count: number }>();
        if (patients?.count !== 1) throw new HttpError(404, "Report attachment not found.");
      }
      const key = env.GEMINI_PRESCRIPTION_API_KEY;
      if (!key) throw new HttpError(503, "Medical report scanning is not configured.");
      const mime = attachment.httpMetadata?.contentType || "";
      if (!allowedMime.has(mime)) throw new HttpError(415, "Use a PDF, JPEG, PNG, or WebP report.");
      if (attachment.size > 15 * 1024 * 1024)
        throw new HttpError(413, "Use a report no larger than 15 MB.");
      const object = await env.FILES.get(attachmentKey, { onlyIf: { etagMatches: attachment.etag } });
      if (!object || !("body" in object)) throw new HttpError(404, "Report attachment not found.");
      await useDailyAllowance(env, user, "scan");
      const scan = saveReport(env, attachmentKey, attachment.etag, summaryKey, await object.arrayBuffer(), mime, key);
      ctx.waitUntil(scan.catch(() => {}));
      report = await scan;
    }
    const doctors = new Map<string, { id: string; name: string; specialty: string }>();
    if (report.specialty) {
      const repo = new D1VoiceRepository(new D1Adapter(env.DB));
      const specialty = report.specialty.toLowerCase();
      for (const row of await repo.bookableProviders(verificationDay(), undefined, specialty)) {
        if (doctors.has(row.user_id) || !row.schedule) continue;
        try {
          const details = JSON.parse(row.details);
          if (typeof details.fullName !== "string" || !details.fullName.trim() ||
              typeof details.specialty !== "string" || details.specialty.trim().toLowerCase() !== specialty ||
              !validateSchedule(JSON.parse(row.schedule)).some((day) => day.enabled)) continue;
          doctors.set(row.user_id, { id: row.user_id, name: details.fullName.trim(), specialty: details.specialty.trim() });
        } catch {
          continue;
        }
        if (doctors.size === 3) break;
      }
    }
    return Response.json({ ...report, doctors: [...doctors.values()] }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const fileMatch = url.pathname.match(/^\/v1\/files\/([a-f0-9-]{36})$/);
  if (fileMatch && request.method === "GET") {
    if (!snapshot.recordsAccess)
      throw new HttpError(403, "Record access is not granted.");
    const fileId = fileMatch[1];
    const attached = snapshot.state.records.some((r) => r.fileId === fileId);
    if (!attached) throw new HttpError(404, "Attachment not found.");
    const object = await env.FILES.get(fileKey(env, space + "/" + fileId));
    if (!object) throw new HttpError(404, "Attachment not found.");
    await audit(env, user, space, "record.file.read", fileId);
    return new Response(object.body, {
      headers: {
        "Content-Type":
          object.httpMetadata?.contentType || "application/octet-stream",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  throw new HttpError(404, "Endpoint not found.");
}
async function pruneOldRows(env: Env) {
  await env.DB.prepare(
    "DELETE FROM security_audit WHERE action IN ('care_space.read','record.history.read','record.file.read','chat.tool.read') AND occurred_at<datetime('now','-180 days')",
  ).run();
}
export default {
  scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(maintainCalls(env));
    if (event.cron === "0 3 * * *") {
      ctx.waitUntil(cleanupVerificationEvidence(env));
      ctx.waitUntil(cleanupAttachments(env));
      ctx.waitUntil(pruneOldRows(env));
      ctx.waitUntil(finishAccountDeletions(env));
      ctx.waitUntil(expireConversations(new D1Adapter(env.DB), Date.now()));
    }
  },
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const origin = request.headers.get("Origin");
    const allowed = split(env.ALLOWED_ORIGINS);
    if (origin && !allowed.includes(origin))
      return Response.json(
        { error: "Origin is not allowed." },
        { status: 403 },
      );
    const headers = new Headers({
      "Cache-Control": "no-store",
      Vary: "Origin",
    });
    if (origin) headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Max-Age", "600");
      return new Response(null, { status: 204, headers });
    }
    let response: Response;
    try {
      response = await route(request, env, ctx);
    } catch (e) {
      if (!(e instanceof HttpError))
        console.error("Unexpected Worker operation failure");
      response = Response.json(
        {
          ...(e instanceof HttpError ? e.extra : undefined),
          error:
            e instanceof HttpError
              ? e.message
              : "Unable to complete the cloud request.",
        },
        { status: e instanceof HttpError ? e.status : 500 },
      );
    }
    const merged = new Headers(response.headers);
    headers.forEach((v, k) => merged.set(k, v));
    return new Response(response.body, {
      status: response.status,
      headers: merged,
    });
  },
};
