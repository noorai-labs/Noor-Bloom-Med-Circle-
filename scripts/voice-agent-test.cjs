const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");

const root = path.resolve(__dirname, "..");
const issuer = "https://voice-agent-test.clerk.accounts.dev";
const clerk = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const ticketKeys = crypto.generateKeyPairSync("ed25519");
const WORKER_SECRET = "w".repeat(40);
const OTHER_SECRET = "o".repeat(40);

function jwt(user, sid = "sess_a") {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = enc({ alg: "RS256", typ: "JWT", kid: "k" }) + "." + enc({ sub: user, sid, iss: issuer, iat: now, nbf: now - 5, exp: now + 600 });
  return body + "." + crypto.sign("RSA-SHA256", Buffer.from(body), clerk.privateKey).toString("base64url");
}

function makeMf(bindings = {}) {
  return new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "bloom-voice-agent-test",
          modules: true,
          scriptPath: path.join(root, "backend/backend-build/worker.js"),
          compatibilityDate: "2026-10-11",
          compatibilityFlags: ["nodejs_compat"],
          d1Databases: { DB: "voice-agent-" + crypto.randomUUID() },
          durableObjects: { REMINDERS: { className: "MedicineReminderScheduler", useSQLite: true } },
          r2Buckets: ["FILES"],
          outboundService: () => assert.fail("No outbound calls expected"),
          bindings: {
            CLERK_JWT_KEY: clerk.publicKey.export({ type: "spki", format: "pem" }),
            CLERK_ISSUER: issuer,
            ALLOWED_ORIGINS: "",
            AUTHORIZED_PARTIES: "",
            VOICE_TICKET_PRIVATE_KEY: ticketKeys.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
            VOICE_WORKER_SECRETS: JSON.stringify({ "mum-1": [WORKER_SECRET], "mum-2": [OTHER_SECRET] }),
            VOICE_PUBLIC_URL: "wss://voice.test",
            TURN_URLS: "turn:turn.test:3478?transport=udp",
            TURN_SHARED_SECRET: "turn-secret-for-tests",
            VOICE_OPERATOR_USER_IDS: "op_1",
            VOICE_ALLOW_MOCK_PROVIDERS: "true",
            VOICE_SESSION_CAP: "3",
            VOICE_SESSION_BUDGET_MICROS: "100",
            VOICE_DAILY_BUDGET_MICROS: "1000",
            VOICE_LEASE_TTL_MS: "20000",
            ...bindings,
          },
        },
      ],
    }),
  );
}

async function setup(mf) {
  const db = await mf.getD1Database("DB");
  for (const f of fs.readdirSync(path.join(root, "backend/migrations")).filter((f) => f.endsWith(".sql")).sort())
    await db.exec(fs.readFileSync(path.join(root, "backend/migrations", f), "utf8").replace(/--.*$/gm, "").replace(/\s*\n\s*/g, " "));
  const state = JSON.stringify({
    profile: { name: "Synthetic Patient", address: "1 Test Lane", consent: true },
    visits: [], medicines: [], records: [], consultations: [], activities: [], approved: [], sos: false,
  });
  await db.batch([
    db.prepare("INSERT INTO care_spaces(id,state,revision) VALUES ('personal_pat_1',?,0)").bind(state),
    db.prepare("INSERT INTO memberships(user_id,space_id,role) VALUES ('pat_1','personal_pat_1','Patient')"),
    db.prepare("INSERT INTO care_spaces(id,state,revision) VALUES ('personal_pat_2',?,0)").bind(state),
    db.prepare("INSERT INTO memberships(user_id,space_id,role) VALUES ('pat_2','personal_pat_2','Patient')"),
    db.prepare("INSERT INTO care_spaces(id,state,revision) VALUES ('personal_pat_3',?,0)").bind(state),
    db.prepare("INSERT INTO memberships(user_id,space_id,role) VALUES ('pat_3','personal_pat_3','Patient')"),
    db.prepare("INSERT INTO verification_applications(id,user_id,kind,status,details,valid_until) VALUES ('va1','doc_1','Doctor','Approved',?, '9999-12-31')").bind(JSON.stringify({ fullName: "Dr. Synthetic", consultationFee: 500 })),
    db.prepare("INSERT INTO doctor_availability(user_id,schedule) VALUES ('doc_1',?)").bind(
      JSON.stringify(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => ({ day, label: day, enabled: true, startTime: "00:00", endTime: "23:59" }))),
    ),
  ]);
  return db;
}

async function main() {
  const mf = makeMf();
  try {
    const db = await setup(mf);
    const user = async (who, p, method = "GET", body, sid) => {
      const res = await mf.dispatchFetch("http://test" + p, {
        method,
        headers: { Authorization: `Bearer ${jwt(who, sid)}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const worker = async (p, body, { id = "mum-1", secret = WORKER_SECRET, grant, method = "POST", ts = Date.now() } = {}) => {
      const text = method === "GET" ? "" : JSON.stringify(body ?? {});
      const sig = crypto.createHmac("sha256", secret).update(`${method}\n${p}\n${ts}\n${crypto.createHash("sha256").update(text).digest("hex")}`).digest("hex");
      const headers = { "X-Voice-Worker": id, "X-Voice-Timestamp": String(ts), "X-Voice-Signature": sig, "Content-Type": "application/json" };
      if (grant) headers["X-Voice-Grant"] = grant;
      const res = await mf.dispatchFetch("http://test" + p, { method, headers, body: method === "GET" ? undefined : text });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const beat = (id, secret, state = "ready", maxCalls = 2) =>
      worker("/v1/voice/heartbeat", { state, maxCalls, activeCalls: 0, p95FirstAudioMs: 900, cpu: 20, queuePressure: 0 }, { id, secret });

    let cfg = await user("pat_1", "/v1/voice/config");
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.live, false);

    const mockStage = { provider: "mock", model: "m1" };
    const routeConfig = {
      routes: { "en-IN": { asr: [mockStage, { provider: "azure", model: "x", enabled: false }], llm: [mockStage], tts: [mockStage] } },
      policy: Object.fromEntries(["asr", "llm", "tts"].map((s) => [s, { timeoutMs: 2000, maxRetries: 1, breakerFailures: 3, breakerCooldownMs: 10000 }])),
    };
    assert.equal((await user("pat_1", "/v1/voice/config", "POST", { config: routeConfig })).status, 403);
    const enabledUnimplemented = structuredClone(routeConfig);
    enabledUnimplemented.routes["en-IN"].asr[1].enabled = true;
    assert.equal((await user("op_1", "/v1/voice/config", "POST", { config: enabledUnimplemented })).status, 400);
    const v1 = await user("op_1", "/v1/voice/config", "POST", { config: routeConfig });
    assert.equal(v1.status, 200, JSON.stringify(v1.data));
    const cards = ["asr", "llm_input", "llm_output", "tts"].map((stage) => ({ provider: "mock", stage, model: "m1", unitBlock: 1, priceMicros: 1, currency: "INR" }));
    assert.equal((await user("op_1", "/v1/voice/rate-cards", "POST", { priceVersion: 1, cards, effectiveFromMs: 0 })).status, 200);
    assert.equal((await user("op_1", "/v1/voice/rate-cards", "POST", { priceVersion: 1, cards, effectiveFromMs: 0 })).status, 409, "rate cards are immutable");

    assert.equal((await beat("mum-1", "x".repeat(40))).status, 401, "wrong secret");
    assert.equal((await worker("/v1/voice/heartbeat", { state: "ready", maxCalls: 1, activeCalls: 0 }, { ts: Date.now() - 120000 })).status, 401, "stale timestamp");
    assert.equal((await beat("mum-1", WORKER_SECRET)).status, 200);
    cfg = await user("pat_1", "/v1/voice/config");
    assert.equal(cfg.data.live, true);
    assert.deepEqual(cfg.data.processors["en-IN"].asr, ["mock"], "disclosure lists only enabled processors");

    const start = (who, requestId, extra = {}) =>
      user(who, "/v1/voice/session", "POST", { space: `personal_${who}`, language: "en-IN", consentVersion: "voice-live-v1", requestId, ...extra });
    assert.equal((await start("pat_1", "req-consent", { consentVersion: "old" })).status, 412);
    assert.equal((await user("pat_1", "/v1/voice/session", "POST", { space: "personal_pat_2", language: "en-IN", consentVersion: "voice-live-v1", requestId: "req-other" })).status, 403, "no cross-patient access");
    const a = await start("pat_1", "req-aaaa1");
    assert.equal(a.status, 200, JSON.stringify(a.data));
    assert.match(a.data.signalUrl, /^wss:\/\/voice\.test\/w\/mum-1\/rtc$/);
    assert.equal(a.data.generation, 1);
    assert.ok(!a.data.signalUrl.includes(a.data.ticket), "no credentials in URLs");
    assert.ok(a.data.iceServers[0].username.endsWith(":" + a.data.sessionId));
    const again = await start("pat_1", "req-aaaa1");
    assert.equal(again.data.sessionId, a.data.sessionId, "repeated setup does not take a second seat");
    const b = await start("pat_2", "req-bbbb1");
    assert.equal(b.status, 200);
    const c = await start("pat_3", "req-cccc1");
    assert.equal(c.status, 503, "worker full");
    assert.equal(c.data.fallback, "text");

    const [body64, sig64] = a.data.ticket.split(".");
    assert.ok(crypto.verify(null, Buffer.from(body64), ticketKeys.publicKey, Buffer.from(sig64, "base64url")), "Ed25519 ticket verifies with public key");
    assert.equal((await worker("/v1/voice/redeem", { ticket: a.data.ticket }, { id: "mum-2", secret: OTHER_SECRET })).status, 403, "wrong worker");
    const red = await worker("/v1/voice/redeem", { ticket: a.data.ticket });
    assert.equal(red.status, 200, JSON.stringify(red.data));
    assert.equal(red.data.routeConfig.routes["en-IN"].llm[0].provider, "mock");
    assert.equal((await worker("/v1/voice/redeem", { ticket: a.data.ticket })).status, 403, "single use");
    assert.equal(red.data.role, "Patient", "the worker learns who is calling");
    const grant1 = red.data.grant;
    const sid = a.data.sessionId;

    assert.equal((await worker("/v1/voice/lease/renew", { sessionId: sid, generation: 1 })).status, 200);
    assert.equal((await worker("/v1/voice/lease/renew", { sessionId: sid, generation: 1 }, { id: "mum-2", secret: OTHER_SECRET })).status, 409);
    assert.equal((await worker("/v1/voice/checkpoint", { sessionId: sid, generation: 1, seq: 2 })).status, 200);
    assert.equal((await worker("/v1/voice/checkpoint", { sessionId: sid, generation: 1, seq: 1 })).status, 409, "older checkpoint rejected");

    const reserve = (attemptId, estimateUnits, gen = 1, opts = {}) =>
      worker("/v1/voice/usage", { op: "reserve", attemptId, sessionId: sid, generation: gen, turn: 1, stage: "llm_output", provider: "mock", model: "m1", estimateUnits }, opts);
    const settle = (attemptId, units, outcome = "ok") => worker("/v1/voice/usage", { op: "settle", attemptId, sessionId: sid, units, outcome });
    assert.equal((await reserve("att-00001", 72)).status, 200);
    assert.equal((await settle("att-00001", 72)).data.amount, 72);
    assert.equal((await settle("att-00001", 72)).data.replay, true, "settlement is idempotent");
    assert.equal((await reserve("att-00002", 20)).status, 200);
    const over = await reserve("att-00003", 9);
    assert.equal(over.status, 402, "72 spent + 20 reserved + 9 > 100");
    assert.equal(over.data.reason, "budget");
    assert.equal((await reserve("att-00004", 8)).status, 200, "8 fits exactly");
    assert.equal((await reserve("att-00002", 20)).data.replay, true, "reserve retry is idempotent");
    let budget = await db.prepare("SELECT reserved_micros,settled_micros FROM voice_budgets WHERE session_id=?").bind(sid).first();
    assert.deepEqual(budget, { reserved_micros: 28, settled_micros: 72 });
    await settle("att-00002", 0, "failed");
    await settle("att-00004", 5, "interrupted");
    budget = await db.prepare("SELECT reserved_micros,settled_micros FROM voice_budgets WHERE session_id=?").bind(sid).first();
    assert.deepEqual(budget, { reserved_micros: 0, settled_micros: 77 });
    const races = await Promise.all([1, 2, 3, 4, 5].map((i) => reserve(`race-000${i}`, 5)));
    assert.equal(races.filter((r) => r.status === 200).length, 4);

    const agent = (tool, body, grant = grant1, gen = 1) => worker(`/v1/voice/agent/${tool}`, { sessionId: sid, generation: gen, ...body }, { grant });
    assert.equal((await agent("slots", {}, "wrong-grant")).status, 409, "grant required");
    const inSpace = (space) => db.prepare("UPDATE voice_sessions SET space_id=? WHERE id=?").bind(space, sid).run();
    const board = "doctor_dashboard_pat_1";
    await db.batch([
      db.prepare("INSERT INTO verification_applications(id,user_id,kind,status,details,valid_until) VALUES ('va_pat','pat_1','Doctor','Approved','{}','9999-12-31')"),
      db.prepare("INSERT INTO care_spaces(id,state) SELECT ?,state FROM care_spaces WHERE id='personal_pat_1'").bind(board),
      db.prepare("INSERT INTO memberships(user_id,space_id,role,provider_id) VALUES ('pat_1',?,'Doctor','pat_1')").bind(board),
    ]);
    await inSpace(board);
    const free = (await agent("slots", {})).data.options[0];
    const own = await agent("offer", { providerId: free.providerId, date: free.date, time: free.times[2], service: "Online Consultation" });
    assert.equal(own.status, 200, JSON.stringify(own.data));
    const ownBooked = await agent("book", { offerId: own.data.offer.id, payloadHash: own.data.payloadHash, confirmation: { presented: true, explicit: true } });
    assert.equal(ownBooked.data.status, "Requested", JSON.stringify(ownBooked.data));
    const visitsIn = async (id) => JSON.parse((await db.prepare("SELECT state FROM care_spaces WHERE id=?").bind(id).first()).state).visits.length;
    assert.deepEqual([await visitsIn("personal_pat_1"), await visitsIn(board)], [1, 0], "a doctor books for themselves as a patient");
    assert.equal((await agent("offer", { providerId: "pat_1", date: free.date, time: free.times[3], service: "Online Consultation" })).status, 409, "nobody books themselves");
    await inSpace("personal_pat_1");
    await db.batch([
      db.prepare("DELETE FROM verification_applications WHERE id='va_pat'"),
      db.prepare("DELETE FROM memberships WHERE space_id=?").bind(board),
    ]);
    const slots = await agent("slots", {});
    assert.equal(slots.status, 200, JSON.stringify(slots.data));
    const slot = slots.data.options[0];
    assert.equal(slot.name, "Dr. Synthetic");
    assert.ok(slot.times.length > 1, "every open time is listed");
    assert.equal(slot.time, slot.times[0], "older workers still read time");
    const later = await agent("offer", { providerId: slot.providerId, date: slot.date, time: slot.times.at(-1), service: "Online Consultation" });
    assert.equal(later.status, 200, JSON.stringify(later.data));
    assert.equal(later.data.offer.time, slot.times.at(-1), "a later time can be offered");
    const offerRes = await agent("offer", { providerId: slot.providerId, date: slot.date, time: slot.time, service: "Online Consultation" });
    assert.equal(offerRes.status, 200, JSON.stringify(offerRes.data));
    const { offer, payloadHash, operationId } = offerRes.data;
    assert.equal(offer.feeMinor, 50000, "Rs 500 in paise");
    assert.equal(offer.timeZone, "Asia/Kolkata");
    assert.equal((await agent("book", { offerId: offer.id, payloadHash, confirmation: { presented: true } })).status, 400, "needs explicit yes");
    assert.equal((await agent("book", { offerId: offer.id, payloadHash: "0".repeat(64), confirmation: { presented: true, explicit: true } })).status, 409, "payload mismatch");
    const booked = await Promise.all([1, 2].map(() => agent("book", { offerId: offer.id, payloadHash, confirmation: { presented: true, explicit: true } })));
    const okBooks = booked.filter((r) => r.status === 200);
    assert.ok(okBooks.length >= 1, JSON.stringify(booked.map((r) => r.data)));
    assert.equal(okBooks[0].data.status, "Requested", "cloud bookings start as Requested");
    assert.equal(okBooks[0].data.operationId, operationId);
    const replay = await agent("book", { offerId: offer.id, payloadHash, confirmation: { presented: true, explicit: true } });
    assert.equal(replay.data.replay, true);
    assert.equal(replay.data.visitId, okBooks[0].data.visitId);
    const visits = JSON.parse((await db.prepare("SELECT state FROM care_spaces WHERE id='personal_pat_1'").first()).state).visits;
    assert.equal(visits.length, 2, "exactly one more appointment");
    const slotsCount = await db.prepare("SELECT COUNT(*) AS n FROM appointment_slots WHERE provider_id='doc_1'").first();
    assert.equal(slotsCount.n, 2);
    assert.equal((await agent("booking-status", { operationId })).data.status, "Requested");
    const o2 = (await agent("offer", { providerId: slot.providerId, date: slots.data.options[1]?.date ?? slot.date, time: slots.data.options[1]?.time ?? "04:30 PM", service: "Online Consultation" })).data;
    const o3 = (await agent("offer", { providerId: slot.providerId, date: o2.offer.date, time: o2.offer.time, service: "Online Consultation" })).data;
    const stale = await agent("book", { offerId: o2.offer.id, payloadHash: o2.payloadHash, confirmation: { presented: true, explicit: true } });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.status, "stale_offer");
    assert.ok(o3.offer.id);

    assert.equal((await start("pat_1", "req-resume1", { sessionId: sid })).status, 409, "still owned while lease is live");
    assert.equal((await worker("/v1/voice/session/release", { sessionId: sid, generation: 1 })).data.released, true);
    await beat("mum-2", OTHER_SECRET);
    const [r1, r2] = await Promise.all([start("pat_1", "req-resume2", { sessionId: sid }), start("pat_1", "req-resume3", { sessionId: sid })]);
    assert.equal(r1.status, 200, JSON.stringify(r1.data));
    assert.equal(r2.status, 200, JSON.stringify(r2.data));
    assert.equal(r1.data.generation, 2);
    assert.equal(r2.data.generation, 2, "concurrent resumes converge on one assignment");
    assert.equal(r1.data.workerId, r2.data.workerId);
    const newWorker = r1.data.workerId;
    const newSecret = newWorker === "mum-1" ? WORKER_SECRET : OTHER_SECRET;
    const red2 = await worker("/v1/voice/redeem", { ticket: r1.data.ticket }, { id: newWorker, secret: newSecret });
    assert.equal(red2.status, 200);
    assert.equal(red2.data.checkpointSeq, 2, "restores the checkpoint pointer");
    assert.equal((await worker("/v1/voice/redeem", { ticket: r2.data.ticket }, { id: newWorker, secret: newSecret })).status, 403, "only one ticket activates");
    assert.equal((await worker("/v1/voice/lease/renew", { sessionId: sid, generation: 1 })).status, 409, "stale worker cannot renew");
    assert.equal((await worker("/v1/voice/checkpoint", { sessionId: sid, generation: 1, seq: 9 })).status, 409, "stale worker cannot checkpoint");
    assert.equal((await agent("slots", {}, grant1, 1)).status, 409, "stale worker cannot call tools");
    assert.equal((await reserve("att-stale1", 1, 1)).status, 409, "stale worker cannot start paid work");
    budget = await db.prepare("SELECT settled_micros FROM voice_budgets WHERE session_id=?").bind(sid).first();
    assert.ok(budget.settled_micros >= 77, "spend survives resume");

    const out = await user("pat_1", "/v1/reminders/revoke-session", "POST", {});
    assert.equal(out.status, 200);
    const revoked = await db.prepare("SELECT state FROM voice_sessions WHERE id=?").bind(sid).first();
    assert.equal(revoked.state, "revoked");
    assert.equal((await worker("/v1/voice/lease/renew", { sessionId: sid, generation: 2 }, { id: newWorker, secret: newSecret })).status, 409);
    assert.equal((await start("pat_1", "req-resume4", { sessionId: sid })).status, 410);

    assert.equal((await user("pat_1", "/v1/voice/session/end", "POST", { sessionId: b.data.sessionId })).status, 404);
    assert.equal((await user("pat_2", "/v1/voice/session/end", "POST", { sessionId: b.data.sessionId })).data.ended, true);

    {
      const llm = [{ provider: "gemini_flash", model: "gemini-3.1-flash-lite" }];
      const sarvam = { provider: "sarvam", model: "bulbul:v4-flash", voice: "simran_en_customer" };
      const config = { policy: routeConfig.policy, routes: { "en-IN": { llm, tts: [sarvam] }, "ta-IN": { llm } } };
      assert.equal((await user("op_1", "/v1/voice/config", "POST", { config })).status, 200);
      await beat("mum-1", WORKER_SECRET);
      const secret = { "mum-1": WORKER_SECRET, "mum-2": OTHER_SECRET };
      const redeem = async (s) => {
        const r = await worker("/v1/voice/redeem", { ticket: s.data.ticket }, { id: s.data.workerId, secret: secret[s.data.workerId] });
        assert.equal(r.status, 200, JSON.stringify(r.data));
        return r.data;
      };
      const tts = (r) => r.routeConfig.routes["en-IN"].tts.map((e) => e.voice);
      const seen = (await user("pat_2", "/v1/voice/config")).data;
      assert.deepEqual(seen.voices["en-IN"].options[1], { id: "simran", label: "Simran", gender: "female" });
      assert.equal(seen.voices["en-IN"].defaultId, "simran");
      assert.ok(!/_en_|_hi_|_ta_|flux-|bulbul/.test(JSON.stringify(seen)), "provider voice names stay on the server");
      assert.equal(seen.callActive, false);

      const call = await start("pat_2", "req-voice1", { voice: "shubh" });
      assert.equal(call.status, 200, JSON.stringify(call.data));
      assert.ok(!JSON.stringify(call.data).includes("shubh"));
      assert.equal((await start("pat_2", "req-voice1", { voice: "aparna" })).data.reason, "call_active", "a repeated setup cannot swap the voice");
      const live = await redeem(call);
      assert.deepEqual(tts(live), ["shubh_hi_customer", "simran_en_customer"]);
      assert.deepEqual(live.routeConfig.routes["ta-IN"].tts.map((e) => e.voice), ["aditya_hi_conversational"], "other languages keep their default");
      assert.equal((await user("pat_2", "/v1/voice/config")).data.callActive, true);

      const sessionId = call.data.sessionId;
      const own = { id: call.data.workerId, secret: secret[call.data.workerId] };
      const row = () => db.prepare("SELECT * FROM voice_sessions WHERE id=?").bind(sessionId).first();
      const before = await row();
      const refused = await start("pat_2", "req-voice2", { sessionId, voice: "aparna" });
      assert.equal(refused.status, 409);
      assert.equal(refused.data.reason, "call_active");
      assert.deepEqual(await row(), before, "a refused change leaves the call alone");
      assert.equal((await worker("/v1/voice/lease/renew", { sessionId, generation: 1 }, own)).status, 200);
      await worker("/v1/voice/session/release", { sessionId, generation: 1 }, own);
      assert.equal((await start("pat_2", "req-voice3", { sessionId, voice: "simran" })).data.reason, "call_active", "nor while it reconnects");
      const back = await start("pat_2", "req-voice4", { sessionId });
      assert.equal(back.status, 200, JSON.stringify(back.data));
      assert.equal((await start("pat_2", "req-voice5", { sessionId, voice: "shubh" })).status, 200, "the same voice is fine");
      assert.equal(tts(await redeem(back))[0], "shubh_hi_customer", "a reconnect keeps the voice");

      assert.equal((await user("pat_2", "/v1/voice/session/end", "POST", { sessionId })).data.ended, true);
      assert.equal((await user("pat_2", "/v1/voice/config")).data.callActive, false);
      const next = await start("pat_2", "req-voice6", { voice: "aparna" });
      assert.equal(tts(await redeem(next))[0], "aparna_en_companion", "the next call takes the new voice");
      await user("pat_2", "/v1/voice/session/end", "POST", { sessionId: next.data.sessionId });
      for (const [i, voice] of ["nila", "shubh_hi_customer", 7].entries()) {
        const plain = await start("pat_2", "req-voice-bad" + i, { voice });
        assert.equal(plain.status, 200, "an unknown voice never fails the call");
        assert.deepEqual(tts(await redeem(plain)), ["simran_en_customer"]);
        await user("pat_2", "/v1/voice/session/end", "POST", { sessionId: plain.data.sessionId });
      }
    }

    {
      await beat("mum-1", WORKER_SECRET, "ready", 1);
      await beat("mum-2", OTHER_SECRET, "stopped");
      const live = async (who) =>
        (await db.prepare("SELECT id,state FROM voice_sessions WHERE user_id=? AND state IN ('pending','active') AND lease_expires_ms>?").bind(who, Date.now()).all()).results;
      const redeem = (s) => worker("/v1/voice/redeem", { ticket: s.data.ticket });
      const end = (who, s) => user(who, "/v1/voice/session/end", "POST", { sessionId: s.data.sessionId });

      const first = await start("pat_2", "req-one-01");
      assert.equal(first.status, 200, JSON.stringify(first.data));
      assert.equal((await start("pat_3", "req-one-02")).status, 503, "the only seat is taken");
      const second = await start("pat_2", "req-one-03");
      assert.equal(second.status, 200, "a new start takes over the seat of a call that never connected");
      assert.deepEqual(await live("pat_2"), [{ id: second.data.sessionId, state: "pending" }]);
      assert.equal((await redeem(first)).status, 403, "the replaced ticket is dead");
      assert.equal((await start("pat_2", "req-one-04", { sessionId: first.data.sessionId })).status, 410, "nor can the replaced call resume");
      assert.equal((await redeem(second)).status, 200);

      await beat("mum-1", WORKER_SECRET, "ready", 10);
      const refused = await start("pat_2", "req-one-05");
      assert.deepEqual([refused.status, refused.data.reason, refused.data.fallback], [409, "other_call", "text"]);
      assert.deepEqual(await live("pat_2"), [{ id: second.data.sessionId, state: "active" }], "a connected call is left alone");
      const other = await start("pat_3", "req-one-06");
      assert.equal(other.status, 200, "another person is not affected");
      await end("pat_3", other);

      await worker("/v1/voice/session/release", { sessionId: second.data.sessionId, generation: 1 });
      const newer = await start("pat_2", "req-one-07");
      assert.equal(newer.status, 200, "a dropped call does not block a new one");
      assert.equal((await start("pat_2", "req-one-08", { sessionId: second.data.sessionId })).status, 410, "a dropped call cannot resume next to a newer one");
      await end("pat_2", newer);

      const together = await Promise.all([1, 2, 3, 4, 5].map((i) => start("pat_2", "req-many-0" + i)));
      assert.equal((await live("pat_2")).length, 1, JSON.stringify(together.map((r) => r.status)));
      const redeemed = await Promise.all(together.filter((r) => r.status === 200).map(redeem));
      assert.equal(redeemed.filter((r) => r.status === 200).length, 1, "parallel starts give one usable seat");
      const same = await live("pat_2");
      assert.equal(same[0].state, "active");
      await user("pat_2", "/v1/voice/session/end", "POST", { sessionId: same[0].id });
      const twins = await Promise.all([1, 2, 3].map(() => start("pat_2", "req-twin-01")));
      assert.deepEqual(twins.map((r) => r.status), [200, 200, 200]);
      assert.equal(new Set(twins.map((r) => r.data.sessionId)).size, 1, "one repeated request keeps one call");
      await end("pat_2", twins[0]);
    }

    await beat("mum-1", WORKER_SECRET, "draining");
    await beat("mum-2", OTHER_SECRET, "draining");
    assert.equal((await start("pat_2", "req-drain1")).status, 503);

    const m = await user("op_1", "/v1/voice/metrics");
    assert.equal(m.status, 200);
    const text = JSON.stringify(m.data);
    assert.ok(!text.includes("pat_1") && !text.includes("personal_") && !text.includes("Synthetic Patient"));
    assert.equal((await user("pat_1", "/v1/voice/metrics")).status, 403);

    const v2 = await user("op_1", "/v1/voice/config", "POST", { config: routeConfig });
    const rb = await user("op_1", "/v1/voice/config/rollback", "POST", { version: v1.data.version });
    assert.equal(rb.status, 200);
    assert.equal(rb.data.rollbackOf, v1.data.version);
    assert.ok(rb.data.version > v2.data.version);

    console.log("Voice agent control-plane tests passed.");
  } finally {
    await mf.dispose();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
