// Control-plane tests for the live voice agent (D1 + real Worker bundle in Miniflare).
// Run: npm run build:backend && node scripts/voice-agent-test.cjs
// Synthetic data only.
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

    // ---- Not configured yet: honest unavailable state, never fake live.
    let cfg = await user("pat_1", "/v1/voice/config");
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.live, false);

    // ---- Operator publishes routes and rate cards. Patients cannot.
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

    // ---- Worker auth.
    assert.equal((await beat("mum-1", "x".repeat(40))).status, 401, "wrong secret");
    assert.equal((await worker("/v1/voice/heartbeat", { state: "ready", maxCalls: 1, activeCalls: 0 }, { ts: Date.now() - 120000 })).status, 401, "stale timestamp");
    assert.equal((await beat("mum-1", WORKER_SECRET)).status, 200);
    cfg = await user("pat_1", "/v1/voice/config");
    assert.equal(cfg.data.live, true);
    assert.deepEqual(cfg.data.processors["en-IN"].asr, ["mock"], "disclosure lists only enabled processors");

    // ---- Admission.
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
    // Worker mum-1 has 2 seats.
    const b = await start("pat_2", "req-bbbb1");
    assert.equal(b.status, 200);
    const c = await start("pat_2", "req-cccc1");
    assert.equal(c.status, 503, "worker full");
    assert.equal(c.data.fallback, "push_to_talk");

    // ---- Ticket: signed, single use, bound to worker.
    const [body64, sig64] = a.data.ticket.split(".");
    assert.ok(crypto.verify(null, Buffer.from(body64), ticketKeys.publicKey, Buffer.from(sig64, "base64url")), "Ed25519 ticket verifies with public key");
    assert.equal((await worker("/v1/voice/redeem", { ticket: a.data.ticket }, { id: "mum-2", secret: OTHER_SECRET })).status, 403, "wrong worker");
    const red = await worker("/v1/voice/redeem", { ticket: a.data.ticket });
    assert.equal(red.status, 200, JSON.stringify(red.data));
    assert.equal(red.data.routeConfig.routes["en-IN"].llm[0].provider, "mock");
    assert.equal((await worker("/v1/voice/redeem", { ticket: a.data.ticket })).status, 403, "single use");
    const grant1 = red.data.grant;
    const sid = a.data.sessionId;

    // ---- Lease renewal and checkpoints.
    assert.equal((await worker("/v1/voice/lease/renew", { sessionId: sid, generation: 1 })).status, 200);
    assert.equal((await worker("/v1/voice/lease/renew", { sessionId: sid, generation: 1 }, { id: "mum-2", secret: OTHER_SECRET })).status, 409);
    assert.equal((await worker("/v1/voice/checkpoint", { sessionId: sid, generation: 1, seq: 2 })).status, 200);
    assert.equal((await worker("/v1/voice/checkpoint", { sessionId: sid, generation: 1, seq: 1 })).status, 409, "older checkpoint rejected");

    // ---- Budget: cap 100. Price 1 micro per unit.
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
    // Parallel reservations near the cap: 23 left, five requests of 5 -> exactly four admitted.
    const races = await Promise.all([1, 2, 3, 4, 5].map((i) => reserve(`race-000${i}`, 5)));
    assert.equal(races.filter((r) => r.status === 200).length, 4);

    // ---- Booking: slots -> offer -> explicit confirmation -> book once.
    const agent = (tool, body, grant = grant1, gen = 1) => worker(`/v1/voice/agent/${tool}`, { sessionId: sid, generation: gen, ...body }, { grant });
    assert.equal((await agent("slots", {}, "wrong-grant")).status, 409, "grant required");
    const slots = await agent("slots", {});
    assert.equal(slots.status, 200, JSON.stringify(slots.data));
    const slot = slots.data.options[0];
    assert.equal(slot.name, "Dr. Synthetic");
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
    assert.equal(visits.length, 1, "exactly one appointment");
    const slotsCount = await db.prepare("SELECT COUNT(*) AS n FROM appointment_slots WHERE provider_id='doc_1'").first();
    assert.equal(slotsCount.n, 1);
    assert.equal((await agent("booking-status", { operationId })).data.status, "Requested");
    // A new offer invalidates the previous one.
    const o2 = (await agent("offer", { providerId: slot.providerId, date: slots.data.options[1]?.date ?? slot.date, time: slots.data.options[1]?.time ?? "04:30 PM", service: "Online Consultation" })).data;
    const o3 = (await agent("offer", { providerId: slot.providerId, date: o2.offer.date, time: o2.offer.time, service: "Online Consultation" })).data;
    const stale = await agent("book", { offerId: o2.offer.id, payloadHash: o2.payloadHash, confirmation: { presented: true, explicit: true } });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.status, "stale_offer");
    assert.ok(o3.offer.id);

    // ---- Resume: release, take over with generation 2, old worker is locked out.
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

    // ---- Sign-out revokes immediately.
    const out = await user("pat_1", "/v1/reminders/revoke-session", "POST", {});
    assert.equal(out.status, 200);
    const revoked = await db.prepare("SELECT state FROM voice_sessions WHERE id=?").bind(sid).first();
    assert.equal(revoked.state, "revoked");
    assert.equal((await worker("/v1/voice/lease/renew", { sessionId: sid, generation: 2 }, { id: newWorker, secret: newSecret })).status, 409);
    assert.equal((await start("pat_1", "req-resume4", { sessionId: sid })).status, 410);

    // ---- User end, other user cannot end.
    assert.equal((await user("pat_1", "/v1/voice/session/end", "POST", { sessionId: b.data.sessionId })).status, 404);
    assert.equal((await user("pat_2", "/v1/voice/session/end", "POST", { sessionId: b.data.sessionId })).data.ended, true);

    // ---- Draining workers get no new calls.
    await beat("mum-1", WORKER_SECRET, "draining");
    await beat("mum-2", OTHER_SECRET, "draining");
    assert.equal((await start("pat_2", "req-drain1")).status, 503);

    // ---- Metrics: aggregates only, no conversation or identity data.
    const m = await user("op_1", "/v1/voice/metrics");
    assert.equal(m.status, 200);
    const text = JSON.stringify(m.data);
    assert.ok(!text.includes("pat_1") && !text.includes("personal_") && !text.includes("Synthetic Patient"));
    assert.equal((await user("pat_1", "/v1/voice/metrics")).status, 403);

    // ---- Rollback republishes an old version as a new one.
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
