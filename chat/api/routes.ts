import { D1Adapter } from "../../backend/db/adapter";
import { HttpError } from "../../backend/http-error";
import {
  CONVERSATION_ID,
  REQUEST_ID,
  SPACE_ID,
  bookVisit,
  fail,
  intIn,
  json,
  readJson,
  str,
} from "../../backend/voice-agent/routes";
import { bookingOperationId, randomToken, verifyWorkerSignature } from "../../backend/voice-agent/security";
import type { ClinicState } from "../../src/clinic";
import {
  callActive,
  conversationView,
  createConversation,
  deleteConversations,
  failReply,
  findConversation,
  findOffer,
  listConversations,
  listMessages,
  lockReply,
  messagesFor,
  overLimit,
  recentTurns,
  releaseReply,
  saveReply,
  signedOut,
  type Conversation,
  type Usage,
} from "./conversations";
import {
  CHAT_LANGUAGES,
  CHAT_TIME_ZONE,
  CONNECT_TIMEOUT_MS,
  MAX_MESSAGE_CHARS,
  MAX_REPLY_CHARS,
  MINUTE_MS,
  REPLY_TTL_MS,
  chatSettings,
} from "./policy";
import { openPass, sealPass, signedHeaders } from "./security";
import { chatAccess, checkAction, runTool, type ChatDeps, type ChatEnv, type Snapshot } from "./tools";

const languageOf = (v: unknown) => (typeof v === "string" && CHAT_LANGUAGES.includes(v) ? v : fail(400, "Invalid language."));
const eventStream = (body: BodyInit | null) =>
  new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "private, no-store" } });
const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const unavailable = (reason: string) =>
  fail(503, reason === "busy" ? "Bloom AI is busy. Try again in a moment." : "Bloom AI is not available right now.", { reason, fallback: "device" });

export async function chatUserRoute(request: Request, env: ChatEnv, deps: ChatDeps, user: string, session: string): Promise<Response> {
  const url = new URL(request.url);
  const db = new D1Adapter(env.DB);
  const settings = chatSettings(env);
  const now = Date.now();
  const route = (m: string, p: string) => request.method === m && url.pathname === p;
  if (await signedOut(db, user, session)) fail(401, "Session expired. Sign in again.");

  if (route("GET", "/v1/chat/config"))
    return json({
      available: settings.available,
      consentVersion: settings.consentVersion,
      languages: CHAT_LANGUAGES,
      providers: settings.providers,
      retentionDays: settings.retentionDays,
    });

  const space = str(url.searchParams.get("space"), SPACE_ID, "care space");
  const owner = { user, space };
  const { state } = await chatAccess(deps, user, space);

  if (route("POST", "/v1/chat/conversations")) {
    const { body } = await readJson(request);
    const requestId = str(body.requestId, REQUEST_ID, "request ID");
    const created = await createConversation(db, owner, requestId, languageOf(body.language), now, settings.retentionMs);
    return json({ conversation: conversationView(created ?? fail(404, "Conversation not found.")) }, 201);
  }
  if (route("GET", "/v1/chat/conversations"))
    return json({ conversations: (await listConversations(db, owner, now)).map(conversationView), serverNow: now });
  if (route("DELETE", "/v1/chat/conversations")) {
    const deleted = await deleteConversations(db, owner);
    await deps.audit(user, space, "chat.conversations.delete");
    return json({ deleted });
  }

  const [, , , area, id, child, offerId, last, ...rest] = url.pathname.split("/");
  if (area !== "conversations" || rest.length) fail(404, "Chat endpoint not found.");
  const conversation = CONVERSATION_ID.test(id) ? await findConversation(db, id, owner, now) : null;
  if (!conversation) return fail(404, "Conversation not found.");

  if (!child && request.method === "DELETE") {
    const deleted = await deleteConversations(db, owner, id);
    await deps.audit(user, space, "chat.conversation.delete", id);
    return json({ deleted });
  }
  if (child === "messages" && !offerId && request.method === "GET") {
    const number = (name: string, fallback: number, max: number) => {
      const raw = url.searchParams.get(name);
      return raw === null ? fallback : intIn(Number(raw), 1, max, name);
    };
    const page = await listMessages(db, id, number("before", 1e9, 1e9), number("limit", 50, 50));
    return json({ conversation: conversationView(conversation), ...page });
  }
  if (child === "messages" && !offerId && request.method === "POST")
    return sendMessage(request, env, conversation, session);
  if (child === "offers" && offerId && last === "confirm" && request.method === "POST")
    return confirmOffer(env, deps, conversation, offerId, session, state);
  return fail(404, "Chat endpoint not found.");
}

async function priorReply(db: D1Adapter, id: string, requestId: string, text: string) {
  const saved = await messagesFor(db, id, requestId);
  const question = saved.find((m) => m.role === "user");
  const reply = saved.find((m) => m.role === "assistant");
  if (question && question.text !== text) fail(409, "This request was already used for a different message.", { reason: "request_mismatch" });
  if (!reply) return null;
  const actions = JSON.parse(reply.actions) as unknown[];
  return eventStream(
    (reply.text ? event("text", { text: reply.text }) : "") +
      actions.map((a) => event("action", a)).join("") +
      event("done", { seq: reply.seq, replay: true }),
  );
}

async function sendMessage(request: Request, env: ChatEnv, c: Conversation, session: string) {
  const db = new D1Adapter(env.DB);
  const settings = chatSettings(env);
  const { body } = await readJson(request);
  const requestId = str(body.requestId, REQUEST_ID, "request ID");
  const language = languageOf(body.language);
  const text = body.text;
  if (typeof text !== "string" || !text.trim() || text.length > MAX_MESSAGE_CHARS)
    return fail(400, `Enter a message of up to ${MAX_MESSAGE_CHARS} characters.`);
  if (body.consentVersion !== settings.consentVersion)
    fail(412, "Review and accept the chat notice to continue.", { reason: "consent" });
  if (!settings.available) return (await priorReply(db, c.id, requestId, text)) ?? unavailable("unavailable");

  const now = Date.now();
  const attempt = randomToken(18);
  const turns = recentTurns(db, c.id, { requestId, text });
  turns.catch(() => {});
  const lock = await lockReply(db, c.id, { userId: c.user_id, requestId, attempt, text, language, consentVersion: settings.consentVersion }, now, settings.retentionMs);
  if (!lock) {
    const finished = await priorReply(db, c.id, requestId, text);
    if (finished) return finished;
    const latest = await findConversation(db, c.id, { user: c.user_id, space: c.space_id }, now);
    if (!latest) return fail(404, "Conversation not found.");
    if (await callActive(db, c.id, now)) fail(409, "A Bloom call is using this conversation.", { reason: "call_active" });
    if (await overLimit(db, c.user_id, c.id, requestId, now))
      fail(429, "Too many messages. Wait a minute, then try again.", { reason: "busy", retryAfterMs: MINUTE_MS - (now % MINUTE_MS) });
    return fail(409, "Bloom is still replying.", { reason: "busy", retryAfterMs: Math.min(5_000, Math.max(500, latest.reply_expires_ms - now)) });
  }

  if (lock.switched)
    console.log("Chat language switched", JSON.stringify({ conversationId: c.id, from: lock.switched.from, to: lock.switched.to }));

  let reason = "unavailable";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECT_TIMEOUT_MS);
  try {
    const target = new URL("/v1/reply", settings.workerUrl);
    const pass = await sealPass(settings.passSecret, {
      user: c.user_id, session, space: c.space_id, conversation: c.id, request: requestId, attempt, exp: now + REPLY_TTL_MS,
    });
    const payload = JSON.stringify({
      requestId, conversationId: c.id, language, timeZone: CHAT_TIME_ZONE, now, pass,
      turns: await turns,
    });
    const response = await (env.CHAT_WORKER ?? globalThis).fetch(target, {
      method: "POST",
      headers: await signedHeaders(settings.secrets[0], "POST", target.pathname, payload),
      body: payload,
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status === 200 && response.body) return eventStream(response.body);
    if (response.status === 503 && (await response.json<{ reason?: string }>().catch(() => null))?.reason === "busy") reason = "busy";
    else {
      console.error("Chat worker refused a request", response.status);
      await response.body?.cancel().catch(() => {});
    }
  } catch {
    console.error("Chat worker request failed");
  } finally {
    clearTimeout(timer);
  }
  await releaseReply(db, c.id, attempt, Date.now());
  return unavailable(reason);
}

async function confirmOffer(env: ChatEnv, deps: ChatDeps, c: Conversation, offerId: string, session: string, state: ClinicState) {
  const offer = /^co_[a-f0-9]{32}$/.test(offerId) ? await findOffer(new D1Adapter(env.DB), c.id, offerId) : null;
  if (!offer) return fail(404, "Offer not found.");
  const operationId = await bookingOperationId(c.id, offerId);
  const booked = (from: ClinicState) => from.visits.find((v) => v.id.includes(operationId));
  const existing = booked(state);
  if (existing) return json({ status: existing.status, visitId: existing.id, replay: true });
  if (offer.expiresAt <= Date.now()) fail(409, "That offer has expired. Ask Bloom for a new time.", { reason: "expired" });
  const address = offer.service === "Home Visit" ? (state.profile.address ?? "").trim() : "";
  if (offer.service === "Home Visit" && !address) fail(409, "Add your home address first.", { reason: "needs_address" });

  const response = await bookVisit(deps, c.user_id, session, c.space_id, operationId, {
    providerId: offer.providerId,
    providerName: offer.providerName,
    date: offer.date,
    time: offer.time,
    service: offer.service,
    frequency: "One visit",
    address,
    reason: "Requested with Bloom chat",
  });
  if (!response.ok) {
    const raced = booked((await deps.access(c.user_id, c.space_id)).state);
    if (raced) return json({ status: raced.status, visitId: raced.id, replay: true });
    const message = (await response.json<{ error?: string }>().catch(() => null))?.error || "The visit could not be requested.";
    if (response.status === 409 && /changed/i.test(message)) fail(503, "Your care data is being updated. Try again.");
    if (response.status === 400 || response.status === 409) fail(409, "That time is no longer available.", { reason: "unavailable" });
    fail(response.status, message);
  }
  const visit = booked((await response.json<{ state: ClinicState }>()).state);
  if (!visit) return fail(503, "The visit could not be confirmed yet. Try again.");
  const replay = response.headers.get("X-Idempotent-Replay") === "true";
  if (!replay) await deps.audit(c.user_id, c.space_id, "chat.book", operationId);
  return json({ status: visit.status, visitId: visit.id, replay });
}

export async function chatWorkerRoute(request: Request, env: ChatEnv, deps: ChatDeps): Promise<Response> {
  const url = new URL(request.url);
  const db = new D1Adapter(env.DB);
  const settings = chatSettings(env);
  const { text, body } = await readJson(request);
  const signed = await verifyWorkerSignature(
    settings.secrets,
    request.method,
    url.pathname + url.search,
    request.headers.get("X-Chat-Timestamp") || "",
    text,
    request.headers.get("X-Chat-Signature") || "",
    Date.now(),
  );
  if (!settings.available || !signed) fail(401, "Worker authentication failed.");

  const stop = (): never => fail(409, "This reply can no longer continue.", { stop: true });
  const now = Date.now();
  const pass = (await openPass(settings.passSecret, request.headers.get("X-Chat-Pass") || "", now)) ?? stop();
  const c = (await findConversation(db, pass.conversation, pass, now)) ?? stop();
  if (c.reply_attempt !== pass.attempt || c.reply_request_id !== pass.request) stop();
  if (await signedOut(db, pass.user, pass.session)) stop();
  let snapshot: Snapshot;
  try {
    snapshot = await chatAccess(deps, pass.user, pass.space);
  } catch (e) {
    if (e instanceof HttpError) return stop();
    throw e;
  }

  const savedSeq = async () => (await messagesFor(db, c.id, pass.request)).find((m) => m.role === "assistant")?.seq;
  const turn = request.method === "POST" && url.pathname === "/v1/chat/worker/turn";
  if (c.reply_expires_ms <= now) {
    const seq = turn && body.outcome === "ok" ? await savedSeq() : undefined;
    return seq === undefined ? stop() : json({ seq });
  }

  const tool = /^\/v1\/chat\/worker\/tools\/([a-z_]{1,40})$/.exec(url.pathname);
  if (tool && request.method === "POST") {
    const args = body.args ?? {};
    if (typeof args !== "object" || Array.isArray(args)) fail(400, "Invalid arguments.");
    try {
      return json(await runTool(tool[1], args as Record<string, unknown>, pass, snapshot, env, deps));
    } catch (e) {
      if (e instanceof HttpError && e.status === 403) return stop();
      throw e;
    }
  }
  if (!turn) return fail(404, "Chat endpoint not found.");

  const usage = usageOf(body.usage);
  if (body.outcome === "failed") {
    if (!(await failReply(db, c.id, pass.request, pass.attempt, usage, now))) stop();
    return json({ released: true });
  }
  if (body.outcome !== "ok") fail(400, "Invalid outcome.");
  const raw = body.actions ?? [];
  if (!Array.isArray(raw) || raw.length > 10) return fail(400, "Invalid actions.");
  const actions = await Promise.all(raw.map((a) => checkAction(a, settings.passSecret, c.id)));
  const reply = body.text;
  if (typeof reply !== "string" || reply.length > MAX_REPLY_CHARS || (!reply.trim() && !actions.length)) return fail(400, "Invalid text.");
  const seq =
    (await saveReply(db, c.id, { requestId: pass.request, attempt: pass.attempt, text: reply, actions, usage }, now, settings.retentionMs)) ??
    (await savedSeq()) ??
    stop();
  return json({ seq });
}

function usageOf(raw: unknown): Usage[] {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 40) return fail(400, "Invalid usage.");
  return raw.map((u: Partial<Usage> | null) => ({
    provider: str(u?.provider, /^[A-Za-z0-9_.-]{1,40}$/, "provider"),
    model: str(u?.model, /^[A-Za-z0-9_.:/-]{1,80}$/, "model"),
    inputTokens: intIn(u?.inputTokens, 0, 1e9, "input tokens"),
    outputTokens: intIn(u?.outputTokens, 0, 1e9, "output tokens"),
    outcome: str(u?.outcome, /^[a-z_]{1,40}$/, "outcome"),
  }));
}
