const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Miniflare, Response, convertV4MiniflareOptions } = require("miniflare");

const root = path.resolve(__dirname, "..");
const issuer = "https://chat-api-test.clerk.accounts.dev";
const clerk = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const ticketKeys = crypto.generateKeyPairSync("ed25519");
const VOICE_SECRET = "w".repeat(40);
const CHAT_SECRET = "c".repeat(40);
const OLD_CHAT_SECRET = "d".repeat(40);
const PASS_SECRET = "p".repeat(40);
const DAY = 86_400_000;
const india = (ms = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
const pastStart = Date.now() - 61 * 60_000;
const pastVisit = { date: india(pastStart), time: new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }).format(pastStart).replace(/\s/, " ") };
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const sign = (secret, method, p, ts, text) => crypto.createHmac("sha256", secret).update(`${method}\n${p}\n${ts}\n${sha(text)}`).digest("hex");
const usage = [{ provider: "mock", model: "m1", inputTokens: 12, outputTokens: 5, outcome: "ok" }];

function jwt(user, sid = "sess_a") {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = enc({ alg: "RS256", typ: "JWT", kid: "k" }) + "." + enc({ sub: user, sid, iss: issuer, iat: now, nbf: now - 5, exp: now + 600 });
  return body + "." + crypto.sign("RSA-SHA256", Buffer.from(body), clerk.privateKey).toString("base64url");
}

function sealPass(claims, secret = PASS_SECRET) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", crypto.createHash("sha256").update(secret).digest(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(claims)), cipher.final(), cipher.getAuthTag()]);
  return `${iv.toString("base64url")}.${data.toString("base64url")}`;
}

const parseEvents = (text) =>
  text.split("\n\n").filter((b) => b.startsWith("event: ")).map((b) => {
    const [name, data] = b.split("\n");
    return { event: name.slice(7), data: JSON.parse(data.slice(6)) };
  });

let onReply;
const logs = [];
const jobs = [];

const checkedOutbound = async (request) => {
  assert.equal(request.url, "https://chat.test/v1/reply", "only the chat worker is called");
  const text = await request.text();
  const ts = request.headers.get("X-Chat-Timestamp");
  assert.equal(request.headers.get("X-Chat-Signature"), sign(CHAT_SECRET, "POST", "/v1/reply", ts, text));
  const job = JSON.parse(text);
  jobs.push(job);
  return onReply(job);
};

function makeMf(bindings = {}, outboundService = checkedOutbound) {
  return new Miniflare(
    convertV4MiniflareOptions({
      handleStructuredLogs: ({ message }) => logs.push(message),
      workers: [
        {
          name: "bloom-chat-api-test",
          modules: true,
          scriptPath: path.join(root, "backend/backend-build/worker.js"),
          compatibilityDate: "2026-10-11",
          compatibilityFlags: ["nodejs_compat"],
          d1Databases: { DB: "chat-api-" + crypto.randomUUID() },
          durableObjects: { REMINDERS: { className: "MedicineReminderScheduler", useSQLite: true } },
          r2Buckets: ["FILES"],
          outboundService,
          bindings: {
            CLERK_JWT_KEY: clerk.publicKey.export({ type: "spki", format: "pem" }),
            CLERK_ISSUER: issuer,
            ALLOWED_ORIGINS: "https://app.test",
            AUTHORIZED_PARTIES: "",
            VOICE_TICKET_PRIVATE_KEY: ticketKeys.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
            VOICE_WORKER_SECRETS: JSON.stringify({ "mum-1": [VOICE_SECRET] }),
            VOICE_PUBLIC_URL: "wss://voice.test",
            VOICE_OPERATOR_USER_IDS: "op_1",
            VOICE_ALLOW_MOCK_PROVIDERS: "true",
            VOICE_SESSION_CAP: "50",
            CHAT_WORKER_URL: "https://chat.test",
            CHAT_WORKER_SECRETS: `${CHAT_SECRET},${OLD_CHAT_SECRET}`,
            CHAT_PASS_SECRET: PASS_SECRET,
            ...bindings,
          },
        },
      ],
    }),
  );
}

async function setup(mf) {
  const db = await mf.getD1Database("DB");
  for (const f of fs.readdirSync(path.join(root, "backend/migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    if (f.startsWith("0015"))
      await db.batch([
        db.prepare("INSERT INTO care_spaces(id,state) VALUES ('old','{}')"),
        db.prepare("INSERT INTO conversations(id,user_id,space_id,request_id,language,created_ms,last_active_ms,expires_ms) VALUES ('cc_old','old','old','r','en-IN',1,1,9e15)"),
        db.prepare("INSERT INTO conversation_messages(conversation_id,seq,request_id,role,channel,text,created_ms) VALUES ('cc_old',1,'r','user','chat','Kept',1)"),
      ]);
    await db.exec(fs.readFileSync(path.join(root, "backend/migrations", f), "utf8").replace(/--.*$/gm, "").replace(/\s*\n\s*/g, " "));
  }
  assert.deepEqual(await db.prepare("SELECT text,event FROM conversation_messages WHERE conversation_id='cc_old'").first(), { text: "Kept", event: null }, "0015 keeps the messages saved under 0014");
  const visit = (id, providerId, date, status) => ({ id, providerId, providerName: "Dr. Past", providerKind: "Doctor", date, time: "10:00 AM", service: "Online Consultation", frequency: "One visit", address: "", reason: "private-reason", status, checklist: [], notes: "private-notes" });
  const state = {
    profile: { name: "Synthetic Patient", address: "1 Test Lane", consent: true },
    visits: [visit("v1", "doc_9", india(Date.now() + 3 * DAY), "Confirmed"), visit("v2", "doc_9", india(Date.now() - 3 * DAY), "Completed")],
    medicines: [
      { id: "m1", name: "Synthetic Tablet", dosage: "5 mg", time: "08:00", times: ["08:00", "20:00"], frequency: "Twice daily", duration: "", active: true, logs: { [india()]: "Taken" } },
      { id: "m2", name: "Stopped Tablet", dosage: "1 mg", time: "08:00", frequency: "Once daily", duration: "", active: false, logs: {} },
    ],
    records: [{ id: "r1", name: "Blood test", category: "Lab report", date: "2026-01-02", detail: "private-detail" }],
    consultations: [], activities: [], approved: [], sos: false,
  };
  const space = (id, extra = {}) => db.prepare("INSERT INTO care_spaces(id,state,revision) VALUES (?,?,0)").bind(id, JSON.stringify({ ...state, ...extra }));
  const member = (user, id, role, records = 0, provider = "") =>
    db.prepare("INSERT INTO memberships(user_id,space_id,role,records_access,provider_id) VALUES (?,?,?,?,?)").bind(user, id, role, records, provider);
  const schedule = JSON.stringify(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => ({ day, label: day, enabled: true, startTime: "00:00", endTime: "23:59" })));
  await db.batch([
    space("personal_pat_1"), space("personal_pat_2"),
    space("personal_pat_3", { profile: { name: "No Address", address: "", consent: true } }),
    space("personal_pat_4", { visits: [{ ...visit("v3", "doc_9", pastVisit.date, "Confirmed"), time: pastVisit.time }] }),
    member("pat_4", "personal_pat_4", "Patient"),
    member("pat_1", "personal_pat_1", "Patient"), member("pat_2", "personal_pat_2", "Patient"), member("pat_3", "personal_pat_3", "Patient"),
    member("pat_1", "personal_pat_2", "Family"), member("fam_1", "personal_pat_1", "Family"), member("doc_9", "personal_pat_1", "Doctor", 1, "doc_9"),
    db.prepare("INSERT INTO verification_applications(id,user_id,kind,status,details,valid_until) VALUES ('va1','doc_1','Doctor','Approved',?,'9999-12-31')").bind(JSON.stringify({ fullName: "Dr. Synthetic", consultationFee: 500, specialty: "Cardiology", modes: ["Home"] })),
    db.prepare("INSERT INTO verification_applications(id,user_id,kind,status,details,valid_until) VALUES ('va9','doc_9','Doctor','Approved','{}','9999-12-31')"),
    db.prepare("INSERT INTO doctor_availability(user_id,schedule) VALUES ('doc_1',?)").bind(schedule),
  ]);
  return db;
}

async function main() {
  const mf = makeMf();
  const bare = makeMf({ CHAT_WORKER_URL: "" });
  try {
    const db = await setup(mf);
    const raw = (who, p, method = "GET", body, sid, target = mf) =>
      target.dispatchFetch("http://test" + p, {
        method,
        headers: { Authorization: `Bearer ${jwt(who, sid)}`, "Content-Type": "application/json", Origin: "https://app.test" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const api = async (...args) => {
      const res = await raw(...args);
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const chatCall = async (p, body, pass, { secret = CHAT_SECRET, ts = Date.now(), sig } = {}) => {
      const text = JSON.stringify(body);
      const res = await mf.dispatchFetch("http://test" + p, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Chat-Pass": pass, "X-Chat-Timestamp": String(ts), "X-Chat-Signature": sig ?? sign(secret, "POST", p, ts, text) },
        body: text,
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const tool = (pass, name, args = {}, opts) => chatCall(`/v1/chat/worker/tools/${name}`, { args }, pass, opts);
    const turn = (pass, text, actions = [], outcome = "ok") => chatCall("/v1/chat/worker/turn", { outcome, text, actions, usage }, pass);
    const streamed = (events) =>
      new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
    const answer = (text, actions = []) => async (job) => {
      const saved = await turn(job.pass, text, actions);
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      return streamed([["text", { text }], ...actions.map((a) => ["action", a]), ["done", { seq: saved.data.seq, replay: false }]]);
    };
    onReply = answer("Hello from Bloom.");

    const q = (space = "personal_pat_1") => `?space=${space}`;
    const base = "/v1/chat/conversations";
    let n = 0;
    const open = async (who = "pat_1", space = "personal_pat_1") => {
      const r = await api(who, base + q(space), "POST", { requestId: `open-${String(++n).padStart(6, "0")}`, language: "en-IN" });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data.conversation.id;
    };
    const post = (id, requestId, text, { who = "pat_1", space = "personal_pat_1", sid, ...extra } = {}) =>
      raw(who, `${base}/${id}/messages${q(space)}`, "POST", { requestId, text, language: "en-IN", consentVersion: "chat-v1", ...extra }, sid);
    const send = async (...args) => {
      const res = await post(...args);
      const text = await res.text();
      return res.status === 200 ? { status: 200, events: parseEvents(text) } : { status: res.status, data: JSON.parse(text) };
    };
    const read = (id, who = "pat_1", space = "personal_pat_1", extra = "") => api(who, `${base}/${id}/messages${q(space)}${extra}`);
    const last = (r) => r.events[r.events.length - 1];

    assert.deepEqual((await api("pat_1", "/v1/chat/config")).data, {
      available: true, consentVersion: "chat-v1", languages: ["en-IN", "hi-IN", "te-IN", "kn-IN", "ta-IN"], providers: ["Sarvam", "Google Gemini"], retentionDays: 30,
    });
    assert.equal((await mf.dispatchFetch("http://test/v1/chat/config")).status, 401);
    assert.equal((await api("pat_1", base)).status, 400, "space is required");

    const created = await api("pat_1", base + q(), "POST", { requestId: "create-0001", language: "en-IN" });
    const again = await api("pat_1", base + q(), "POST", { requestId: "create-0001", language: "en-IN" });
    const c1 = created.data.conversation.id;
    assert.match(c1, /^cc_/);
    assert.equal(again.data.conversation.id, c1, "creation is idempotent");
    assert.equal(created.data.conversation.title, null);
    assert.equal(created.data.conversation.expiresAt - created.data.conversation.createdAt, 30 * DAY);
    assert.deepEqual((await api("pat_1", base + q())).data.conversations, [], "empty conversations are not listed");
    assert.equal((await api("pat_1", base + q(), "POST", { requestId: "create-0002", language: "fr-FR" })).status, 400);
    assert.equal((await api("doc_9", base + q(), "POST", { requestId: "create-0003", language: "en-IN" })).status, 403, "doctors cannot use chat");

    const noConsent = await send(c1, "send-consent", "Hello", { consentVersion: "old" });
    assert.equal(noConsent.status, 412);
    assert.equal(noConsent.data.reason, "consent");
    assert.equal((await send(c1, "send-toolong", "x".repeat(1001))).status, 400);
    assert.equal((await send(c1, "send-blank1", "  ")).status, 400);
    assert.equal(jobs.length, 0, "nothing leaves before consent");

    const live = await post(c1, "send-00001", "When is my next visit?");
    assert.equal(live.status, 200);
    assert.match(live.headers.get("Content-Type"), /^text\/event-stream/);
    assert.equal(live.headers.get("Access-Control-Allow-Origin"), "https://app.test");
    assert.deepEqual(parseEvents(await live.text()), [
      { event: "text", data: { text: "Hello from Bloom." } },
      { event: "done", data: { seq: 2, replay: false } },
    ]);
    const [job] = jobs;
    assert.deepEqual({ ...job, now: 0, pass: "" }, {
      requestId: "send-00001", conversationId: c1, language: "en-IN", timeZone: "Asia/Kolkata", now: 0, pass: "",
      turns: [{ role: "user", channel: "chat", text: "When is my next visit?" }],
    });
    for (const secret of ["pat_1", "personal_", "sess_a"])
      assert.ok(!Buffer.from(job.pass.split(".")[1], "base64url").toString("latin1").includes(secret), "the pass is opaque");

    const replay = await send(c1, "send-00001", "When is my next visit?");
    assert.deepEqual(last(replay).data, { seq: 2, replay: true });
    assert.equal(jobs.length, 1, "a saved reply is replayed without the worker");
    assert.equal((await send(c1, "send-00001", "Different")).data.reason, "request_mismatch");
    const saved = (await read(c1)).data;
    assert.deepEqual(saved.messages.map((m) => [m.seq, m.role, m.channel, m.text]), [[1, "user", "chat", "When is my next visit?"], [2, "assistant", "chat", "Hello from Bloom."]]);
    assert.equal(saved.conversation.title, "When is my next visit?");
    assert.equal((await turn(job.pass, "Again")).data.seq, 2, "saving twice returns the same seq");
    assert.equal((await tool(job.pass, "get_visits")).status, 409, "the pass is useless once the reply is saved");

    assert.equal((await read(c1, "pat_2", "personal_pat_2")).status, 404, "another user");
    assert.equal((await read(c1, "fam_1")).status, 404, "family members cannot read it");
    assert.equal((await read(c1, "pat_1", "personal_pat_2")).status, 404, "another space");
    assert.equal((await read(c1, "pat_2")).status, 403, "no access to the space");
    assert.equal((await send(c1, "send-other", "Hi", { who: "fam_1" })).status, 404);
    assert.equal((await api("fam_1", `${base}/${c1}${q()}`, "DELETE")).status, 404);
    assert.equal((await api("fam_1", base + q(), "DELETE")).data.deleted, 0);
    assert.equal((await read("cc_" + "z".repeat(24))).status, 404);

    let finish;
    let started;
    const running = new Promise((r) => (started = r));
    onReply = async (j) => {
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          async start(controller) {
            controller.enqueue(encoder.encode(`event: text\ndata: {"text":"First"}\n\n`));
            started(j);
            await new Promise((r) => (finish = r));
            const s = await turn(j.pass, "First done");
            controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ seq: s.data.seq, replay: false })}\n\n`));
            controller.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    };
    const before = jobs.length;
    const race = [post(c1, "race-00001", "Race"), post(c1, "race-00002", "Race"), post(c1, "race-00001", "Race")];
    await running;
    const raced = await Promise.all(race);
    assert.equal(jobs.length, before + 1, "exactly one reply runs");
    const winner = raced.filter((r) => r.status === 200);
    assert.equal(winner.length, 1);
    for (const r of raced.filter((x) => x.status !== 200)) {
      const data = await r.json();
      assert.equal(r.status, 409);
      assert.equal(data.reason, "busy");
      assert.ok(data.retryAfterMs > 0);
    }
    const reader = winner[0].body.getReader();
    assert.match(Buffer.from((await reader.read()).value).toString(), /First/, "text arrives before the reply finishes");
    finish();
    let rest = "";
    for (let part = await reader.read(); !part.done; part = await reader.read()) rest += Buffer.from(part.value).toString();
    assert.match(rest, /event: done/);

    onReply = async () => new Response(JSON.stringify({ reason: "busy" }), { status: 503 });
    const busy = await send(c1, "retry-00001", "Try me");
    assert.deepEqual([busy.status, busy.data.reason, busy.data.fallback], [503, "busy", "device"]);
    onReply = async () => new Response("no", { status: 401 });
    assert.equal((await send(c1, "retry-00001", "Try me")).data.reason, "unavailable");
    onReply = async () => { throw new Error("synthetic network failure"); };
    assert.equal((await send(c1, "retry-00001", "Try me")).status, 503);
    onReply = async (j) => {
      assert.deepEqual((await turn(j.pass, "", [], "failed")).data, { released: true });
      return streamed([["error", { code: "unavailable", retryable: true }]]);
    };
    assert.equal(last(await send(c1, "retry-00001", "Try me")).event, "error");
    const failedPass = jobs[jobs.length - 1].pass;
    onReply = answer("Second time lucky.");
    assert.equal(last(await send(c1, "retry-00001", "Try me")).data.replay, false);
    const tries = (await read(c1)).data.messages.filter((m) => m.requestId === "retry-00001");
    assert.deepEqual(tries.map((m) => m.role), ["user", "assistant"], "retries never add a second message");
    assert.equal((await turn(failedPass, "Late text")).status, 409, "an older attempt cannot save");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM chat_usage WHERE request_id='retry-00001'").first()).n, 2, "failed and saved attempts both record tokens");

    const c2 = await open();
    let stuck;
    onReply = async (j) => { stuck = j; return streamed([["text", { text: "Partial" }]]); };
    await send(c2, "stuck-00001", "Are you there?");
    assert.equal((await send(c2, "stuck-00002", "Hello?")).data.reason, "busy", "a crashed worker keeps the lock until it expires");
    await db.prepare("UPDATE conversations SET reply_expires_ms=? WHERE id=?").bind(Date.now() - 1, c2).run();
    const late = await turn(stuck.pass, "Too late");
    assert.deepEqual([late.status, late.data.stop], [409, true]);
    onReply = answer("Recovered.");
    assert.equal(last(await send(c2, "stuck-00001", "Are you there?")).event, "done");
    assert.equal((await turn(stuck.pass, "Too late")).status, 409, "stale attempt after a newer reply");

    const probe = async (id, requestId, fn, opts) => {
      let out;
      onReply = async (j) => {
        out = await fn(j.pass, j);
        await turn(j.pass, "ok");
        return streamed([["done", { seq: 0, replay: false }]]);
      };
      const sent = await send(id, requestId, "Question", opts);
      assert.equal(sent.status, 200, JSON.stringify(sent.data));
      return out;
    };
    await probe(c2, "probe-sig01", async (pass) => {
      assert.equal((await tool(pass, "get_visits", {}, { secret: "x".repeat(40) })).status, 401, "wrong secret");
      assert.equal((await tool(pass, "get_visits", {}, { ts: Date.now() - 31_000 })).status, 401, "old signature");
      assert.equal((await tool(pass, "get_visits", {}, { sig: "" })).status, 401);
      assert.equal((await tool(pass, "get_visits", {}, { secret: OLD_CHAT_SECRET })).status, 200, "any configured secret verifies");
      const { reply_attempt: attempt } = await db.prepare("SELECT reply_attempt FROM conversations WHERE id=?").bind(c2).first();
      const claims = { user: "pat_1", session: "sess_a", space: "personal_pat_1", conversation: c2, request: "probe-sig01", attempt, exp: Date.now() + 60_000 };
      assert.equal((await tool(sealPass(claims), "get_visits")).status, 200, "the test can make a valid pass");
      for (const bad of [
        sealPass(claims, "x".repeat(40)),
        sealPass({ ...claims, exp: Date.now() - 1 }),
        sealPass({ ...claims, attempt: "other" }),
        sealPass({ ...claims, user: "fam_1" }),
        sealPass({ ...claims, space: "personal_pat_2" }),
        pass.slice(0, -4) + "AAAA",
        "",
      ]) {
        const r = await tool(bad, "get_visits");
        assert.deepEqual([r.status, r.data.stop], [409, true]);
      }
      assert.equal((await tool(pass, "drop_tables")).status, 404);
      assert.equal((await turn(pass, "x", [{ type: "open_screen", screen: "admin" }])).status, 400);
    });

    const data = await probe(c2, "probe-data1", async (pass) => ({
      medicines: (await tool(pass, "get_medicines")).data.result,
      visits: (await tool(pass, "get_visits")).data.result,
      records: (await tool(pass, "get_records")).data.result,
    }));
    assert.deepEqual(data.medicines, {
      date: india(),
      medicines: [{ name: "Synthetic Tablet", dosage: "5 mg", frequency: "Twice daily", today: [{ time: "08:00", status: "Taken" }, { time: "20:00", status: "Due" }] }],
    });
    assert.deepEqual(data.visits.upcoming, [{ date: india(Date.now() + 3 * DAY), time: "10:00 AM", service: "Online Consultation", providerName: "Dr. Past", status: "Confirmed" }]);
    assert.equal(data.visits.recent[0].status, "Completed");
    assert.deepEqual(data.records, { access: true, records: [{ name: "Blood test", category: "Lab report", date: "2026-01-02" }] });
    assert.ok(!JSON.stringify(data).includes("private-"), "only the listed fields are shared");

    const past = await probe(await open("pat_4", "personal_pat_4"), "probe-past1", async (pass) => (await tool(pass, "get_visits")).data.result, { who: "pat_4", space: "personal_pat_4" });
    assert.deepEqual(past, {
      next: null,
      upcoming: [],
      recent: [{ ...pastVisit, service: "Online Consultation", providerName: "Dr. Past", status: "Confirmed", over: true }],
    }, "a Confirmed visit whose join window has passed is marked as over");

    const famChat = await open("fam_1");
    const family = await probe(famChat, "probe-fam01", async (pass) => ({
      medicines: (await tool(pass, "get_medicines")).data.result,
      records: (await tool(pass, "get_records")).data.result,
      visits: (await tool(pass, "get_visits")).data.result,
    }), { who: "fam_1" });
    assert.ok(family.medicines.error);
    assert.deepEqual(family.records, { access: false, records: [] });
    assert.equal(family.visits.upcoming.length, 1);
    assert.deepEqual(family.visits.next, family.visits.upcoming[0]);

    await probe(famChat, "probe-gone1", async (pass) => {
      await db.prepare("DELETE FROM memberships WHERE user_id='fam_1'").run();
      for (const r of [await tool(pass, "get_visits"), await turn(pass, "Leaked")]) assert.deepEqual([r.status, r.data.stop], [409, true]);
    }, { who: "fam_1" });
    assert.equal((await read(famChat, "fam_1")).status, 403);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM conversation_messages WHERE conversation_id=? AND text='Leaked'").bind(famChat).first()).n, 0);

    await probe(c2, "probe-out01", async (pass) => {
      assert.equal((await api("pat_1", "/v1/reminders/revoke-session", "POST", {}, "sess_out")).status, 200);
      assert.equal((await tool(pass, "get_visits")).status, 409, "a signed-out session stops the reply");
    }, { sid: "sess_out" });
    assert.equal((await api("pat_1", base + q(), "GET", undefined, "sess_out")).status, 401);
    await db.prepare("UPDATE conversations SET reply_expires_ms=0 WHERE id=?").bind(c2).run();

    const slotOffer = async (id, requestId, opts) => {
      const { found, offered } = await probe(id, requestId, async (pass) => {
        const found = (await tool(pass, "find_slots", { providerKind: "Doctor" })).data.result.options;
        const [slot] = found;
        const offered = (await tool(pass, "offer_visit", { providerId: slot.providerId, date: slot.date, time: slot.times[0], service: opts?.service ?? "Online Consultation" })).data;
        if (offered.action) {
          const forged = { type: "offer", offer: { ...offered.action.offer, feeMinor: 1 } };
          assert.equal((await turn(pass, "Forged", [forged])).status, 400, "an offer cannot be altered");
          assert.equal((await turn(pass, "Here is a time.", [offered.action])).status, 200);
        }
        return { found, offered };
      }, opts);
      return { found, offered, offer: offered.action?.offer };
    };
    const c3 = await open();
    const one = await slotOffer(c3, "offer-00001");
    assert.deepEqual(one.offered.result, { offered: true });
    assert.match(one.offer.id, /^co_/);
    assert.equal(one.offer.providerName, "Dr. Synthetic");
    assert.equal(one.offer.feeMinor, 50000);
    assert.ok(one.found.every((o) => o.date > india()), "slots start tomorrow in India");
    assert.ok(one.found[0].times.length > 1, "every open time is listed");
    assert.deepEqual((await read(c3)).data.messages[1].actions, [one.offered.action]);
    const confirm = (id, offerId, who = "pat_1", space = "personal_pat_1") => api(who, `${base}/${id}/offers/${offerId}/confirm${q(space)}`, "POST");
    assert.equal((await confirm(c3, "co_" + "0".repeat(32))).status, 404);
    assert.equal((await confirm(c2, one.offer.id)).status, 404, "an offer belongs to one conversation");
    assert.equal((await confirm(c3, one.offer.id, "pat_2", "personal_pat_2")).status, 404);
    const both = await Promise.all([confirm(c3, one.offer.id), confirm(c3, one.offer.id)]);
    for (const r of both) assert.deepEqual([r.status, r.data.status], [200, "Requested"], JSON.stringify(r.data));
    assert.equal(both[0].data.visitId, both[1].data.visitId);
    const visits = async () => JSON.parse((await db.prepare("SELECT state FROM care_spaces WHERE id='personal_pat_1'").first()).state).visits;
    assert.equal((await visits()).length, 3, "one visit is booked");
    await db.prepare("UPDATE conversation_messages SET actions=json_set(actions,'$[0].offer.expiresAt',1) WHERE conversation_id=? AND role='assistant'").bind(c3).run();
    assert.deepEqual((await confirm(c3, one.offer.id)).data, { status: "Requested", visitId: both[0].data.visitId, replay: true }, "a booked offer replays even after it expires");

    const c4 = await open();
    const two = await slotOffer(c4, "offer-00002");
    assert.notEqual(`${two.offer.date} ${two.offer.time}`, `${one.offer.date} ${one.offer.time}`, "a taken time is not offered");
    await db.prepare("INSERT INTO appointment_slots(id,provider_id,date,time,space_id,visit_id,status) VALUES ('taken','doc_1',?,?,'personal_pat_2','x','Confirmed')").bind(two.offer.date, two.offer.time).run();
    const taken = await confirm(c4, two.offer.id);
    assert.deepEqual([taken.status, taken.data.reason], [409, "unavailable"]);
    await db.prepare("UPDATE conversation_messages SET actions=json_set(actions,'$[0].offer.expiresAt',1) WHERE conversation_id=? AND role='assistant'").bind(c4).run();
    assert.equal((await confirm(c4, two.offer.id)).data.reason, "expired");
    assert.equal((await visits()).length, 3);

    const c5 = await open("pat_3", "personal_pat_3");
    const home = { who: "pat_3", space: "personal_pat_3", service: "Home Visit" };
    assert.ok((await slotOffer(c5, "offer-00003", home)).offered.result.error, "a home visit needs an address");
    await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.profile.address','2 Test Lane') WHERE id='personal_pat_3'").run();
    const three = await slotOffer(c5, "offer-00004", home);
    await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.profile.address','') WHERE id='personal_pat_3'").run();
    assert.equal((await confirm(c5, three.offer.id, "pat_3", "personal_pat_3")).data.reason, "needs_address");

    const voice = async (p, body) => {
      const text = JSON.stringify(body);
      const ts = Date.now();
      const res = await mf.dispatchFetch("http://test" + p, {
        method: "POST",
        headers: { "X-Voice-Worker": "mum-1", "X-Voice-Timestamp": String(ts), "X-Voice-Signature": sign(VOICE_SECRET, "POST", p, ts, text), "Content-Type": "application/json" },
        body: text,
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const stage = [{ provider: "mock", model: "m1" }];
    const policy = { timeoutMs: 2000, maxRetries: 1, breakerFailures: 3, breakerCooldownMs: 10000 };
    const config = { routes: { "en-IN": { asr: stage, llm: stage, tts: stage } }, policy: { asr: policy, llm: policy, tts: policy } };
    assert.equal((await api("op_1", "/v1/voice/config", "POST", { config })).status, 200);
    const cards = ["asr", "llm_input", "llm_output", "tts"].map((s) => ({ provider: "mock", stage: s, model: "m1", unitBlock: 1, priceMicros: 1, currency: "INR" }));
    assert.equal((await api("op_1", "/v1/voice/rate-cards", "POST", { priceVersion: 1, cards, effectiveFromMs: 0 })).status, 200);
    assert.equal((await voice("/v1/voice/heartbeat", { state: "ready", maxCalls: 50, activeCalls: 0 })).status, 200);
    assert.equal((await api("pat_1", "/v1/voice/config")).data.textConsentVersion, "voice-text-v1");
    const call = async (requestId, saveText, extra = {}) =>
      api("pat_1", "/v1/voice/session", "POST", { space: "personal_pat_1", language: "en-IN", consentVersion: "voice-live-v1", requestId, saveText, ...extra });
    const wrong = await call("call-000001", { consentVersion: "old" });
    assert.deepEqual([wrong.status, wrong.data.reason], [412, "text_consent"]);
    assert.equal((await call("call-000002", { consentVersion: "voice-text-v1", conversationId: famChat })).status, 404, "another person's conversation");

    const count = async () => (await db.prepare("SELECT COUNT(*) AS n FROM conversations").first()).n;
    const total = await count();
    const off = await call("call-000003", undefined);
    assert.equal(off.data.conversationId, null);
    const offRedeem = await voice("/v1/voice/redeem", { ticket: off.data.ticket });
    assert.deepEqual([offRedeem.data.saveText, offRedeem.data.turns], [false, []]);
    const say = (s, turns, generation = 1) => voice("/v1/voice/turn", { sessionId: s.data.sessionId, generation, turns });
    assert.deepEqual((await say(off, [{ key: "g1-1", role: "user", text: "Private words", interrupted: false }])).data, { saved: 0, off: true });
    assert.equal(await count(), total, "a call without saving leaves no conversation");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM conversation_messages WHERE text='Private words'").first()).n, 0);

    const hangUp = (s) => api("pat_1", "/v1/voice/session/end", "POST", { sessionId: s.data.sessionId });
    await hangUp(off);

    const c6 = await open();
    onReply = answer("Typed answer.");
    await send(c6, "mixed-0001", "Typed question");
    const on = await call("call-000004", { consentVersion: "voice-text-v1", conversationId: c6 });
    assert.equal(on.data.conversationId, c6);
    assert.equal((await say(on, [{ key: "g1-1", role: "user", text: "Early", interrupted: false }])).status, 409, "not before the call starts");
    const redeemed = await voice("/v1/voice/redeem", { ticket: on.data.ticket });
    assert.equal(redeemed.data.saveText, true);
    assert.deepEqual(redeemed.data.turns, [{ role: "user", channel: "chat", text: "Typed question" }, { role: "assistant", channel: "chat", text: "Typed answer." }]);
    assert.equal((await send(c6, "mixed-0002", "Typing during the call")).data.reason, "call_active");
    const spoken = [
      { key: "g1-1", role: "user", text: "Spoken question", interrupted: false },
      { key: "g1-2", role: "assistant", text: "Spoken answer", interrupted: true },
    ];
    assert.deepEqual((await say(on, spoken)).data, { saved: 2, off: false });
    assert.deepEqual((await say(on, spoken)).data, { saved: 2, off: false }, "a retry is accepted without duplicates");
    assert.equal((await say(on, spoken, 2)).status, 409, "wrong generation");
    assert.equal((await say(on, [{ key: "g1-3", role: "system", text: "x" }])).status, 400);
    assert.equal((await say(on, Array.from({ length: 21 }, (_, i) => ({ key: `k${i}`, role: "user", text: "x" })))).status, 400);
    assert.equal((await voice("/v1/voice/session/end", { sessionId: on.data.sessionId, generation: 1, reason: "worker_end" })).data.ended, true);
    assert.equal((await say(on, [{ key: "g1-3", role: "user", text: "Last words", interrupted: false }])).data.saved, 1, "a late turn is saved just after the call");
    await db.prepare("UPDATE voice_sessions SET lease_expires_ms=lease_expires_ms-61000 WHERE id=?").bind(on.data.sessionId).run();
    assert.equal((await say(on, [{ key: "g1-4", role: "user", text: "Too late", interrupted: false }])).status, 409);
    assert.equal(last(await send(c6, "mixed-0002", "Back to typing")).event, "done");
    const mixed = (await read(c6)).data.messages;
    assert.deepEqual(mixed.map((m) => [m.seq, m.channel, m.role]), [
      [1, "chat", "user"], [2, "chat", "assistant"], [3, "voice", "user"], [4, "voice", "assistant"], [5, "voice", "user"], [6, "chat", "user"], [7, "chat", "assistant"],
    ]);
    assert.deepEqual(mixed.map((m) => m.interrupted), [false, false, false, true, false, false, false]);
    assert.deepEqual(jobs[jobs.length - 1].turns.map((t) => t.text), ["Typed question", "Typed answer.", "Spoken question", "Spoken answer", "Last words", "Back to typing"]);
    const page = (await read(c6, "pat_1", "personal_pat_1", "&before=6&limit=2")).data;
    assert.deepEqual([page.messages.map((m) => m.seq), page.hasMore], [[4, 5], true]);
    assert.equal((await read(c6, "pat_1", "personal_pat_1", "&limit=51")).status, 400);

    const fresh = await call("call-000005", { consentVersion: "voice-text-v1" });
    assert.match(fresh.data.conversationId, /^cc_/);
    assert.equal((await call("call-000005", { consentVersion: "voice-text-v1" })).data.conversationId, fresh.data.conversationId, "a repeated request keeps one conversation");
    await voice("/v1/voice/redeem", { ticket: fresh.data.ticket });
    const long = "x".repeat(4000);
    assert.equal((await say(fresh, Array.from({ length: 20 }, (_, i) => ({ key: `l${i}`, role: "user", text: long, interrupted: false })))).data.saved, 20, "the largest allowed batch fits");
    const stopSaving = (body, who = "pat_1") => api(who, "/v1/voice/session/save-text", "POST", { sessionId: fresh.data.sessionId, ...body });
    assert.equal((await stopSaving({ save: true })).status, 400);
    assert.equal((await stopSaving({ save: false }, "pat_2")).status, 404);
    assert.deepEqual((await stopSaving({ save: false })).data, { saving: false });
    assert.deepEqual((await say(fresh, [{ key: "g1-9", role: "user", text: "After opting out", interrupted: false }])).data, { saved: 0, off: true });
    assert.equal((await voice("/v1/voice/session/release", { sessionId: fresh.data.sessionId, generation: 1 })).data.released, true);
    const resumed = await call("call-000006", { consentVersion: "voice-text-v1" }, { sessionId: fresh.data.sessionId });
    assert.equal(resumed.status, 200, JSON.stringify(resumed.data));
    assert.equal(resumed.data.conversationId, null, "a resumed call cannot turn saving back on");
    assert.equal((await voice("/v1/voice/redeem", { ticket: resumed.data.ticket })).data.saveText, false);

    await hangUp(fresh);
    const gone = await call("call-000007", { consentVersion: "voice-text-v1" });
    await voice("/v1/voice/redeem", { ticket: gone.data.ticket });
    assert.equal((await say(gone, spoken)).data.saved, 2);
    assert.equal((await api("pat_1", `${base}/${gone.data.conversationId}${q()}`, "DELETE")).data.deleted, 1);
    assert.deepEqual((await say(gone, spoken)).data, { saved: 0, off: true }, "deleting stops saving without ending the call");
    assert.equal((await voice("/v1/voice/lease/renew", { sessionId: gone.data.sessionId, generation: 1 })).status, 200);

    onReply = answer("Reply.");
    const c8 = await open();
    const sendIn = async (requestId, language, text = "PRIVATEWORDS " + requestId, opts) => send(c8, requestId, text, { language, ...opts });
    const events = async (extra) => (await read(c8, "pat_1", "personal_pat_1", extra)).data.messages.map((m) => [m.seq, m.event && [m.event.from, m.event.to]]);
    const none = (seq) => [seq, undefined];
    await sendIn("lang-00001", "hi-IN");
    assert.deepEqual(await events(), [none(1), none(2)], "no switch before the first message");
    await sendIn("lang-00002", "hi-IN");
    await sendIn("lang-00003", "ta-IN");
    assert.deepEqual(await events(), [none(1), none(2), none(3), none(4), [5, ["hi-IN", "ta-IN"]], none(6)], "the switch sits before its message");
    assert.deepEqual((await read(c8)).data.messages[4].event, { type: "language", from: "hi-IN", to: "ta-IN" });
    assert.ok((await read(c8)).data.messages.every((m) => m.event || !("event" in m)), "other messages are unchanged");
    assert.deepEqual(Object.keys(jobs.at(-1).turns.at(-1)).sort(), ["channel", "role", "text"], "the model never sees the switch");
    assert.equal(jobs.at(-1).turns.length, 5);
    await sendIn("lang-00003", "te-IN");
    assert.deepEqual((await events())[4], [5, ["hi-IN", "ta-IN"]], "a replay changes nothing");
    assert.equal((await sendIn("lang-00004", "fr-FR")).status, 400);
    assert.equal((await sendIn("lang-00004", "en-IN", "Hi", { who: "pat_2", space: "personal_pat_2" })).status, 404, "only the owner can switch");
    assert.equal((await sendIn("lang-00004", "en-IN", "Hi", { consentVersion: "old" })).status, 412);
    assert.equal((await events()).length, 6);

    onReply = async () => new Response("no", { status: 401 });
    await sendIn("lang-00005", "en-IN");
    await sendIn("lang-00005", "en-IN");
    assert.deepEqual((await events()).at(-1), [7, ["ta-IN", "en-IN"]]);
    await sendIn("lang-00005", "kn-IN");
    assert.deepEqual((await events()).at(-1), [7, ["ta-IN", "kn-IN"]], "a retry in a third language is one switch");
    await sendIn("lang-00005", "ta-IN");
    assert.deepEqual((await events()).at(-1), none(7), "a retry in the old language is no switch");
    onReply = answer("Reply.");
    await sendIn("lang-00005", "en-IN");
    assert.deepEqual((await events()).slice(-2), [[7, ["ta-IN", "en-IN"]], none(8)]);
    assert.deepEqual(await events("&before=8&limit=2"), [none(6), [7, ["ta-IN", "en-IN"]]], "a page keeps its switch");
    const switches = () => logs.filter((l) => l.startsWith("Chat language switched"));
    for (let i = 0; i < 50 && switches().length < 4; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(switches().map((l) => JSON.parse(l.slice("Chat language switched ".length))), [
      ["hi-IN", "ta-IN"], ["ta-IN", "en-IN"], ["ta-IN", "kn-IN"], ["ta-IN", "en-IN"],
    ].map(([from, to]) => ({ conversationId: c8, from, to })), "one log line for each change");
    assert.ok(!logs.join().includes("PRIVATEWORDS"), "logs hold no message text");

    {
      const left = 60_000 - (Date.now() % 60_000);
      if (left < 15_000) await new Promise((r) => setTimeout(r, left + 50));
      const pat2 = { who: "pat_2", space: "personal_pat_2" };
      await db.prepare("INSERT INTO voice_rate_limits(bucket,window,count) VALUES ('chat-send:pat_2',1,20)").run();
      const chats = await Promise.all(Array.from({ length: 22 }, () => open("pat_2", "personal_pat_2")));
      const sent = await Promise.all(chats.map((id, i) => send(id, `limit-${String(i).padStart(5, "0")}`, "Hello", pat2)));
      assert.equal(sent.filter((r) => r.status === 200).length, 20, "20 messages a minute, also in parallel");
      const over = sent.findIndex((r) => r.status === 429);
      const { reason, retryAfterMs } = sent[over].data;
      assert.ok(reason === "busy" && retryAfterMs > 0 && retryAfterMs <= 60_000, JSON.stringify(sent[over].data));
      assert.deepEqual((await read(chats[over], "pat_2", "personal_pat_2")).data.messages, [], "a refused message is not saved");
      const rows = async () => (await db.prepare("SELECT count FROM voice_rate_limits WHERE bucket='chat-send:pat_2'").all()).results;
      assert.deepEqual(await rows(), [{ count: 20 }], "older minutes are deleted");
      const fine = sent.findIndex((r) => r.status === 200);
      assert.equal(last(await send(chats[fine], `limit-${String(fine).padStart(5, "0")}`, "Hello", pat2)).data.replay, true, "a finished message still replays");
      await db.prepare("DELETE FROM conversation_messages WHERE conversation_id=? AND role='assistant'").bind(chats[fine]).run();
      assert.equal(last(await send(chats[fine], `limit-${String(fine).padStart(5, "0")}`, "Hello", pat2)).data.replay, false, "a saved message can be retried");
      assert.deepEqual(await rows(), [{ count: 20 }], "retries do not count");
      assert.equal((await send(c5, "limit-other", "Hello", { who: "pat_3", space: "personal_pat_3" })).status, 200, "another person is not affected");
      await db.prepare("UPDATE voice_rate_limits SET window=window-1 WHERE bucket='chat-send:pat_2'").run();
      assert.equal((await send(chats[over], `limit-${String(over).padStart(5, "0")}`, "Hello", pat2)).status, 200, "it goes through a minute later");
    }

    let deletedPass;
    onReply = async (j) => { deletedPass = j.pass; return streamed([["text", { text: "Partial" }]]); };
    const c7 = await open();
    await send(c7, "delete-0001", "Delete me");
    assert.equal((await api("pat_1", `${base}/${c7}${q()}`, "DELETE")).data.deleted, 1);
    assert.equal((await turn(deletedPass, "Revived")).status, 409, "a deleted conversation cannot come back");
    assert.equal((await read(c7)).status, 404);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM conversation_messages WHERE conversation_id=?").bind(c7).first()).n, 0);

    await db.prepare("UPDATE conversations SET expires_ms=? WHERE id IN (?,?)").bind(Date.now() - 1, c6, c8).run();
    assert.equal((await read(c6)).status, 404, "expired conversations are denied at once");
    assert.equal((await send(c6, "expired-001", "Hello")).status, 404);
    assert.ok(!(await api("pat_1", base + q())).data.conversations.some((c) => c.id === c6));
    const cron = await mf.getWorker();
    await cron.scheduled({ cron: "0 3 * * *" });
    const left = () => db.prepare("SELECT (SELECT COUNT(*) FROM conversations WHERE id=?1)+(SELECT COUNT(*) FROM conversation_messages WHERE conversation_id=?1) AS n").bind(c6).first();
    for (let i = 0; i < 50 && (await left()).n; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal((await left()).n, 0, "the nightly job deletes expired conversations");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM conversation_messages WHERE event IS NOT NULL").first()).n, 0, "switches expire with their messages");
    assert.equal((await read(c1)).status, 200, "other conversations stay");

    const listed = (await api("pat_1", base + q())).data;
    assert.ok(listed.serverNow > 0);
    assert.deepEqual(listed.conversations.map((c) => c.lastActiveAt), listed.conversations.map((c) => c.lastActiveAt).sort((a, b) => b - a));
    assert.ok((await api("pat_1", base + q(), "DELETE")).data.deleted >= listed.conversations.length);
    assert.deepEqual((await api("pat_1", base + q())).data.conversations, []);
    assert.equal((await read(c5, "pat_3", "personal_pat_3")).status, 200, "other people's conversations stay");

    const audit = (await db.prepare("SELECT action,target_id FROM security_audit").all()).results;
    assert.ok(audit.some((a) => a.action === "chat.tool.read" && a.target_id === "get_medicines"));
    assert.ok(audit.some((a) => a.action === "chat.conversation.delete" && a.target_id === c7));
    assert.ok(audit.some((a) => a.action === "chat.conversations.delete"));
    assert.ok(audit.some((a) => a.action === "chat.book"));
    for (const word of ["question", "Delete me", "Synthetic Tablet", "Spoken"]) assert.ok(!JSON.stringify(audit).includes(word), "audit rows hold no message text");

    await setup(bare);
    assert.equal((await api("pat_1", "/v1/chat/config", "GET", undefined, undefined, bare)).data.available, false);
    const offline = (await api("pat_1", base + q(), "POST", { requestId: "bare-00001", language: "en-IN" }, undefined, bare)).data.conversation.id;
    const refused = await api("pat_1", `${base}/${offline}/messages${q()}`, "POST", { requestId: "bare-00002", text: "Hi", language: "en-IN", consentVersion: "chat-v1" }, undefined, bare);
    assert.deepEqual([refused.status, refused.data.reason, refused.data.fallback], [503, "unavailable", "device"]);

    console.log("Chat API tests passed.");
  } finally {
    await mf.dispose();
    await bare.dispose();
  }
}

module.exports = { CHAT_SECRET, jwt, makeMf, parseEvents, setup };

if (require.main === module)
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
