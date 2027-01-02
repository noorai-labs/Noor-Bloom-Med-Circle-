import { HttpError } from "../http-error";
import { D1Adapter } from "../db/adapter";
import { createConversation, findConversation, recentTurns, saveVoiceTurns, signedOut, type Turn, type VoiceTurn } from "../../chat/api/conversations";
import { LATE_VOICE_MS, chatSettings } from "../../chat/api/policy";
import { checkDoctorAvailabilityForSlot } from "../availability";
import { nextDays, times, type ClinicState } from "../../src/clinic";
import { verificationDay } from "../../src/verification-types";
import { D1VoiceRepository } from "./d1-repository";
import type { Capacity, VoiceRepository, VoiceSession } from "./repository";
import {
  RATE_STAGES,
  dayKey,
  findVoice,
  primaryProviders,
  priceMicros,
  readLimits,
  validateRouteConfig,
  voiceOptions,
  withVoice,
  type RateStage,
  type RouteConfig,
  type VoiceLimits,
  type VoiceOption,
} from "./policy";
import {
  bookingOperationId,
  randomToken,
  safeEqual,
  sha256Hex,
  signTicket,
  readTicket,
  turnCredentials,
  verifyWorkerSignature,
} from "./security";

export type VoiceAgentEnv = {
  DB: D1Database;
  VOICE_TICKET_PRIVATE_KEY?: string;
  VOICE_WORKER_SECRETS?: string;
  VOICE_PUBLIC_URL?: string;
  TURN_URLS?: string;
  TURN_SHARED_SECRET?: string;
  VOICE_OPERATOR_USER_IDS?: string;
  VOICE_ALLOW_MOCK_PROVIDERS?: string;
};

export type VoiceAgentDeps = {
  access(user: string, space: string): Promise<{ state: ClinicState; revision: number }>;
  runAction(user: string, authSession: string, space: string, body: unknown): Promise<Response>;
  audit(actor: string, space: string, action: string, target?: string): Promise<void>;
};

const MAX_BODY = 64_000;
const MAX_TURN_BODY = 200_000;
const SERVICES = new Set(["Online Consultation", "Home Visit"]);

export const fail = (status: number, message: string, extra?: Record<string, unknown>): never => {
  throw new HttpError(status, message, extra);
};
export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

const capacity = (l: VoiceLimits): Capacity => ({
  sessionCap: l.sessionCap,
  heartbeatStaleMs: l.heartbeatStaleMs,
  providerCaps: l.providerCaps,
});

export async function readJson(request: Request, max = MAX_BODY) {
  const text = await request.text();
  if (text.length > max) fail(413, "Request is too large.");
  try {
    const value = text ? JSON.parse(text) : {};
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return { text, body: value as Record<string, unknown> };
  } catch {
    return fail(400, "Invalid JSON.");
  }
}

export const str = (v: unknown, re: RegExp, name: string) =>
  typeof v === "string" && re.test(v) ? v : fail(400, `Invalid ${name}.`);
export const intIn = (v: unknown, min: number, max: number, name: string) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : fail(400, `Invalid ${name}.`);
const SESSION_ID = /^vs_[A-Za-z0-9_-]{16,64}$/;
export const CONVERSATION_ID = /^cc_[A-Za-z0-9_-]{16,64}$/;
export const SPACE_ID = /^[A-Za-z0-9_:-]{1,120}$/;
export const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ATTEMPT_ID = /^[A-Za-z0-9_:.-]{8,128}$/;

function workerSecrets(env: VoiceAgentEnv): Record<string, string[]> {
  try {
    const parsed = JSON.parse(env.VOICE_WORKER_SECRETS || "{}");
    const out: Record<string, string[]> = {};
    for (const [id, v] of Object.entries(parsed)) {
      const list = (Array.isArray(v) ? v : [v]).filter((s): s is string => typeof s === "string" && s.length >= 32);
      if (/^[a-z0-9-]{1,40}$/.test(id) && list.length) out[id] = list;
    }
    return out;
  } catch {
    return {};
  }
}

async function iceServers(env: VoiceAgentEnv, label: string, limits: VoiceLimits, now: number) {
  const urls = (env.TURN_URLS || "").split(",").map((u) => u.trim()).filter(Boolean);
  if (!urls.length || !env.TURN_SHARED_SECRET) return [];
  const { username, credential } = await turnCredentials(env.TURN_SHARED_SECRET, label, limits.turnTtlSec, now);
  return [{ urls, username, credential }];
}

async function assignment(env: VoiceAgentEnv, repo: VoiceRepository, s: VoiceSession, limits: VoiceLimits) {
  const now = await repo.now();
  const nonce = randomToken(18);
  const expires = await repo.issueTicket(s.id, s.generation, nonce, limits.ticketTtlMs);
  const ticket = await signTicket(
    { aud: "bloom-voice-worker", sid: s.id, gen: s.generation, wid: s.worker_id, uid: s.user_id, space: s.space_id, lang: s.language, nonce, exp: expires },
    env.VOICE_TICKET_PRIVATE_KEY!,
  );
  return json({
    sessionId: s.id,
    generation: s.generation,
    workerId: s.worker_id,
    signalUrl: `${env.VOICE_PUBLIC_URL!.replace(/\/$/, "")}/w/${s.worker_id}/rtc`,
    ticket,
    ticketExpiresAt: expires,
    deadlineAt: s.deadline_ms,
    serverNow: now,
    language: s.language,
    conversationId: s.save_text ? s.conversation_id : null,
    idleTimeoutSeconds: limits.idleTimeoutMs / 1000,
    iceServers: await iceServers(env, s.id, limits, now),
  });
}

function disclosure(config: Awaited<ReturnType<VoiceRepository["activeRoute"]>>) {
  if (!config) return {};
  return Object.fromEntries(
    Object.entries(config.config.routes).map(([lang, r]) => [
      lang,
      { asr: r.asr.filter((e) => e.enabled).map((e) => e.provider), llm: r.llm.filter((e) => e.enabled).map((e) => e.provider), tts: r.tts.filter((e) => e.enabled).map((e) => e.provider) },
    ]),
  );
}

function voiceChoices(config: RouteConfig | undefined) {
  return Object.fromEntries(
    Object.keys(config?.routes ?? {}).map((lang) => {
      const { options, defaultId } = voiceOptions(config!, lang);
      return [lang, { defaultId, options: options.map(({ id, label, gender }) => ({ id, label, gender })) }];
    }),
  );
}

const pickedVoice = (s: VoiceSession) => (s.tts_voice ? (JSON.parse(s.tts_voice) as VoiceOption) : null);

/** A call keeps the voice it started with. An unknown ID is ignored, as it is when a call starts. */
async function refuseVoiceChange(repo: VoiceRepository, s: VoiceSession, voice: unknown) {
  const config = voice === undefined ? null : await repo.routeVersion(s.route_version);
  const wanted = config && findVoice(config, s.language, voice);
  if (wanted && wanted.id !== (pickedVoice(s)?.id ?? voiceOptions(config, s.language).defaultId))
    fail(409, "You can change the voice after the call ends.", { reason: "call_active" });
}

export const isOperator = (env: VoiceAgentEnv, user: string) =>
  (env.VOICE_OPERATOR_USER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean).includes(user);

export async function voiceAgentUserRoute(
  request: Request,
  env: VoiceAgentEnv & Record<string, unknown>,
  deps: VoiceAgentDeps,
  user: string,
  authSession: string,
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const repo = new D1VoiceRepository(new D1Adapter(env.DB));
  const limits = readLimits(env);

  if (path === "/v1/voice/config" && request.method === "GET") {
    const active = await repo.activeRoute();
    const live = !!(active && env.VOICE_TICKET_PRIVATE_KEY && env.VOICE_PUBLIC_URL && (await repo.pickWorker(capacity(limits))));
    return json({
      live,
      routeVersion: active?.version ?? null,
      languages: Object.keys(active?.config.routes ?? {}),
      consentVersion: limits.consentVersion,
      textConsentVersion: chatSettings(env).textConsentVersion,
      processors: disclosure(active),
      voices: voiceChoices(active?.config),
      callActive: await repo.hasLiveCall(user),
      maxSessionSeconds: limits.maxSessionMs / 1000,
      idleTimeoutSeconds: limits.idleTimeoutMs / 1000,
    });
  }

  if (path === "/v1/voice/session" && request.method === "POST") {
    const { body } = await readJson(request);
    const space = str(body.space, SPACE_ID, "care space");
    const language = str(body.language, /^[a-z]{2}-[A-Z]{2}$/, "language");
    const requestId = str(body.requestId, REQUEST_ID, "request ID");
    if (body.consentVersion !== limits.consentVersion)
      fail(412, "Review and accept the live voice notice to continue.", { reason: "consent" });
    if (!env.VOICE_TICKET_PRIVATE_KEY || !env.VOICE_PUBLIC_URL)
      fail(503, "Live voice is not configured yet. You can type instead.", { fallback: "text" });
    const { state } = await deps.access(user, space);
    const active = await repo.activeRoute();
    const providers = active && primaryProviders(active.config, language);
    if (!active || !providers) fail(503, "Live voice is not available in this language yet.", { fallback: "text" });
    const cap = capacity(limits);

    if (body.sessionId !== undefined) {
      const id = str(body.sessionId, SESSION_ID, "session");
      const s = await repo.getSession(id);
      if (!s || s.user_id !== user) return fail(404, "Conversation not found.");
      if (s.space_id !== space || s.language !== language) fail(409, "Start a new conversation for a different care space or language.");
      if (s.state === "ended" || s.state === "revoked") fail(410, "This conversation has ended.", { fresh: true });
      const now = await repo.now();
      if (s.deadline_ms <= now) fail(410, "This conversation reached its time limit.", { fresh: true });
      await refuseVoiceChange(repo, s, body.voice);
      if (s.state === "pending" && s.lease_expires_ms > now) return assignment(env, repo, s, limits);
      if (s.state === "active" && s.lease_expires_ms > now)
        fail(409, "Still reconnecting. Try again in a moment.", { retryAfterMs: Math.min(5000, s.lease_expires_ms - now) });
      const worker = await repo.pickWorker(cap);
      if (worker && (await repo.takeOver(id, user, s.generation, worker, limits.ticketTtlMs, limits.resumeWindowMs, cap))) {
        await deps.audit(user, space, "voice.session.resume", id);
        return assignment(env, repo, (await repo.getSession(id))!, limits);
      }
      const latest = (await repo.getSession(id))!;
      if (latest.state === "pending" && latest.generation > s.generation) return assignment(env, repo, latest, limits);
      return fail(410, "The conversation could not be resumed. Start a new one.", { fresh: true });
    }

    const existing = await repo.sessionByRequest(user, requestId);
    if (existing) {
      if (existing.state === "pending" && existing.lease_expires_ms > (await repo.now())) {
        await refuseVoiceChange(repo, existing, body.voice);
        return assignment(env, repo, existing, limits);
      }
      fail(409, "This request was already used. Start a new conversation.");
    }
    const saveText = body.saveText as { consentVersion?: unknown; conversationId?: unknown } | null | undefined;
    const settings = chatSettings(env);
    if (saveText && saveText.consentVersion !== settings.textConsentVersion)
      fail(412, "Review and accept the notice about saving conversation text.", { reason: "text_consent" });
    const priceVersion = await repo.currentPriceVersion();
    if (priceVersion === null) fail(503, "Voice pricing is not configured. Use text.", { fallback: "text" });
    const worker = await repo.pickWorker(cap, user);
    if (!worker) fail(503, "Bloom live voice is busy. You can type instead.", { fallback: "text" });
    let conversationId: string | null = null;
    if (saveText && canChat(state)) {
      const db = new D1Adapter(env.DB);
      const now = Date.now();
      const conversation =
        saveText.conversationId == null
          ? await createConversation(db, { user, space }, `voice:${requestId}`, language, now, settings.retentionMs)
          : await findConversation(db, str(saveText.conversationId, CONVERSATION_ID, "conversation"), { user, space }, now);
      conversationId = conversation?.id ?? fail(404, "Conversation not found.");
    }
    const id = "vs_" + randomToken(18);
    const voice = findVoice(active!.config, language, body.voice);
    const admitted = await repo.admit(
      {
        id, userId: user, authSessionId: authSession, spaceId: space, language, consentVersion: limits.consentVersion, requestId,
        workerId: worker!, ticketTtlMs: limits.ticketTtlMs, maxSessionMs: limits.maxSessionMs, routeVersion: active!.version,
        priceVersion: priceVersion!, providers: providers!, currency: limits.currency, budgetMicros: limits.sessionBudgetMicros,
        conversationId, textConsentVersion: conversationId && settings.textConsentVersion,
        ttsVoice: voice && JSON.stringify(voice),
      },
      cap,
    );
    if (!admitted) {
      const raced = await repo.sessionByRequest(user, requestId);
      if (raced?.state === "pending") {
        await refuseVoiceChange(repo, raced, body.voice);
        return assignment(env, repo, raced, limits);
      }
      if (await repo.hasLiveCall(user))
        fail(409, "Another Bloom call on your account is still open. End it or wait a minute, then try again.", { reason: "other_call", fallback: "text" });
      fail(503, "Bloom live voice is busy. You can type instead.", { fallback: "text" });
    }
    await deps.audit(user, space, "voice.session.start", id);
    return assignment(env, repo, (await repo.getSession(id))!, limits);
  }

  if (path === "/v1/voice/session/save-text" && request.method === "POST") {
    const { body } = await readJson(request);
    const id = str(body.sessionId, SESSION_ID, "session");
    if (body.save !== false) fail(400, "Saving can only be turned off during a call.");
    if (!(await repo.stopSavingText(id, user))) fail(404, "Conversation not found.");
    return json({ saving: false });
  }

  if (path === "/v1/voice/session/end" && request.method === "POST") {
    const { body } = await readJson(request);
    const id = str(body.sessionId, SESSION_ID, "session");
    const s = await repo.getSession(id);
    if (!s || s.user_id !== user) fail(404, "Conversation not found.");
    const ended = await repo.end(id, { userId: user }, "user_end", false);
    if (ended) await deps.audit(user, s!.space_id, "voice.session.end", id);
    return json({ ended });
  }

  if (path === "/v1/voice/config" && request.method === "POST") {
    if (!isOperator(env, user)) fail(403, "Voice operator access is required.");
    const { body } = await readJson(request);
    let config;
    try {
      config = validateRouteConfig(body.config, env.VOICE_ALLOW_MOCK_PROVIDERS === "true");
    } catch (e) {
      return fail(400, e instanceof Error ? e.message : "Invalid config.");
    }
    const version = await repo.publishRoute(config, user, null);
    await deps.audit(user, "", "voice.config.publish", String(version));
    return json({ version });
  }
  if (path === "/v1/voice/config/rollback" && request.method === "POST") {
    if (!isOperator(env, user)) fail(403, "Voice operator access is required.");
    const { body } = await readJson(request);
    const target = intIn(body.version, 1, 1e9, "version");
    const old = await repo.routeVersion(target);
    if (!old) fail(404, "Version not found.");
    let config;
    try {
      config = validateRouteConfig(old, env.VOICE_ALLOW_MOCK_PROVIDERS === "true");
    } catch (e) {
      return fail(409, "That version is no longer valid: " + (e instanceof Error ? e.message : ""));
    }
    const version = await repo.publishRoute(config, user, target);
    await deps.audit(user, "", "voice.config.rollback", `${target}->${version}`);
    return json({ version, rollbackOf: target });
  }
  if (path === "/v1/voice/rate-cards" && request.method === "POST") {
    if (!isOperator(env, user)) fail(403, "Voice operator access is required.");
    const { body } = await readJson(request);
    const priceVersion = intIn(body.priceVersion, 1, 1e9, "price version");
    if (!Array.isArray(body.cards) || !body.cards.length || body.cards.length > 100) fail(400, "Provide 1 to 100 rate cards.");
    const from = intIn(body.effectiveFromMs ?? (await repo.now()), 0, 1e15, "effective time");
    const cards = (body.cards as Record<string, unknown>[]).map((c) => {
      const stage = c.stage as RateStage;
      if (!RATE_STAGES.includes(stage)) fail(400, "Invalid stage.");
      const unit = { asr: "audio_ms", llm_input: "token", llm_output: "token", tts: "character" }[stage];
      if (c.currency !== limits.currency) fail(400, `Rate cards must use ${limits.currency}.`);
      return {
        price_version: priceVersion,
        provider: str(c.provider, /^[a-z0-9_]{1,40}$/, "provider"),
        stage,
        model: str(c.model, /^[A-Za-z0-9_.:-]{1,80}$/, "model"),
        unit,
        unit_block: intIn(c.unitBlock, 1, 1e9, "unit block"),
        price_micros: intIn(c.priceMicros, 0, 1e12, "price"),
        minimum_units: intIn(c.minimumUnits ?? 0, 0, 1e9, "minimum"),
        currency: limits.currency,
        effective_from_ms: from,
      };
    });
    try {
      await repo.insertRateCards(cards);
    } catch {
      fail(409, "That price version already exists. Rate cards are immutable.");
    }
    await deps.audit(user, "", "voice.rates.publish", String(priceVersion));
    return json({ priceVersion, cards: cards.length });
  }
  if (path === "/v1/voice/metrics" && request.method === "GET") {
    if (!isOperator(env, user)) fail(403, "Voice operator access is required.");
    const day = new URL(request.url).searchParams.get("day") || dayKey(await repo.now(), limits.timeZone);
    return json(await repo.metrics(str(day, /^\d{4}-\d{2}-\d{2}$/, "day")));
  }
  return null;
}

export async function voiceAgentWorkerRoute(
  request: Request,
  env: VoiceAgentEnv & Record<string, unknown>,
  deps: VoiceAgentDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const repo = new D1VoiceRepository(new D1Adapter(env.DB));
  const limits = readLimits(env);
  const workerId = request.headers.get("X-Voice-Worker") || "";
  const secrets = workerSecrets(env)[workerId];
  const { text, body } = request.method === "GET" ? { text: "", body: {} as Record<string, unknown> } : await readJson(request, url.pathname === "/v1/voice/turn" ? MAX_TURN_BODY : MAX_BODY);
  if (
    !secrets ||
    !(await verifyWorkerSignature(
      secrets,
      request.method,
      url.pathname + url.search,
      request.headers.get("X-Voice-Timestamp") || "",
      text,
      request.headers.get("X-Voice-Signature") || "",
      Date.now(),
    ))
  )
    fail(401, "Worker authentication failed.");
  const path = url.pathname;
  const route = (m: string, p: string) => request.method === m && path === p;

  if (route("POST", "/v1/voice/heartbeat")) {
    await repo.heartbeat({
      id: workerId,
      state: (["ready", "draining", "stopped"] as const).find((s) => s === body.state) ?? fail(400, "Invalid state."),
      maxCalls: intIn(body.maxCalls, 0, 10_000, "maxCalls"),
      activeCalls: intIn(body.activeCalls, 0, 10_000, "activeCalls"),
      p95FirstAudioMs: body.p95FirstAudioMs == null ? null : intIn(body.p95FirstAudioMs, 0, 600_000, "p95FirstAudioMs"),
      cpuPct: body.cpu == null ? null : intIn(body.cpu, 0, 10_000, "cpu"),
      queuePressure: body.queuePressure == null ? null : intIn(body.queuePressure, 0, 1_000_000, "queuePressure"),
      build: typeof body.build === "string" ? body.build.slice(0, 40) : "",
    });
    await reconcile(repo, limits, 20);
    const active = await repo.activeRoute();
    return json({ ok: true, routeVersion: active?.version ?? null, serverNow: await repo.now() });
  }

  if (route("GET", "/v1/voice/config")) {
    const active = await repo.activeRoute();
    if (!active) fail(404, "No active route configuration.");
    return json({ version: active!.version, config: active!.config, limits: workerLimits(limits) });
  }

  if (route("POST", "/v1/voice/redeem")) {
    const ticket = str(body.ticket, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, "ticket");
    const claims = readTicket(ticket);
    if (!claims || claims.aud !== "bloom-voice-worker" || claims.wid !== workerId) fail(403, "Ticket rejected.");
    const grant = randomToken(32);
    const ok = await repo.redeem(claims!.nonce, claims!.sid, claims!.gen, workerId, await sha256Hex(grant), limits.leaseTtlMs);
    if (!ok) fail(403, "Ticket rejected.");
    const s = (await repo.getSession(claims!.sid))!;
    const config = await repo.routeVersion(s.route_version);
    const voice = pickedVoice(s);
    const { state } = await deps.access(s.user_id, s.space_id);
    const history = await savedHistory(env, deps, s).catch(() => ({ saveText: false, turns: [] }));
    await deps.audit(s.user_id, s.space_id, "voice.session.redeem", `${s.id}#${s.generation}`);
    return json({
      grant,
      sessionId: s.id,
      generation: s.generation,
      language: s.language,
      role: state.session?.role,
      deadlineMs: s.deadline_ms,
      leaseExpiresMs: s.lease_expires_ms,
      checkpointSeq: s.checkpoint_seq,
      routeVersion: s.route_version,
      routeConfig: config && voice ? withVoice(config, s.language, voice) : config,
      priceVersion: s.price_version,
      timeZone: limits.timeZone,
      limits: workerLimits(limits),
      ...history,
    });
  }

  const sessionId = () => str(body.sessionId, SESSION_ID, "session");
  const generation = () => intIn(body.generation, 1, 1e9, "generation");

  if (route("POST", "/v1/voice/lease/renew")) {
    const lease = await repo.renewLease(sessionId(), generation(), workerId, limits.leaseTtlMs);
    if (!lease) fail(409, "Lease lost. Stop media and tools now.", { stop: true });
    return json({ leaseExpiresMs: lease!.lease_expires_ms, deadlineMs: lease!.deadline_ms, serverNow: await repo.now() });
  }
  if (route("POST", "/v1/voice/session/release")) {
    return json({ released: await repo.release(sessionId(), generation(), workerId) });
  }
  if (route("POST", "/v1/voice/session/end")) {
    const reason = typeof body.reason === "string" && /^[a-z_]{1,40}$/.test(body.reason) ? body.reason : "worker_end";
    return json({ ended: await repo.end(sessionId(), { workerId, generation: generation() }, reason, false) });
  }
  if (route("POST", "/v1/voice/checkpoint")) {
    const ok = await repo.checkpoint(sessionId(), generation(), workerId, intIn(body.seq, 1, 1e9, "seq"));
    if (!ok) fail(409, "Checkpoint rejected.", { stop: true });
    return json({ ok });
  }

  if (route("POST", "/v1/voice/turn")) {
    const s = await repo.getSession(sessionId());
    const now = await repo.now();
    if (
      !s ||
      s.worker_id !== workerId ||
      s.generation !== generation() ||
      !(s.state === "active" ? s.lease_expires_ms > now : ["released", "ended"].includes(s.state) && s.lease_expires_ms > now - LATE_VOICE_MS)
    )
      return fail(409, "Session is not owned by this worker.", { stop: true });
    if (!Array.isArray(body.turns) || !body.turns.length || body.turns.length > 20) fail(400, "Provide 1 to 20 turns.");
    const turns = (body.turns as (Partial<VoiceTurn> | null)[]).map((t): VoiceTurn => {
      if (typeof t?.text !== "string" || !t.text.trim() || t.text.length > 4_000) return fail(400, "Invalid text.");
      return {
        key: str(t.key, /^[A-Za-z0-9_.:-]{1,64}$/, "key"),
        role: t.role === "user" || t.role === "assistant" ? t.role : fail(400, "Invalid role."),
        text: t.text,
        interrupted: t.interrupted === true,
      };
    });
    const conversation = await savedConversation(env, deps, s);
    const saved = !!conversation && (await saveVoiceTurns(new D1Adapter(env.DB), { ...s, conversation_id: conversation }, turns, now, chatSettings(env).retentionMs));
    return json({ saved: saved ? turns.length : 0, off: !saved });
  }

  if (route("POST", "/v1/voice/usage")) {
    const attemptId = str(body.attemptId, ATTEMPT_ID, "attempt");
    if (body.op === "reserve") {
      const id = sessionId();
      const s = await repo.getSession(id);
      if (!s) fail(404, "Session not found.");
      const stage = RATE_STAGES.find((x) => x === body.stage) ?? fail(400, "Invalid stage.");
      const provider = str(body.provider, /^[a-z0-9_]{1,40}$/, "provider");
      const model = str(body.model, /^[A-Za-z0-9_.:-]{1,80}$/, "model");
      const card = await repo.rateCard(s!.price_version, provider, stage, model);
      if (!card || card.currency !== limits.currency) fail(402, "No price for this route. Stop paid work.", { reason: "pricing" });
      const amount = priceMicros(card!, intIn(body.estimateUnits, 0, 1e9, "estimate"));
      const result = await repo.reserve({
        attemptId, sessionId: id, generation: generation(), workerId, turn: intIn(body.turn, 0, 1e6, "turn"),
        stage, provider, model, amountMicros: amount, day: dayKey(await repo.now(), limits.timeZone), currency: limits.currency,
        dailyCapMicros: limits.dailyBudgetMicros, retry: body.retry === true, fallback: body.fallback === true,
      });
      if (!result.ok)
        result.reason === "budget"
          ? fail(402, "Spending limit reached. Offer text.", { reason: "budget" })
          : fail(409, "Session is not owned by this worker.", { stop: true });
      return json({ reserved: amount, replay: (result as { replay: boolean }).replay });
    }
    if (body.op === "settle") {
      const id = sessionId();
      const r = await repo.getReservation(attemptId);
      const s = r && (await repo.getSession(r.session_id));
      if (!r || !s || r.session_id !== id) fail(404, "Reservation not found.");
      const outcome = (["ok", "failed", "interrupted"] as const).find((o) => o === body.outcome) ?? fail(400, "Invalid outcome.");
      const units = intIn(body.units, 0, 1e9, "units");
      const card = await repo.rateCard(s!.price_version, r!.provider, r!.stage, r!.model);
      const amount = outcome === "failed" && units === 0 ? 0 : card ? priceMicros(card, units) : 0;
      const result = await repo.settle({ attemptId, sessionId: id, units, amountMicros: amount, priceVersion: s!.price_version, outcome });
      return json({ settled: result !== "unknown", replay: result === "already", amount });
    }
    fail(400, "Unknown usage operation.");
  }

  if (path.startsWith("/v1/voice/agent/")) {
    const s = await repo.getSession(sessionId());
    const grant = request.headers.get("X-Voice-Grant") || "";
    if (
      !s ||
      s.worker_id !== workerId ||
      s.generation !== generation() ||
      s.state !== "active" ||
      s.lease_expires_ms <= (await repo.now()) ||
      !s.grant_hash ||
      !safeEqual(s.grant_hash, await sha256Hex(grant))
    )
      fail(409, "Stale or unauthorized agent call.", { stop: true });
    return agentTool(path, body, s!, repo, limits, env, deps);
  }

  return fail(404, "Voice endpoint not found.");
}

export const canChat = (state: ClinicState) => state.session?.role === "Patient" || state.session?.role === "Family";

async function savedConversation(env: VoiceAgentEnv, deps: VoiceAgentDeps, s: VoiceSession) {
  if (!s.save_text || !s.conversation_id) return null;
  const db = new D1Adapter(env.DB);
  if (await signedOut(db, s.user_id, s.auth_session_id)) return null;
  try {
    if (!canChat((await deps.access(s.user_id, s.space_id)).state)) return null;
  } catch (e) {
    if (e instanceof HttpError) return null;
    throw e;
  }
  return (await findConversation(db, s.conversation_id, { user: s.user_id, space: s.space_id }, Date.now()))?.id ?? null;
}

async function savedHistory(env: VoiceAgentEnv, deps: VoiceAgentDeps, s: VoiceSession): Promise<{ saveText: boolean; turns: Turn[] }> {
  const id = await savedConversation(env, deps, s);
  return { saveText: !!id, turns: id ? await recentTurns(new D1Adapter(env.DB), id) : [] };
}

function workerLimits(l: VoiceLimits) {
  return {
    leaseTtlMs: l.leaseTtlMs,
    idleTimeoutMs: l.idleTimeoutMs,
    maxSessionMs: l.maxSessionMs,
    resumeWindowMs: l.resumeWindowMs,
    offerTtlMs: l.offerTtlMs,
  };
}

export async function reconcile(repo: VoiceRepository, limits: VoiceLimits, max: number) {
  for (const r of await repo.staleReservations(limits.reconcileAfterMs, max)) {
    await repo.settle({ attemptId: r.attempt_id, sessionId: r.session_id, units: 0, amountMicros: r.amount_micros, priceVersion: r.price_version, outcome: "reconciled" });
  }
}

type ProviderRow = { user_id: string; kind: "Doctor" | "Nurse"; details: string; schedule: string | null };
type Weekday = "Sun" | "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat";
const WEEKDAYS: Weekday[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function providerView(row: ProviderRow) {
  let d: Record<string, unknown> = {};
  try {
    d = JSON.parse(row.details || "{}");
  } catch {
    d = {};
  }
  const fee = typeof d.consultationFee === "number" && Number.isInteger(d.consultationFee) && d.consultationFee >= 0 ? d.consultationFee * 100 : null;
  const modes = Array.isArray(d.modes) ? (d.modes as unknown[]).filter((m): m is string => typeof m === "string") : [];
  return {
    id: row.user_id,
    kind: row.kind,
    name: typeof d.fullName === "string" && d.fullName.trim() ? d.fullName.trim().slice(0, 80) : row.kind === "Doctor" ? "Doctor" : "Nurse",
    specialty: typeof d.specialty === "string" ? d.specialty.trim().slice(0, 60) : "",
    feeMinor: fee,
    services: row.kind === "Nurse" || modes.some((m) => /home/i.test(m)) ? ["Home Visit", "Online Consultation"] : ["Online Consultation"],
  };
}

const to24 = (t: string) => {
  const m = /^(\d{2}):(\d{2}) (AM|PM)$/.exec(t)!;
  let h = Number(m[1]) % 12;
  if (m[3] === "PM") h += 12;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
};

function openTimes(row: ProviderRow, date: string) {
  if (!row.schedule) return row.kind === "Nurse" ? times : [];
  let schedule: { day: string; enabled: boolean; startTime: string; endTime: string }[] = [];
  try {
    schedule = JSON.parse(row.schedule);
  } catch {
    return [];
  }
  const rule = schedule.find((d) => d.day === WEEKDAYS[new Date(date + "T12:00:00Z").getUTCDay()]);
  if (!rule?.enabled) return [];
  return times.filter((t) => to24(t) >= rule.startTime && to24(t) < rule.endTime);
}

const addDays = (date: string, n: number) => new Date(Date.parse(date + "T12:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

const bookableDays = () => {
  const today = verificationDay();
  return nextDays(30).filter((date) => date > today);
};

/** Doctors and nurses book for themselves as patients, in their own care space, never in a patient's or the dashboard. */
async function bookingSpace(deps: VoiceAgentDeps, user: string, space: string) {
  const role = (await deps.access(user, space)).state.session?.role;
  return role === "Doctor" || role === "Nurse" ? "personal_" + user : space;
}

export async function findSlots(repo: VoiceRepository, limits: VoiceLimits, body: Record<string, unknown>, caller = "") {
  const bookable = bookableDays();
  const kind = body.providerKind === "Doctor" || body.providerKind === "Nurse" ? body.providerKind : null;
  const from = body.date === undefined ? bookable[0] : str(body.date, /^\d{4}-\d{2}-\d{2}$/, "date");
  if (!bookable.includes(from)) fail(400, "Choose a date from tomorrow up to 30 days ahead.");
  const rows = (await repo.bookableProviders(verificationDay())).filter((r) => r.user_id !== caller && (!kind || r.kind === kind));
  const to = addDays(from, 6);
  const taken = new Set((await repo.takenSlots(rows.map((r) => r.user_id), from, to)).map((t) => `${t.provider_id}|${t.date}|${t.time}`));
  const options = [];
  for (let i = 0; i < 7 && options.length < 6; i++) {
    const date = addDays(from, i);
    if (!bookable.includes(date)) break;
    for (const row of rows) {
      const p = providerView(row);
      const open = openTimes(row, date).filter((t) => !taken.has(`${p.id}|${date}|${t}`));
      if (open.length && options.length < 6)
        options.push({ providerId: p.id, name: p.name, kind: p.kind, specialty: p.specialty, date, times: open, timeZone: limits.timeZone, services: p.services, feeMinor: p.feeMinor, currency: limits.currency });
    }
  }
  return options;
}

export async function checkOffer(env: VoiceAgentEnv, repo: VoiceRepository, deps: VoiceAgentDeps, user: string, space: string, body: Record<string, unknown>) {
  const providerId = str(body.providerId, /^[A-Za-z0-9_-]{1,80}$/, "provider");
  const date = str(body.date, /^\d{4}-\d{2}-\d{2}$/, "date");
  const time = typeof body.time === "string" && times.includes(body.time) ? body.time : fail(400, "Invalid time.");
  const service = typeof body.service === "string" && SERVICES.has(body.service) ? body.service : fail(400, "Invalid service.");
  if (!bookableDays().includes(date)) fail(400, "Choose a date from tomorrow up to 30 days ahead.");
  const [row] = await repo.bookableProviders(verificationDay(), providerId);
  if (!row) fail(404, "This professional is not accepting bookings.", { status: "unavailable" });
  const p = providerView(row);
  if (!p.services.includes(service)) fail(400, "This professional does not offer that visit type.");
  if (!openTimes(row, date).includes(time)) fail(409, "That time is not available.", { status: "unavailable" });
  if (row.kind === "Doctor") await checkDoctorAvailabilityForSlot(env, providerId, date, time);
  if ((await repo.takenSlots([providerId], date, date)).some((t) => t.time === time)) fail(409, "That time was just taken.", { status: "unavailable" });
  const { state } = await deps.access(user, space);
  if (!canChat(state)) fail(403, "Only patients and family members can book visits.", { status: "forbidden" });
  if (service === "Home Visit" && !state.profile.address?.trim()) fail(409, "Add your home address on screen first.", { status: "needs_address" });
  return { p, date, time, service };
}

export async function bookVisit(deps: VoiceAgentDeps, user: string, authSession: string, space: string, operationId: string, visit: object) {
  let response: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { revision } = await deps.access(user, space);
    response = await deps.runAction(user, authSession, space, { revision, operationId, action: { type: "book", visit } });
    if (response.status !== 409) break;
    const message = ((await response.clone().json().catch(() => ({}))) as { error?: string }).error || "";
    if (!/changed/i.test(message)) break;
  }
  return response!;
}

async function agentTool(
  path: string,
  body: Record<string, unknown>,
  s: VoiceSession,
  repo: VoiceRepository,
  limits: VoiceLimits,
  env: VoiceAgentEnv,
  deps: VoiceAgentDeps,
): Promise<Response> {
  const now = await repo.now();

  if (path === "/v1/voice/agent/slots") {
    return json({ options: (await findSlots(repo, limits, body, s.user_id)).map((option) => ({ ...option, time: option.times[0] })) });
  }

  if (path === "/v1/voice/agent/offer") {
    if (body.providerId === s.user_id) fail(409, "You cannot book yourself.", { status: "unavailable" });
    const space = await bookingSpace(deps, s.user_id, s.space_id);
    const { p, date, time, service } = await checkOffer(env, repo, deps, s.user_id, space, body);
    const offer = {
      id: "vo_" + randomToken(12),
      session_id: s.id,
      generation: s.generation,
      space_id: space,
      provider_id: p.id,
      provider_kind: p.kind,
      provider_name: p.name,
      service,
      date,
      time,
      time_zone: limits.timeZone,
      fee_minor: p.feeMinor,
      currency: limits.currency,
      expires_ms: Math.min(now + limits.offerTtlMs, s.deadline_ms),
      payload_hash: "",
    };
    offer.payload_hash = await sha256Hex(
      JSON.stringify([offer.space_id, offer.provider_id, offer.provider_kind, offer.service, offer.date, offer.time, offer.time_zone, offer.fee_minor, offer.currency]),
    );
    if (!(await repo.createOffer(offer, s.worker_id))) fail(409, "Session changed.", { stop: true });
    return json({
      offer: { id: offer.id, providerName: p.name, kind: p.kind, service, date, time, timeZone: offer.time_zone, feeMinor: p.feeMinor, currency: offer.currency, expiresMs: offer.expires_ms },
      payloadHash: offer.payload_hash,
      operationId: await bookingOperationId(s.id, offer.id),
    });
  }

  if (path === "/v1/voice/agent/book") {
    const offerId = str(body.offerId, /^vo_[A-Za-z0-9_-]{8,40}$/, "offer");
    const payloadHash = str(body.payloadHash, /^[a-f0-9]{64}$/, "payload hash");
    const confirmation = body.confirmation as { presented?: unknown; explicit?: unknown } | undefined;
    if (confirmation?.presented !== true || confirmation?.explicit !== true)
      fail(400, "An explicit confirmation after presentation is required.");
    const operationId = await bookingOperationId(s.id, offerId);
    const prior = await repo.bookingResult(operationId);
    if (prior) {
      if (prior.payload_hash !== payloadHash) fail(409, "Payload does not match the original request.");
      return json({ operationId, visitId: prior.visit_id, status: prior.status, replay: true });
    }
    const offer = await repo.getOffer(offerId, s.id);
    if (!offer || offer.payload_hash !== payloadHash) fail(409, "Offer does not match.", { status: "stale_offer" });
    if (offer!.state !== "open" || offer!.generation !== s.generation || offer!.expires_ms <= now)
      fail(409, "That offer has expired. Ask again.", { status: "stale_offer" });
    const space = await bookingSpace(deps, s.user_id, s.space_id);
    const { state } = await deps.access(s.user_id, space);
    const visit = {
      providerId: offer!.provider_id,
      providerName: offer!.provider_name,
      date: offer!.date,
      time: offer!.time,
      service: offer!.service,
      frequency: "One visit",
      address: offer!.service === "Home Visit" ? state.profile.address : "",
      reason: "Requested with Bloom voice",
    };
    const response = await bookVisit(deps, s.user_id, s.auth_session_id, space, operationId, visit);
    if (!response.ok) {
      const status = response.status === 409 ? "unavailable" : response.status === 403 ? "forbidden" : "failed";
      return json({ operationId, status }, response.status === 409 ? 409 : response.status);
    }
    const snapshot = (await response.json()) as { state: ClinicState };
    const booked = snapshot.state.visits.find((v) => v.id.includes(operationId));
    if (!booked) return json({ operationId, status: "pending" }, 202);
    await repo.recordBooking({ operation_id: operationId, offer_id: offerId, payload_hash: payloadHash, visit_id: booked.id, status: booked.status }, s.id);
    await deps.audit(s.user_id, space, "voice.book", operationId);
    return json({ operationId, visitId: booked.id, status: booked.status });
  }

  if (path === "/v1/voice/agent/booking-status") {
    const operationId = str(body.operationId, /^[a-f0-9-]{36}$/, "operation");
    const prior = await repo.bookingResult(operationId);
    if (prior) return json({ operationId, visitId: prior.visit_id, status: prior.status });
    const { state } = await deps.access(s.user_id, await bookingSpace(deps, s.user_id, s.space_id));
    const visit = state.visits.find((v) => v.id.includes(operationId));
    return json(visit ? { operationId, visitId: visit.id, status: visit.status } : { operationId, status: "none" });
  }

  return fail(404, "Unknown agent tool.");
}
