import type { DatabaseAdapter } from "../../backend/db/types";
import { randomToken } from "../../backend/voice-agent/security";
import { LATE_VOICE_MS, MAX_TURNS, MAX_TURN_CHARS, MESSAGES_PER_MINUTE, MINUTE_MS, REPLY_TTL_MS } from "./policy";
import type { ChatOffer } from "./security";

export type Conversation = {
  id: string;
  user_id: string;
  space_id: string;
  language: string;
  reply_request_id: string | null;
  reply_attempt: string | null;
  reply_expires_ms: number;
  created_ms: number;
  last_active_ms: number;
  expires_ms: number;
  title: string | null;
};
export type Turn = { role: "user" | "assistant"; channel: "chat" | "voice"; text: string };
export type Usage = { provider: string; model: string; inputTokens: number; outputTokens: number; outcome: string };
export type VoiceTurn = { key: string; role: "user" | "assistant"; text: string; interrupted: boolean };
export type LanguageSwitch = { type: "language"; from: string; to: string };
type MessageRow = Turn & { event: string | null; seq: number; request_id: string; interrupted: number; actions: string; created_ms: number };
type Owner = { user: string; space: string };

const SELECT = `SELECT c.*,(SELECT substr(m.text,1,60) FROM conversation_messages m
  WHERE m.conversation_id=c.id AND m.role='user' ORDER BY m.seq LIMIT 1) AS title FROM conversations c`;
const LIVE_CALL = "SELECT 1 FROM voice_sessions WHERE conversation_id=? AND state IN ('pending','active') AND lease_expires_ms>?";
// A message that is already saved is a retry, and a retry is never refused.
const OVER_LIMIT = `SELECT 1 FROM voice_rate_limits WHERE bucket=? AND window=? AND count>=${MESSAGES_PER_MINUTE}
  AND NOT EXISTS (SELECT 1 FROM conversation_messages WHERE conversation_id=? AND request_id=?)`;
const limitWindow = (user: string, now: number) => ["chat-send:" + user, Math.floor(now / MINUTE_MS)];

export const conversationView = (c: Conversation) => ({
  id: c.id,
  language: c.language,
  title: c.title,
  createdAt: c.created_ms,
  lastActiveAt: c.last_active_ms,
  expiresAt: c.expires_ms,
});

export async function signedOut(db: DatabaseAdapter, user: string, session: string) {
  return !!(await db.queryOne("SELECT 1 FROM reminder_revoked_sessions WHERE user_id=? AND session_id=?", [user, session]));
}

export function findConversation(db: DatabaseAdapter, id: string, o: Owner, now: number) {
  return db.queryOne<Conversation>(`${SELECT} WHERE c.id=? AND c.user_id=? AND c.space_id=? AND c.expires_ms>?`, [id, o.user, o.space, now]);
}

export async function createConversation(db: DatabaseAdapter, o: Owner, requestId: string, language: string, now: number, retentionMs: number) {
  await db.execute(
    `INSERT INTO conversations(id,user_id,space_id,request_id,language,created_ms,last_active_ms,expires_ms)
     SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id=?)
     ON CONFLICT(user_id,space_id,request_id) DO NOTHING`,
    ["cc_" + randomToken(18), o.user, o.space, requestId, language, now, now, now + retentionMs, o.user],
  );
  return db.queryOne<Conversation>(
    `${SELECT} WHERE c.user_id=? AND c.space_id=? AND c.request_id=? AND c.expires_ms>?`,
    [o.user, o.space, requestId, now],
  );
}

export function listConversations(db: DatabaseAdapter, o: Owner, now: number) {
  return db.query<Conversation>(
    `${SELECT} WHERE c.user_id=? AND c.space_id=? AND c.expires_ms>? AND c.next_seq>1 ORDER BY c.last_active_ms DESC,c.id LIMIT 50`,
    [o.user, o.space, now],
  );
}

export async function listMessages(db: DatabaseAdapter, id: string, before: number, limit: number) {
  const rows = await db.query<MessageRow>(
    "SELECT * FROM conversation_messages WHERE conversation_id=? AND seq<? ORDER BY seq DESC LIMIT ?",
    [id, before, limit + 1],
  );
  return {
    messages: rows.slice(0, limit).reverse().map((m) => ({
      seq: m.seq,
      requestId: m.request_id,
      role: m.role,
      channel: m.channel,
      text: m.text,
      interrupted: !!m.interrupted,
      actions: JSON.parse(m.actions) as unknown[],
      createdAt: m.created_ms,
      ...(m.event && { event: JSON.parse(m.event) as LanguageSwitch }),
    })),
    hasMore: rows.length > limit,
  };
}

export function messagesFor(db: DatabaseAdapter, id: string, requestId: string) {
  return db.query<MessageRow>("SELECT * FROM conversation_messages WHERE conversation_id=? AND request_id=?", [id, requestId]);
}

export async function recentTurns(db: DatabaseAdapter, id: string, current?: { requestId: string; text: string }): Promise<Turn[]> {
  const rows = await db.query<Turn>(
    "SELECT role,channel,text FROM conversation_messages WHERE conversation_id=? AND request_id<>? AND text<>'' ORDER BY seq DESC LIMIT ?",
    [id, current?.requestId ?? "", MAX_TURNS],
  );
  const turns: Turn[] = current ? [{ role: "user", channel: "chat", text: current.text }] : [];
  let chars = current?.text.length ?? 0;
  for (const row of rows) {
    chars += row.text.length;
    if (turns.length === MAX_TURNS || chars > MAX_TURN_CHARS) break;
    turns.unshift(row);
  }
  return turns;
}

export async function callActive(db: DatabaseAdapter, id: string, now: number) {
  return !!(await db.queryOne(LIVE_CALL, [id, now]));
}

export async function overLimit(db: DatabaseAdapter, user: string, id: string, requestId: string, now: number) {
  return !!(await db.queryOne(OVER_LIMIT, [...limitWindow(user, now), id, requestId]));
}

export async function lockReply(
  db: DatabaseAdapter,
  id: string,
  m: { userId: string; requestId: string; attempt: string; text: string; language: string; consentVersion: string },
  now: number,
  retentionMs: number,
) {
  const [locked, , , , switched] = await db.batch([
    {
      sql: `UPDATE conversations SET reply_request_id=?,reply_attempt=?,reply_expires_ms=?,consent_version=?
            WHERE id=? AND reply_expires_ms<=? AND expires_ms>?
              AND NOT EXISTS (${LIVE_CALL})
              AND NOT EXISTS (${OVER_LIMIT})
              AND NOT EXISTS (SELECT 1 FROM conversation_messages WHERE conversation_id=? AND request_id=? AND (role='assistant' OR text<>?))`,
      params: [m.requestId, m.attempt, now + REPLY_TTL_MS, m.consentVersion, id, now, now, id, now, ...limitWindow(m.userId, now), id, m.requestId, id, m.requestId, m.text],
    },
    {
      sql: `INSERT INTO conversation_messages(conversation_id,seq,request_id,role,channel,text,created_ms)
            SELECT id,next_seq,?,'user','chat',?,? FROM conversations WHERE id=? AND reply_attempt=?
            ON CONFLICT(conversation_id,request_id,role) DO NOTHING`,
      params: [m.requestId, m.text, now, id, m.attempt],
    },
    {
      sql: "UPDATE conversations SET next_seq=next_seq+1,last_active_ms=?,expires_ms=? WHERE id=? AND changes()>0",
      params: [now, now + retentionMs, id],
    },
    {
      // Only a newly saved message counts, so waiting for a busy conversation is free.
      sql: `INSERT INTO voice_rate_limits(bucket,window,count) SELECT ?,?,1 WHERE changes()>0
            ON CONFLICT(bucket,window) DO UPDATE SET count=count+1`,
      params: limitWindow(m.userId, now),
    },
    {
      // A retry can change language again, so it compares with the language before this message.
      sql: `UPDATE conversation_messages AS m
            SET event=CASE WHEN COALESCE(json_extract(m.event,'$.from'),c.language)<>?
              THEN json_object('type','language','from',COALESCE(json_extract(m.event,'$.from'),c.language),'to',?) END
            FROM conversations c
            WHERE c.id=? AND c.reply_attempt=? AND c.language<>?
              AND m.conversation_id=c.id AND m.request_id=? AND m.role='user' AND m.seq>1
            RETURNING event`,
      params: [m.language, m.language, id, m.attempt, m.language, m.requestId],
    },
    { sql: "UPDATE conversations SET language=? WHERE id=? AND reply_attempt=?", params: [m.language, id, m.attempt] },
    { sql: "DELETE FROM voice_rate_limits WHERE bucket=? AND window<?", params: limitWindow(m.userId, now) },
  ]);
  if (locked.changes !== 1) return null;
  const event = (switched.rows[0] as { event: string | null } | undefined)?.event;
  return { switched: event ? (JSON.parse(event) as LanguageSwitch) : null };
}

const RELEASE = "UPDATE conversations SET reply_expires_ms=0 WHERE id=? AND reply_attempt=? AND reply_expires_ms>?";

export async function releaseReply(db: DatabaseAdapter, id: string, attempt: string, now: number) {
  await db.execute(RELEASE, [id, attempt, now]);
}

const usageRows = (id: string, requestId: string, usage: Usage[], now: number) =>
  usage.map((u) => ({
    sql: `INSERT INTO chat_usage(request_id,conversation_id,provider,model,input_tokens,output_tokens,outcome,created_ms)
          SELECT ?,?,?,?,?,?,?,? WHERE changes()>0`,
    params: [requestId, id, u.provider, u.model, u.inputTokens, u.outputTokens, u.outcome, now],
  }));

export async function failReply(db: DatabaseAdapter, id: string, requestId: string, attempt: string, usage: Usage[], now: number) {
  const [released] = await db.batch([{ sql: RELEASE, params: [id, attempt, now] }, ...usageRows(id, requestId, usage, now)]);
  return released.changes === 1;
}

export async function saveReply(
  db: DatabaseAdapter,
  id: string,
  r: { requestId: string; attempt: string; text: string; actions: unknown[]; usage: Usage[] },
  now: number,
  retentionMs: number,
) {
  const [saved] = await db.batch([
    {
      sql: `INSERT INTO conversation_messages(conversation_id,seq,request_id,role,channel,text,actions,created_ms)
            SELECT id,next_seq,?,'assistant','chat',?,?,? FROM conversations
            WHERE id=? AND reply_attempt=? AND reply_expires_ms>? AND expires_ms>?
            ON CONFLICT(conversation_id,request_id,role) DO NOTHING RETURNING seq`,
      params: [r.requestId, r.text, JSON.stringify(r.actions), now, id, r.attempt, now, now],
    },
    {
      sql: "UPDATE conversations SET next_seq=next_seq+1,reply_expires_ms=0,last_active_ms=?,expires_ms=? WHERE id=? AND changes()>0",
      params: [now, now + retentionMs, id],
    },
    ...usageRows(id, r.requestId, r.usage, now),
  ]);
  return (saved.rows[0] as { seq: number } | undefined)?.seq ?? null;
}

export async function findOffer(db: DatabaseAdapter, id: string, offerId: string) {
  const row = await db.queryOne<{ offer: string }>(
    `SELECT json_extract(j.value,'$.offer') AS offer FROM conversation_messages m,json_each(m.actions) j
     WHERE m.conversation_id=? AND m.role='assistant' AND m.channel='chat' AND json_extract(j.value,'$.offer.id')=? LIMIT 1`,
    [id, offerId],
  );
  return row ? (JSON.parse(row.offer) as ChatOffer) : null;
}

export async function deleteConversations(db: DatabaseAdapter, o: Owner, id?: string) {
  const where = `user_id=? AND space_id=?${id ? " AND id=?" : ""}`;
  const params = [o.user, o.space, ...(id ? [id] : [])];
  const [, deleted] = await db.batch([
    { sql: `DELETE FROM conversation_messages WHERE conversation_id IN (SELECT id FROM conversations WHERE ${where})`, params },
    { sql: `DELETE FROM conversations WHERE ${where}`, params },
  ]);
  return deleted.changes;
}

export async function expireConversations(db: DatabaseAdapter, now: number) {
  await db.batch([
    { sql: "DELETE FROM conversation_messages WHERE conversation_id IN (SELECT id FROM conversations WHERE expires_ms<=?)", params: [now] },
    { sql: "DELETE FROM conversations WHERE expires_ms<=?", params: [now] },
  ]);
}

export async function saveVoiceTurns(
  db: DatabaseAdapter,
  s: { id: string; generation: number; worker_id: string; conversation_id: string },
  turns: VoiceTurn[],
  now: number,
  retentionMs: number,
) {
  const open = `SELECT c.id,c.next_seq FROM conversations c JOIN voice_sessions v
    ON v.conversation_id=c.id AND v.user_id=c.user_id AND v.space_id=c.space_id
    WHERE c.id=? AND c.expires_ms>? AND v.id=? AND v.generation=? AND v.worker_id=? AND v.save_text=1
      AND v.state IN ('active','released','ended') AND v.lease_expires_ms>?`;
  const guard = [s.conversation_id, now, s.id, s.generation, s.worker_id, now - LATE_VOICE_MS];
  const results = await db.batch([
    ...turns.flatMap((t) => [
      {
        sql: `INSERT INTO conversation_messages(conversation_id,seq,request_id,role,channel,text,interrupted,created_ms)
              SELECT o.id,o.next_seq,?,?,'voice',?,?,? FROM (${open}) o WHERE true
              ON CONFLICT(conversation_id,request_id,role) DO NOTHING`,
        params: [`${s.id}:${t.key}`, t.role, t.text, t.interrupted ? 1 : 0, now, ...guard],
      },
      {
        sql: "UPDATE conversations SET next_seq=next_seq+1,last_active_ms=?,expires_ms=? WHERE id=? AND changes()>0",
        params: [now, now + retentionMs, s.conversation_id],
      },
    ]),
    { sql: open, params: guard },
  ]);
  return results[results.length - 1].rows.length > 0;
}
