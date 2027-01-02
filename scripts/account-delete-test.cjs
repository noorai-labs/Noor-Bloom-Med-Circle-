const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { generateKeyPairSync, sign, randomUUID } = require("node:crypto");
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");
const root = path.resolve(__dirname, "..");
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const issuer = "https://test.clerk.accounts.dev";

function jwt(user, minutesAgo = 1) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = encode({ alg: "RS256", typ: "JWT", kid: "test-key" }) + "." + encode({
    sub: user, sid: "sess_" + user, iss: issuer, iat: now, nbf: now - 5, exp: now + 300,
    ...(minutesAgo === null ? {} : { fva: [minutesAgo, -1] }),
  });
  return body + "." + sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url");
}

// The lists the deletion works from, read from the source itself.
const lists = {};
vm.runInNewContext(
  ts.transpileModule(fs.readFileSync(path.join(root, "backend/account.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  { exports: lists, require: () => ({}) },
);
const deleted = lists.DELETED.map(([table]) => table);
const known = [...deleted, ...Object.keys(lists.KEPT), ...lists.NOT_PATIENT_DATA];

let mediaDown = false;
let duringUpload = null;
const mf = new Miniflare(convertV4MiniflareOptions({
  workers: [{
    name: "account-test",
    modules: true,
    scriptPath: path.join(root, "backend/backend-build/worker.js"),
    compatibilityDate: "2026-10-11",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: { DB: "account-test" },
    r2Buckets: ["FILES"],
    durableObjects: { REMINDERS: { className: "MedicineReminderScheduler", useSQLite: true } },
    outboundService: async (req) => {
      const url = new URL(req.url);
      if (url.hostname === "livekit.test") return mediaDown ? new Response("{}", { status: 500 }) : Response.json({});
      assert.equal(url.hostname, "generativelanguage.googleapis.com", "Tests must never call a live service");
      const hook = duringUpload;
      duringUpload = null;
      await hook?.();
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"kind":"medical_document"}' }] } }] });
    },
    bindings: {
      CLERK_JWT_KEY: publicKey.export({ type: "spki", format: "pem" }),
      CLERK_ISSUER: issuer,
      FILES_PREFIX: "main/",
      GEMINI_PRESCRIPTION_API_KEY: "mock",
      ALLOWED_ORIGINS: "",
      AUTHORIZED_PARTIES: "",
      VOICE_OPERATOR_USER_IDS: "user_operator",
      LIVEKIT_URL: "wss://livekit.test",
      LIVEKIT_API_KEY: "test-api-key",
      LIVEKIT_API_SECRET: "a".repeat(64),
      LIVEKIT_E2EE_SECRET: "b".repeat(64),
    },
  }],
}));

async function call(user, endpoint, { method = "GET", body, minutesAgo, type = "application/json" } = {}) {
  const response = await mf.dispatchFetch("http://test" + endpoint, {
    method,
    headers: { Authorization: "Bearer " + jwt(user, minutesAgo), "Content-Type": type },
    body: body === undefined || type !== "application/json" ? body : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}
const remove = (user, confirm = "DELETE", minutesAgo) =>
  call(user, "/v1/account/delete", { method: "POST", body: { confirm }, minutesAgo });

async function main() {
  const db = await mf.getD1Database("DB");
  const bucket = await mf.getR2Bucket("FILES");
  const run = (sql, ...values) => db.prepare(sql).bind(...values).run();
  const all = async (sql, ...values) => (await db.prepare(sql).bind(...values).all()).results;
  const insert = (table, row) =>
    run(`INSERT INTO ${table}(${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`, ...Object.values(row));
  for (const sql of fs.readdirSync(path.join(root, "backend/migrations")).filter((f) => f.endsWith(".sql")).sort()
    .map((f) => fs.readFileSync(path.join(root, "backend/migrations", f), "utf8")).join(";").split(";")
    .map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, "").trim()))
    await db.prepare(sql).run();

  // Fails when a migration adds a table that the deletion does not know about.
  const tables = (await all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'"))
    .map((t) => t.name);
  const unknown = (names) => names.filter((name) => !known.includes(name));
  assert.deepEqual(unknown(tables), [], "Add each new table to DELETED, KEPT or NOT_PATIENT_DATA in backend/account.ts");
  assert.deepEqual(unknown([...tables, "new_user_table"]), ["new_user_table"]);
  assert.deepEqual(known.filter((name) => !tables.includes(name)), []);
  assert.equal(new Set(known).size, known.length);
  for (const table of ["voice_usage_events", "chat_usage", "voice_daily_spend"])
    assert.deepEqual(
      (await all(`SELECT name FROM pragma_table_info('${table}')`)).filter((c) => /user|actor|space/.test(c.name)), [],
      table + " is kept, so it must not name a person",
    );

  const now = Date.now();
  const soon = new Date(now + 2 * 86400000).toISOString().slice(0, 10);
  await insert("verification_applications", {
    id: "app_doc", user_id: "user_doc", kind: "Doctor", status: "Approved", details: "{}", valid_until: "9999-12-31",
  });
  assert.equal((await call("user_doc", "/v1/spaces")).status, 200);
  await insert("organizations", { id: "org_t", name: "Test org" });
  await insert("voice_workers", { id: "w1", state: "ready", max_calls: 4, last_seen_ms: now });
  await insert("voice_daily_spend", { day: soon, currency: "INR", reserved_micros: 14, settled_micros: 0 });

  // Puts a row for this person in every table that a deletion clears.
  async function seed(user) {
    const space = "personal_" + user;
    assert.equal((await call(user, "/v1/spaces")).status, 200);
    const file = randomUUID();
    const visit = (id, status, time) => ({
      id: id + user, providerId: "user_doc", providerKind: "Doctor", date: soon, time, service: "Online Consultation",
      frequency: "One visit", address: "Secret street", reason: "Secret reason", status, checklist: [], notes: "",
    });
    const state = JSON.parse((await all("SELECT state FROM care_spaces WHERE id=?", space))[0].state);
    state.profile.name = "Name of " + user;
    state.visits = [visit("v1", "Confirmed", user === "user_gone" ? "10:00 AM" : "11:30 AM"), visit("v2", "Completed", "09:00 AM")];
    state.records = [{ id: "rec" + user, name: "Report", category: "Lab", date: soon, detail: "", fileId: file }];
    await run("UPDATE care_spaces SET state=? WHERE id=?", JSON.stringify(state), space);
    for (const v of state.visits)
      await insert("appointment_slots", {
        id: "slot_" + v.id, provider_id: "user_doc", date: v.date, time: v.time, space_id: space, visit_id: v.id, status: v.status,
      });
    await insert("memberships", { user_id: "user_doc", space_id: space, role: "Doctor", provider_id: "user_doc" });
    await insert("attachments", { id: file, space_id: space, name: "report.pdf", mime: "application/pdf", size: 1 });
    await insert("record_versions", { space_id: space, record_id: "rec" + user, version: 1, metadata: "{}", actor_id: user, reason: "Original" });
    await insert("completed_operations", { space_id: space, operation_id: randomUUID() });
    await insert("workspace_organizations", { space_id: space, organization_id: "org_t", name: "Space of " + user });
    await insert("workspace_join_requests", { id: "join" + user, user_id: "user_doc", space_id: space, organization_id: "org_t", status: "Pending" });
    await insert("provider_favorites", { user_id: user, provider_id: "user_doc" });
    for (const kind of ["tts:", "record-upload:", "record-scan:", "call-join:", "chat-send:"])
      await insert("voice_rate_limits", { bucket: kind + user, window: 1, count: 1 });
    await insert("reminder_settings", { user_id: user, space_id: space, preferences: "{}" });
    await insert("reminder_devices", {
      id: randomUUID(), user_id: user, session_id: "old_" + user, space_id: space, owner_tag: "t", token: "ExponentPushToken[" + user + "]",
      mode: "server", timezone: "Asia/Kolkata", active_since: 1, updated_at: 1,
    });
    await insert("reminder_deliveries", {
      id: "del" + user, device_id: "d", user_id: user, space_id: space, medicine_id: "m", due_at: now, status: "failed", next_attempt: 0, created_at: now,
    });
    await insert("reminder_revoked_sessions", { user_id: user, session_id: "old_" + user });
    await insert("consultation_calls", {
      space_id: space, visit_id: "v2" + user, room_id: "room_" + user, schedule_key: "k", ends_at: now - 1000, created_at: 1,
      state: user === "user_gone" ? "open" : "closed", // The nightly job also closes expired calls.
    });
    await insert("consultation_call_participants", { room_id: "room_" + user, user_id: user, session_id: "s", identity: "i", last_issued: 1 });
    await insert("consultation_call_slots", { slot: user === "user_gone" ? 1 : 2, room_id: "room_" + user, reserved_at: now });
    const chat = "cc_chat_" + user, voice = "vs_voice_" + user;
    await insert("conversations", {
      id: chat, user_id: user, space_id: space, request_id: "r", language: "en-IN", created_ms: 1, last_active_ms: 1, expires_ms: now + 1e9,
    });
    await insert("conversation_messages", { conversation_id: chat, seq: 1, request_id: "r", role: "user", channel: "chat", text: "Secret text of " + user, created_ms: 1 });
    await insert("chat_usage", { request_id: "req_" + user, conversation_id: chat, provider: "p", model: "m", input_tokens: 5, output_tokens: 6, outcome: "ok", created_ms: 1 });
    await insert("voice_sessions", {
      id: voice, user_id: user, auth_session_id: "s", space_id: space, language: "en-IN", consent_version: "c", request_id: "r", worker_id: "w1",
      generation: 1, state: "released", lease_expires_ms: now - 1000, deadline_ms: now, created_ms: 1, route_version: 1, price_version: 1,
      asr_provider: "a", llm_provider: "l", tts_provider: "t", conversation_id: chat,
    });
    await insert("voice_tickets", { nonce: "n" + user, session_id: voice, generation: 1, expires_ms: 1 });
    await insert("voice_budgets", { session_id: voice, currency: "INR", cap_micros: 100, reserved_micros: 7 });
    await insert("voice_reservations", {
      attempt_id: voice + ":1:open", session_id: voice, generation: 1, turn: 1, stage: "tts", provider: "p", model: "m",
      amount_micros: 7, day: soon, currency: "INR", state: "reserved", created_ms: 1,
    });
    await insert("voice_usage_events", {
      attempt_id: voice + ":1:used", session_id: voice, generation: 1, turn: 1, stage: "tts", provider: "p", model: "m", units: 1,
      price_version: 1, amount_micros: 3, currency: "INR", outcome: "ok", day: soon, created_ms: 1,
    });
    await insert("voice_offers", {
      id: "offer" + user, session_id: voice, generation: 1, space_id: space, provider_id: "user_doc", provider_kind: "Doctor", provider_name: "D",
      service: "s", date: soon, time: "t", time_zone: "z", currency: "INR", payload_hash: "h", state: "open", expires_ms: 1, created_ms: 1,
    });
    await insert("voice_booking_results", {
      operation_id: "op" + user, session_id: voice, offer_id: "offer" + user, payload_hash: "h", visit_id: "v1" + user, status: "Confirmed", created_ms: 1,
    });
    const doc = randomUUID();
    await insert("verification_applications", { id: "app" + user, user_id: user, kind: "Patient", status: "Approved", details: '{"fullName":"' + user + '"}' });
    await insert("verification_documents", { id: doc, user_id: user, name: "id.pdf", mime: "application/pdf", size: 1, ready: 1 });
    await insert("verification_submission_documents", { application_id: "app" + user, submission_revision: 1, document_id: doc });
    await insert("verification_events", { application_id: "app" + user, revision: 1, actor_id: user, action: "Submitted", reason: "r", details: "{}" });
    const keys = [`main/${space}/${file}`, `main/record-reports/${space}/${file}/${user}`, `main/verification/${doc}`];
    for (const key of keys) await bucket.put(key, user);
    return { space, keys };
  }
  const gone = await seed("user_gone");
  // Same prefix on purpose: deleting user_gone must not match user_gone2.
  const other = await seed("user_gone2");

  // The deleted person also helps another patient, and a relative helps them.
  await insert("memberships", { user_id: "user_gone", space_id: other.space, role: "Family" });
  await insert("conversations", {
    id: "cc_family_chat_of_gone", user_id: "user_gone", space_id: other.space, request_id: "f", language: "en-IN", created_ms: 1, last_active_ms: 1, expires_ms: now + 1e9,
  });
  await insert("memberships", { user_id: "user_kin", space_id: gone.space, role: "Family" });
  assert.equal((await call("user_kin", "/v1/spaces")).status, 200);
  await insert("conversations", {
    id: "cc_kin_about_gone", user_id: "user_kin", space_id: gone.space, request_id: "k", language: "en-IN", created_ms: 1, last_active_ms: 1, expires_ms: now + 1e9,
  });

  const dump = async (match) => {
    const out = {};
    for (const table of tables)
      out[table] = (await all(`SELECT * FROM ${table}`)).map((row) => JSON.stringify(row)).filter(match).sort();
    return out;
  };
  const files = async () => (await bucket.list()).objects.map((o) => o.key).sort();
  const values = (where) => (where.includes("?2") ? ["user_gone", gone.space] : ["user_gone"]);
  for (const [table, where] of lists.DELETED)
    assert.equal((await all(`SELECT EXISTS(SELECT 1 FROM ${table} WHERE ${where}) AS found`, ...values(where)))[0].found, 1, "Seed a row in " + table);
  const isOther = (row) => row.includes("user_gone2") && !row.includes('"user_gone"');
  const otherBefore = await dump(isOther);

  // Refusals change nothing.
  const everything = () => dump((row) => !row.includes("care_space.read"));
  const before = await everything();
  const filesBefore = await files();
  for (const word of ["", "delete me", "Delete", null, true])
    assert.equal((await remove("user_gone", word)).status, 400);
  for (const minutesAgo of [11, -1, null]) {
    const old = await remove("user_gone", "DELETE", minutesAgo);
    assert.equal(old.status, 403);
    assert.match(old.data.error, /sign in again/);
  }
  assert.equal((await mf.dispatchFetch("http://test/v1/account/delete", { method: "POST", body: '{"confirm":"DELETE"}' })).status, 401);
  assert.equal((await call("user_gone", "/v1/account/delete")).status, 405);
  assert.equal((await remove("user_doc")).status, 409);
  assert.equal((await remove("user_operator")).status, 409);
  for (const [table, row] of [
    ["memberships", { user_id: "user_staff", space_id: other.space, role: "Nurse", provider_id: "user_staff" }],
    ["memberships", { user_id: "user_staff", space_id: other.space, role: "Admin" }],
    ["memberships", { user_id: "user_staff", space_id: other.space, role: "Patient" }],
    ["verification_applications", { id: "x", user_id: "user_staff", kind: "Nurse", status: "Submitted", details: "{}" }],
    ["verification_reviewers", { user_id: "user_staff" }],
    ["organization_admins", { user_id: "user_staff", organization_id: "org_t" }],
  ]) {
    await insert(table, row);
    assert.equal((await remove("user_staff")).status, 409, table + " " + (row.role || ""));
    await run(`DELETE FROM ${table} WHERE user_id='user_staff'`);
  }
  await run("UPDATE consultation_calls SET ends_at=? WHERE space_id=?", now + 600000, gone.space);
  assert.match((await remove("user_gone")).data.error, /consultation call is open/);
  await run("UPDATE consultation_calls SET ends_at=? WHERE space_id=?", now - 1000, gone.space);
  await run("UPDATE voice_sessions SET state='active',lease_expires_ms=? WHERE user_id='user_gone'", now + 600000);
  assert.match((await remove("user_gone")).data.error, /voice call is open/);
  await run("UPDATE voice_sessions SET state='released',lease_expires_ms=? WHERE user_id='user_gone'", now - 1000);
  await run("UPDATE appointment_slots SET status='In Progress' WHERE visit_id='v1user_gone'");
  assert.match((await remove("user_gone")).data.error, /visit is in progress/);
  await run("UPDATE appointment_slots SET status='Confirmed' WHERE visit_id='v1user_gone'");
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await files(), filesBefore);

  // Wake the reminder scheduler, so that it holds something to wipe.
  assert.equal((await call("user_gone", "/v1/reminders?space=" + gone.space)).status, 200);

  // First failure: the call server is down, before any file is touched.
  const doctorSpaces = async () => (await call("user_doc", "/v1/spaces")).data.map((s) => s.id);
  assert.ok((await doctorSpaces()).includes(gone.space));
  mediaDown = true;
  const failed = await remove("user_gone");
  assert.equal(failed.status, 503);
  assert.match(failed.data.error, /has not finished/);
  mediaDown = false;
  const progress = async () => (await all("SELECT completed_ms FROM account_deletions WHERE user_id='user_gone'"))[0];
  assert.equal((await progress()).completed_ms, null);

  // The account is closed at once: no reads or writes, no access for others, slots free.
  for (const [endpoint, options] of [
    ["/v1/spaces"],
    ["/v1/state"],
    ["/v1/actions?space=" + gone.space, { method: "POST", body: { revision: 0, action: { type: "read" }, operationId: randomUUID() } }],
    ["/v1/files?validateMedical=1", { method: "POST", body: "%PDF-", type: "application/pdf" }],
    ["/v1/chat/conversations?space=" + gone.space, { method: "POST", body: { requestId: "abcdefgh", language: "en-IN" } }],
    ["/v1/reminders?space=" + gone.space, { method: "POST", body: { preferences: {}, revision: 1 } }],
    ["/v1/verification/documents?consent=1", { method: "POST", body: "%PDF-", type: "application/pdf" }],
    ["/v1/providers/user_doc/favorite", { method: "PUT" }],
  ]) {
    const refused = await call("user_gone", endpoint, options);
    assert.equal(refused.status, 403, endpoint);
    assert.match(refused.data.error, /was deleted/);
  }
  assert.equal((await call("user_kin", "/v1/state?space=" + gone.space)).status, 403);
  assert.ok(!(await doctorSpaces()).includes(gone.space));
  assert.deepEqual(await all("SELECT id FROM appointment_slots WHERE space_id=?", gone.space), []);
  const dashboard = async () => (await call("user_doc", "/v1/state?space=doctor_dashboard_user_doc")).data.state.visits;
  const cancelled = await dashboard();
  assert.equal(cancelled.length, 1);
  assert.deepEqual([cancelled[0].status, cancelled[0].date, cancelled[0].time], ["Cancelled", soon, "10:00 AM"]);
  assert.doesNotMatch(JSON.stringify(cancelled), /user_gone|Secret/);

  // Second failure: the files are gone but the rows cannot be deleted. The nightly job finishes it.
  await db.prepare("CREATE TRIGGER stop_rows BEFORE DELETE ON care_spaces BEGIN SELECT RAISE(ABORT,'test'); END").run();
  assert.equal((await remove("user_gone", "DELETE", 60)).status, 503, "A retry needs no new sign-in");
  assert.deepEqual((await files()).filter((key) => gone.keys.includes(key)), []);
  assert.equal((await all("SELECT COUNT(*) AS n FROM verification_documents WHERE user_id='user_gone'"))[0].n, 1);
  assert.equal((await progress()).completed_ms, null);
  await db.prepare("DROP TRIGGER stop_rows").run();
  const worker = await mf.getWorker();
  await worker.scheduled({ cron: "0 3 * * *" });
  for (let i = 0; i < 100 && !(await progress()).completed_ms; i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok((await progress()).completed_ms, "The nightly job must finish the deletion");
  assert.deepEqual(await remove("user_gone"), { status: 200, data: { deleted: true } });

  // Nothing about the person is left anywhere, except in the two lists that are kept on purpose.
  const isGone = (row) => /user_gone(?!2)/.test(row);
  for (const [table, rows] of Object.entries(await dump(isGone))) {
    if (!["security_audit", "account_deletions"].includes(table)) assert.deepEqual(rows, [], table);
  }
  assert.deepEqual(await all("SELECT id FROM conversations WHERE id='cc_kin_about_gone'"), []);
  assert.deepEqual(await files(), filesBefore.filter((key) => !gone.keys.includes(key)));
  assert.equal((await all("SELECT COUNT(*) AS n,SUM(amount_micros) AS total FROM voice_usage_events"))[0].total, 3 + 3 + 7);
  assert.equal((await all("SELECT SUM(input_tokens) AS n FROM chat_usage"))[0].n, 10);
  assert.deepEqual(await all("SELECT reserved_micros,settled_micros FROM voice_daily_spend"), [{ reserved_micros: 7, settled_micros: 7 }]);
  assert.deepEqual(await all("SELECT action FROM security_audit WHERE action LIKE 'account.%' ORDER BY id"), [
    { action: "account.delete.start" }, { action: "account.delete.done" },
  ]);
  assert.equal((await dashboard()).length, 1, "A retry must not repeat the cancellation");
  assert.deepEqual((await all("PRAGMA foreign_key_check")), []);

  // The other patient has every row and file as before.
  assert.deepEqual(await dump(isOther), otherBefore);
  assert.equal((await call("user_gone2", "/v1/state")).data.state.profile.name, "Name of user_gone2");

  // The same id gets nothing back, and a late wake-up cannot revive the reminder scheduler.
  assert.equal((await call("user_gone", "/v1/spaces")).status, 403);
  assert.deepEqual(await all("SELECT id FROM care_spaces WHERE id=?", gone.space), []);
  const reminders = await mf.getDurableObjectNamespace("REMINDERS");
  const wake = await reminders.get(reminders.idFromName(JSON.stringify(["user_gone", gone.space]))).fetch("https://reminders/internal", {
    method: "POST", body: JSON.stringify({ user: "user_gone", space: gone.space, operation: "wake" }),
  });
  assert.equal(wake.status, 410);

  // An upload that is already running when the account is deleted leaves no file or row.
  assert.equal((await call("user_race", "/v1/spaces")).status, 200);
  duringUpload = async () => assert.equal((await remove("user_race")).status, 200);
  const raced = await call("user_race", "/v1/files?validateMedical=1&summarize=1&name=a.pdf", { method: "POST", body: "%PDF-1", type: "application/pdf" });
  assert.equal(duringUpload, null);
  assert.notEqual(raced.status, 200);
  assert.deepEqual((await files()).filter((key) => key.includes("user_race")), []);
  assert.deepEqual(await all("SELECT id FROM care_spaces WHERE id='personal_user_race'"), []);

  console.log("Passed: account deletion clears every row and file, spares others, resumes after failures and refuses staff, live calls and later writes.");
}
main().then(() => mf.dispose(), async (error) => {
  console.error(error);
  await mf.dispose();
  process.exitCode = 1;
});
