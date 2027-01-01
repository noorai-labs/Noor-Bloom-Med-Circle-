import type { DatabaseAdapter } from "../db/types";
import type { RateCard, RateStage, RouteConfig } from "./policy";
import type {
  AdmitInput,
  BookingResult,
  Capacity,
  Offer,
  ReserveInput,
  ReserveOutcome,
  SettleInput,
  VoiceRepository,
  VoiceSession,
  WorkerHeartbeat,
} from "./repository";

const NOW = "CAST(unixepoch('subsec')*1000 AS INTEGER)";
const LIVE = "state IN ('pending','active') AND lease_expires_ms > t.n";
const NO_CAP = 1_000_000_000;

function capacityGuard(cap: Capacity, providers: { asr: string; llm: string; tts: string }) {
  const p = (name: string) => cap.providerCaps[name] ?? NO_CAP;
  return {
    sql: `(SELECT COUNT(*) FROM voice_sessions WHERE ${LIVE}) < ?
      AND EXISTS (SELECT 1 FROM voice_workers w WHERE w.id=? AND w.state='ready'
        AND w.last_seen_ms > t.n - ?
        AND (SELECT COUNT(*) FROM voice_sessions s WHERE s.worker_id=w.id AND s.state IN ('pending','active') AND s.lease_expires_ms > t.n) < w.max_calls)
      AND (SELECT COUNT(*) FROM voice_sessions WHERE ${LIVE} AND asr_provider=?) < ?
      AND (SELECT COUNT(*) FROM voice_sessions WHERE ${LIVE} AND llm_provider=?) < ?
      AND (SELECT COUNT(*) FROM voice_sessions WHERE ${LIVE} AND tts_provider=?) < ?`,
    params: [
      cap.sessionCap,
      cap.heartbeatStaleMs,
      providers.asr,
      p(providers.asr),
      providers.llm,
      p(providers.llm),
      providers.tts,
      p(providers.tts),
    ],
  };
}

export class D1VoiceRepository implements VoiceRepository {
  constructor(private db: DatabaseAdapter) {}

  async now() {
    return (await this.db.queryOne<{ n: number }>(`SELECT ${NOW} AS n`))!.n;
  }

  async activeRoute() {
    const row = await this.db.queryOne<{ version: number; config: string }>(
      "SELECT version,config FROM voice_route_versions WHERE status='active'",
    );
    return row ? { version: row.version, config: JSON.parse(row.config) as RouteConfig } : null;
  }

  async routeVersion(version: number) {
    const row = await this.db.queryOne<{ config: string }>("SELECT config FROM voice_route_versions WHERE version=?", [version]);
    return row ? (JSON.parse(row.config) as RouteConfig) : null;
  }

  async publishRoute(config: RouteConfig, by: string, rollbackOf: number | null) {
    const [, inserted] = await this.db.batch([
      { sql: "UPDATE voice_route_versions SET status='superseded' WHERE status='active'", params: [] },
      {
        sql: `INSERT INTO voice_route_versions(version,config,status,created_by,created_ms,rollback_of)
              SELECT COALESCE(MAX(version),0)+1,?,'active',?,${NOW},? FROM voice_route_versions RETURNING version`,
        params: [JSON.stringify(config), by, rollbackOf],
      },
    ]);
    return (inserted.rows[0] as { version: number }).version;
  }

  async currentPriceVersion() {
    const row = await this.db.queryOne<{ v: number | null }>(
      `SELECT MAX(price_version) AS v FROM voice_rate_cards WHERE effective_from_ms <= ${NOW}`,
    );
    return row?.v ?? null;
  }

  async rateCard(priceVersion: number, provider: string, stage: RateStage, model: string) {
    return this.db.queryOne<RateCard>(
      "SELECT unit_block,price_micros,minimum_units,currency FROM voice_rate_cards WHERE price_version=? AND provider=? AND stage=? AND model=? AND region=''",
      [priceVersion, provider, stage, model],
    );
  }

  async heartbeat(b: WorkerHeartbeat) {
    await this.db.execute(
      `INSERT INTO voice_workers(id,state,max_calls,active_calls,p95_first_audio_ms,cpu_pct,queue_pressure,build,last_seen_ms)
       VALUES (?,?,?,?,?,?,?,?,${NOW})
       ON CONFLICT(id) DO UPDATE SET state=excluded.state,max_calls=excluded.max_calls,active_calls=excluded.active_calls,
         p95_first_audio_ms=excluded.p95_first_audio_ms,cpu_pct=excluded.cpu_pct,queue_pressure=excluded.queue_pressure,
         build=excluded.build,last_seen_ms=excluded.last_seen_ms`,
      [b.id, b.state, b.maxCalls, b.activeCalls, b.p95FirstAudioMs, b.cpuPct, b.queuePressure, b.build],
    );
  }

  /** The pending call of startingUser does not count, because admit replaces it. */
  async pickWorker(cap: Capacity, startingUser = "") {
    const row = await this.db.queryOne<{ id: string }>(
      `SELECT w.id FROM voice_workers w, (SELECT ${NOW} AS n) t
       WHERE w.state='ready' AND w.last_seen_ms > t.n - ?
       ORDER BY w.max_calls - (SELECT COUNT(*) FROM voice_sessions s WHERE s.worker_id=w.id AND s.state IN ('pending','active') AND s.lease_expires_ms > t.n
         AND NOT (s.user_id=? AND s.state='pending')) DESC,
         COALESCE(w.p95_first_audio_ms, 0) ASC, w.id
       LIMIT 1`,
      [cap.heartbeatStaleMs, startingUser],
    );
    return row?.id ?? null;
  }

  getSession(id: string) {
    return this.db.queryOne<VoiceSession>("SELECT * FROM voice_sessions WHERE id=?", [id]);
  }

  sessionByRequest(userId: string, requestId: string) {
    return this.db.queryOne<VoiceSession>("SELECT * FROM voice_sessions WHERE user_id=? AND request_id=?", [userId, requestId]);
  }

  async hasLiveCall(userId: string) {
    return !!(await this.db.queryOne(
      `SELECT 1 FROM voice_sessions WHERE user_id=? AND state IN ('pending','active') AND lease_expires_ms > ${NOW} LIMIT 1`,
      [userId],
    ));
  }

  async admit(i: AdmitInput, cap: Capacity) {
    const guard = capacityGuard(cap, i.providers);
    const [, inserted] = await this.db.batch([
      {
        sql: `UPDATE voice_sessions SET state='ended', grant_hash=NULL, lease_expires_ms=${NOW}, end_reason='replaced'
              WHERE user_id=? AND state='pending' AND request_id<>?`,
        params: [i.userId, i.requestId],
      },
      {
        sql: `INSERT INTO voice_sessions(id,user_id,auth_session_id,space_id,language,consent_version,request_id,worker_id,
                generation,state,lease_expires_ms,deadline_ms,created_ms,route_version,price_version,asr_provider,llm_provider,tts_provider,
                conversation_id,save_text,text_consent_version,tts_voice)
              SELECT ?,?,?,?,?,?,?,?,1,'pending',t.n+?,t.n+?,t.n,?,?,?,?,?,?,?,?,?
              FROM (SELECT ${NOW} AS n) t
              WHERE ${guard.sql}
                AND NOT EXISTS (SELECT 1 FROM voice_sessions WHERE user_id=? AND ${LIVE})
                AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id=?)
              ON CONFLICT(user_id,request_id) DO NOTHING`,
        params: [
          i.id, i.userId, i.authSessionId, i.spaceId, i.language, i.consentVersion, i.requestId, i.workerId,
          i.ticketTtlMs, i.maxSessionMs, i.routeVersion, i.priceVersion, i.providers.asr, i.providers.llm, i.providers.tts,
          i.conversationId, i.conversationId ? 1 : 0, i.textConsentVersion, i.ttsVoice,
          guard.params[0], i.workerId, ...guard.params.slice(1), i.userId, i.userId,
        ],
      },
      {
        sql: "INSERT INTO voice_budgets(session_id,currency,cap_micros) SELECT ?,?,? WHERE changes()>0",
        params: [i.id, i.currency, i.budgetMicros],
      },
      {
        sql: "DELETE FROM voice_tickets WHERE session_id IN (SELECT id FROM voice_sessions WHERE user_id=? AND end_reason='replaced')",
        params: [i.userId],
      },
    ]);
    return inserted.changes === 1;
  }

  async takeOver(id: string, userId: string, fromGeneration: number, workerId: string, ticketTtlMs: number, resumeWindowMs: number, cap: Capacity) {
    const s = await this.getSession(id);
    if (!s) return false;
    const guard = capacityGuard(cap, { asr: s.asr_provider, llm: s.llm_provider, tts: s.tts_provider });
    const r = await this.db.execute(
      `UPDATE voice_sessions SET generation=generation+1, worker_id=?, state='pending', grant_hash=NULL,
         lease_expires_ms=MIN(t.n+?, deadline_ms)
       FROM (SELECT ${NOW} AS n) t
       WHERE voice_sessions.id=? AND user_id=? AND generation=?
         AND state IN ('pending','active','released')
         AND lease_expires_ms <= t.n AND lease_expires_ms > t.n - ?
         AND deadline_ms > t.n
         AND NOT EXISTS (SELECT 1 FROM voice_sessions WHERE user_id=? AND ${LIVE})
         AND ${guard.sql}`,
      [workerId, ticketTtlMs, id, userId, fromGeneration, resumeWindowMs, userId, guard.params[0], workerId, ...guard.params.slice(1)],
    );
    return r.changes === 1;
  }

  async issueTicket(sessionId: string, generation: number, nonce: string, ttlMs: number) {
    const row = await this.db.queryOne<{ expires_ms: number }>(
      `INSERT INTO voice_tickets(nonce,session_id,generation,expires_ms)
       SELECT ?,?,?,MIN(${NOW}+?, deadline_ms) FROM voice_sessions WHERE id=? AND generation=?
       RETURNING expires_ms`,
      [nonce, sessionId, generation, ttlMs, sessionId, generation],
    );
    if (!row) throw new Error("Session changed while issuing a ticket.");
    return row.expires_ms;
  }

  async redeem(nonce: string, sessionId: string, generation: number, workerId: string, grantHash: string, leaseTtlMs: number) {
    const [, activated] = await this.db.batch([
      {
        sql: `UPDATE voice_tickets SET consumed_ms=${NOW}
              WHERE nonce=? AND session_id=? AND generation=? AND consumed_ms IS NULL AND expires_ms > ${NOW}`,
        params: [nonce, sessionId, generation],
      },
      {
        sql: `UPDATE voice_sessions SET state='active', grant_hash=?, lease_expires_ms=MIN(${NOW}+?, deadline_ms)
              WHERE id=? AND generation=? AND worker_id=? AND state='pending' AND deadline_ms > ${NOW} AND changes()>0`,
        params: [grantHash, leaseTtlMs, sessionId, generation, workerId],
      },
    ]);
    return activated.changes === 1;
  }

  renewLease(id: string, generation: number, workerId: string, leaseTtlMs: number) {
    return this.db.queryOne<{ lease_expires_ms: number; deadline_ms: number }>(
      `UPDATE voice_sessions SET lease_expires_ms=MIN(${NOW}+?, deadline_ms)
       WHERE id=? AND generation=? AND worker_id=? AND state='active'
         AND lease_expires_ms > ${NOW} AND deadline_ms > ${NOW}
       RETURNING lease_expires_ms, deadline_ms`,
      [leaseTtlMs, id, generation, workerId],
    );
  }

  async release(id: string, generation: number, workerId: string) {
    const r = await this.db.execute(
      `UPDATE voice_sessions SET state='released', grant_hash=NULL, lease_expires_ms=${NOW}
       WHERE id=? AND generation=? AND worker_id=? AND state='active'`,
      [id, generation, workerId],
    );
    return r.changes === 1;
  }

  async end(id: string, by: { workerId: string; generation: number } | { userId: string }, reason: string, revoke: boolean) {
    const owner = "workerId" in by ? "worker_id=? AND generation=?" : "user_id=?";
    const params = "workerId" in by ? [by.workerId, by.generation] : [by.userId];
    const [ended] = await this.db.batch([
      {
        sql: `UPDATE voice_sessions SET state=?, grant_hash=NULL, lease_expires_ms=${NOW}, end_reason=?
              WHERE id=? AND ${owner} AND state NOT IN ('ended','revoked')`,
        params: [revoke ? "revoked" : "ended", reason.slice(0, 40), id, ...params],
      },
      { sql: "UPDATE voice_offers SET state='invalidated' WHERE session_id=? AND state='open'", params: [id] },
      { sql: "DELETE FROM voice_tickets WHERE session_id=?", params: [id] },
    ]);
    return ended.changes === 1;
  }

  async stopSavingText(id: string, userId: string) {
    const r = await this.db.execute("UPDATE voice_sessions SET save_text=0 WHERE id=? AND user_id=?", [id, userId]);
    return r.changes === 1;
  }

  async checkpoint(id: string, generation: number, workerId: string, seq: number) {
    const r = await this.db.execute(
      `UPDATE voice_sessions SET checkpoint_seq=?
       WHERE id=? AND generation=? AND worker_id=? AND state='active' AND lease_expires_ms > ${NOW} AND checkpoint_seq < ?`,
      [seq, id, generation, workerId, seq],
    );
    return r.changes === 1;
  }

  async reserve(i: ReserveInput): Promise<ReserveOutcome> {
    const [inserted] = await this.db.batch([
      {
        sql: `INSERT INTO voice_reservations(attempt_id,session_id,generation,turn,stage,provider,model,amount_micros,day,currency,retry,fallback,state,created_ms)
              SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'reserved',t.n FROM (SELECT ${NOW} AS n) t
              WHERE EXISTS (SELECT 1 FROM voice_sessions s WHERE s.id=? AND s.generation=? AND s.worker_id=? AND s.state='active' AND s.lease_expires_ms > t.n)
                AND (SELECT settled_micros+reserved_micros+? <= cap_micros FROM voice_budgets b WHERE b.session_id=? AND b.currency=?)
                AND COALESCE((SELECT settled_micros+reserved_micros FROM voice_daily_spend WHERE day=? AND currency=?),0)+? <= ?
              ON CONFLICT(attempt_id) DO NOTHING`,
        params: [
          i.attemptId, i.sessionId, i.generation, i.turn, i.stage, i.provider, i.model, i.amountMicros, i.day, i.currency,
          i.retry ? 1 : 0, i.fallback ? 1 : 0,
          i.sessionId, i.generation, i.workerId,
          i.amountMicros, i.sessionId, i.currency,
          i.day, i.currency, i.amountMicros, i.dailyCapMicros,
        ],
      },
      {
        sql: "UPDATE voice_budgets SET reserved_micros=reserved_micros+? WHERE session_id=? AND changes()>0",
        params: [i.amountMicros, i.sessionId],
      },
      {
        sql: `INSERT INTO voice_daily_spend(day,currency,reserved_micros) SELECT ?,?,? WHERE changes()>0
              ON CONFLICT(day,currency) DO UPDATE SET reserved_micros=reserved_micros+excluded.reserved_micros`,
        params: [i.day, i.currency, i.amountMicros],
      },
    ]);
    if (inserted.changes === 1) return { ok: true, replay: false };
    const existing = await this.db.queryOne<{ session_id: string }>(
      "SELECT session_id FROM voice_reservations WHERE attempt_id=?",
      [i.attemptId],
    );
    if (existing) return existing.session_id === i.sessionId ? { ok: true, replay: true } : { ok: false, reason: "session" };
    const live = await this.db.queryOne(
      `SELECT 1 FROM voice_sessions WHERE id=? AND generation=? AND worker_id=? AND state='active' AND lease_expires_ms > ${NOW}`,
      [i.sessionId, i.generation, i.workerId],
    );
    return { ok: false, reason: live ? "budget" : "session" };
  }

  async settle(i: SettleInput) {
    const [closed] = await this.db.batch([
      {
        sql: "UPDATE voice_reservations SET state=? WHERE attempt_id=? AND session_id=? AND state='reserved'",
        params: [i.amountMicros === 0 && i.outcome === "failed" ? "released" : "settled", i.attemptId, i.sessionId],
      },
      {
        sql: `INSERT INTO voice_usage_events(attempt_id,session_id,generation,turn,stage,provider,model,units,price_version,amount_micros,currency,outcome,retry,fallback,day,created_ms)
              SELECT attempt_id,session_id,generation,turn,stage,provider,model,?,?,?,currency,?,retry,fallback,day,${NOW}
              FROM voice_reservations WHERE attempt_id=? AND changes()>0`,
        params: [i.units, i.priceVersion, i.amountMicros, i.outcome, i.attemptId],
      },
      {
        sql: `UPDATE voice_budgets SET
                reserved_micros=reserved_micros-(SELECT amount_micros FROM voice_reservations WHERE attempt_id=?),
                settled_micros=settled_micros+?
              WHERE session_id=? AND changes()>0`,
        params: [i.attemptId, i.amountMicros, i.sessionId],
      },
      {
        sql: `UPDATE voice_daily_spend SET
                reserved_micros=reserved_micros-(SELECT amount_micros FROM voice_reservations WHERE attempt_id=?),
                settled_micros=settled_micros+?
              WHERE (day,currency)=(SELECT day,currency FROM voice_reservations WHERE attempt_id=?) AND changes()>0`,
        params: [i.attemptId, i.amountMicros, i.attemptId],
      },
    ]);
    if (closed.changes === 1) return "settled" as const;
    const known = await this.db.queryOne("SELECT 1 FROM voice_reservations WHERE attempt_id=? AND session_id=?", [i.attemptId, i.sessionId]);
    return known ? ("already" as const) : ("unknown" as const);
  }

  staleReservations(olderThanMs: number, limit: number) {
    return this.db.query<{ attempt_id: string; session_id: string; amount_micros: number; price_version: number }>(
      `SELECT r.attempt_id,r.session_id,r.amount_micros,s.price_version
       FROM voice_reservations r JOIN voice_sessions s ON s.id=r.session_id
       WHERE r.state='reserved' AND r.created_ms < ${NOW}-?
         AND (s.state IN ('ended','revoked') OR s.lease_expires_ms < ${NOW}-?)
       LIMIT ?`,
      [olderThanMs, olderThanMs, limit],
    );
  }

  async createOffer(o: Omit<Offer, "state">, workerId: string) {
    const [, inserted] = await this.db.batch([
      {
        sql: `UPDATE voice_offers SET state='invalidated' WHERE session_id=? AND state='open'
              AND EXISTS (SELECT 1 FROM voice_sessions WHERE id=? AND generation=? AND worker_id=? AND state='active')`,
        params: [o.session_id, o.session_id, o.generation, workerId],
      },
      {
        sql: `INSERT INTO voice_offers(id,session_id,generation,space_id,provider_id,provider_kind,provider_name,service,date,time,time_zone,fee_minor,currency,payload_hash,state,expires_ms,created_ms)
              SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,${NOW}
              WHERE EXISTS (SELECT 1 FROM voice_sessions WHERE id=? AND generation=? AND worker_id=? AND state='active' AND lease_expires_ms > ${NOW})`,
        params: [
          o.id, o.session_id, o.generation, o.space_id, o.provider_id, o.provider_kind, o.provider_name, o.service, o.date, o.time,
          o.time_zone, o.fee_minor, o.currency, o.payload_hash, o.expires_ms,
          o.session_id, o.generation, workerId,
        ],
      },
    ]);
    return inserted.changes === 1;
  }

  getOffer(id: string, sessionId: string) {
    return this.db.queryOne<Offer>("SELECT * FROM voice_offers WHERE id=? AND session_id=?", [id, sessionId]);
  }

  bookingResult(operationId: string) {
    return this.db.queryOne<BookingResult>(
      "SELECT operation_id,offer_id,payload_hash,visit_id,status FROM voice_booking_results WHERE operation_id=?",
      [operationId],
    );
  }

  async recordBooking(r: BookingResult, sessionId: string) {
    await this.db.batch([
      { sql: "UPDATE voice_offers SET state='consumed' WHERE id=? AND session_id=?", params: [r.offer_id, sessionId] },
      {
        sql: `INSERT INTO voice_booking_results(operation_id,session_id,offer_id,payload_hash,visit_id,status,created_ms)
              VALUES (?,?,?,?,?,?,${NOW}) ON CONFLICT(operation_id) DO NOTHING`,
        params: [r.operation_id, sessionId, r.offer_id, r.payload_hash, r.visit_id, r.status],
      },
    ]);
  }

  getReservation(attemptId: string) {
    return this.db.queryOne<{ session_id: string; stage: RateStage; provider: string; model: string; state: string }>(
      "SELECT session_id,stage,provider,model,state FROM voice_reservations WHERE attempt_id=?",
      [attemptId],
    );
  }

  async insertRateCards(cards: Parameters<VoiceRepository["insertRateCards"]>[0]) {
    await this.db.batch(
      cards.map((c) => ({
        sql: `INSERT INTO voice_rate_cards(price_version,provider,stage,model,unit,unit_block,price_micros,minimum_units,currency,region,effective_from_ms)
              VALUES (?,?,?,?,?,?,?,?,?,'',?)`,
        params: [c.price_version, c.provider, c.stage, c.model, c.unit, c.unit_block, c.price_micros, c.minimum_units, c.currency, c.effective_from_ms],
      })),
    );
  }

  bookableProviders(today: string, providerId?: string, doctorSpecialty?: string) {
    return this.db.query<{ user_id: string; kind: "Doctor" | "Nurse"; details: string; schedule: string | null }>(
      `SELECT v.user_id,v.kind,v.details,a.schedule
       FROM verification_applications v LEFT JOIN doctor_availability a ON a.user_id=v.user_id
       WHERE v.status='Approved' AND v.valid_until > ? AND v.kind IN ('Doctor','Nurse')
         ${providerId ? "AND v.user_id=?" : ""}
         ${doctorSpecialty ? "AND v.kind='Doctor' AND lower(trim(json_extract(CASE WHEN json_valid(v.details) THEN v.details ELSE '{}' END, '$.specialty')))=?" : ""}
       ORDER BY v.updated_at DESC, v.id ${doctorSpecialty ? "" : "LIMIT 50"}`,
      [today, ...(providerId ? [providerId] : []), ...(doctorSpecialty ? [doctorSpecialty] : [])],
    );
  }

  takenSlots(providerIds: string[], from: string, to: string) {
    if (!providerIds.length) return Promise.resolve([]);
    return this.db.query<{ provider_id: string; date: string; time: string }>(
      `SELECT provider_id,date,time FROM appointment_slots
       WHERE provider_id IN (${providerIds.map(() => "?").join(",")}) AND date BETWEEN ? AND ?
         AND status IN ('Requested','Confirmed','In Progress')`,
      [...providerIds, from, to],
    );
  }

  async metrics(day: string) {
    const [usage, sessions, workers] = await Promise.all([
      this.db.query(
        `SELECT provider,stage,outcome,COUNT(*) AS attempts,SUM(units) AS units,SUM(amount_micros) AS amount_micros,
           SUM(retry) AS retries,SUM(fallback) AS fallbacks,currency
         FROM voice_usage_events WHERE day=? GROUP BY provider,stage,outcome,currency`,
        [day],
      ),
      this.db.query(
        `SELECT state,COUNT(*) AS sessions FROM voice_sessions WHERE created_ms > ${NOW}-86400000 GROUP BY state`,
      ),
      this.db.query(
        `SELECT id,state,max_calls,active_calls,p95_first_audio_ms,cpu_pct,queue_pressure,(${NOW}-last_seen_ms) AS silent_ms FROM voice_workers`,
      ),
    ]);
    const spend = await this.db.query("SELECT currency,reserved_micros,settled_micros FROM voice_daily_spend WHERE day=?", [day]);
    return { day, usage, sessions, workers, spend };
  }
}
