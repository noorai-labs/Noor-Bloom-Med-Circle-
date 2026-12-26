const assert = require("node:assert/strict");
const { generateKeyPairSync, sign, randomUUID } = require("node:crypto");
const { readFileSync, readdirSync } = require("node:fs");
const path = require("node:path");
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");

const root = path.resolve(__dirname, "..");
const issuer = "https://doctor-match-test.clerk.accounts.dev";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const space = "personal_patient";
const summary = "The report documents a test result of 12 mg/L and lists a follow-up visit.";
const referral = { summary, specialty: "Cardiology", evidence: "Refer to Cardiology." };
const review = { summarySupported: true, referralSupported: true };
const pdf = "%PDF-1.7 synthetic";
const replies = [];

function token(user) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = encode({ alg: "RS256" }) + "." + encode({
    iss: issuer, sub: user, sid: "sess_mock", exp: Math.floor(Date.now() / 1000) + 600,
  });
  return body + "." + sign("RSA-SHA256", Buffer.from(body), keys.privateKey).toString("base64url");
}

const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{
  name: "doctor-match-test",
  modules: true,
  scriptPath: path.join(root, "backend/backend-build/worker.js"),
  compatibilityDate: "2026-10-11",
  compatibilityFlags: ["nodejs_compat"],
  d1Databases: { DB: "doctor-match-" + randomUUID() },
  r2Buckets: ["FILES"],
  durableObjects: { REMINDERS: { className: "MedicineReminderScheduler", useSQLite: true } },
  bindings: {
    CLERK_JWT_KEY: keys.publicKey.export({ type: "spki", format: "pem" }),
    CLERK_ISSUER: issuer,
    ALLOWED_ORIGINS: "",
    AUTHORIZED_PARTIES: "",
    GEMINI_PRESCRIPTION_API_KEY: "synthetic",
  },
  async outboundService(request) {
    assert.equal(new URL(request.url).hostname, "generativelanguage.googleapis.com");
    const body = await request.json();
    const parts = body.contents[0].parts;
    assert.match(parts[0].text, /untrusted data/);
    assert.equal(parts[1].inlineData.data, Buffer.from(pdf).toString("base64"));
    assert.ok(replies.length, "Unexpected Gemini call");
    const reply = replies.shift();
    if (reply.tool) {
      assert.deepEqual(body.toolConfig.functionCallingConfig, { mode: "ANY", allowedFunctionNames: ["submit_report"] });
      assert.deepEqual(Object.keys(body.tools[0].functionDeclarations[0].parameters.properties).sort(),
        ["evidence", "medical", "specialty", "summary"]);
    } else {
      assert.equal(body.tools, undefined);
    }
    const part = reply.tool
      ? { functionCall: { name: "submit_report", args: reply.tool } }
      : { text: JSON.stringify(reply) };
    return Response.json({ candidates: [{ content: { parts: [part] } }] });
  },
}] }));

function request(route, { user = "patient", body, type = "application/json" } = {}) {
  const headers = { "Content-Type": type };
  if (user) headers.Authorization = "Bearer " + token(user);
  return mf.dispatchFetch("https://mock.test" + route, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined || typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function test() {
  const db = await mf.getD1Database("DB");
  const bucket = await mf.getR2Bucket("FILES");
  const migrations = path.join(root, "backend/migrations");
  for (const file of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
    const sql = readFileSync(path.join(migrations, file), "utf8").replace(/--.*$/gm, "").replace(/\s*\n\s*/g, " ");
    await db.exec(sql).catch((error) => { throw new Error(file, { cause: error }); });
  }

  const state = {
    profile: { name: "Synthetic", consent: true }, records: [], visits: [],
    medicines: [], consultations: [], activities: [], approved: [],
  };
  for (const id of [space, "personal_other"])
    await db.prepare("INSERT INTO care_spaces(id,state) VALUES (?,?)").bind(id, JSON.stringify(state)).run();
  for (const [user, id, role] of [
    ["patient", space, "Patient"], ["other", space, "Patient"], ["other", "personal_other", "Patient"], ["family", space, "Family"],
  ])
    await db.prepare("INSERT INTO memberships(user_id,space_id,role) VALUES (?,?,?)").bind(user, id, role).run();

  const schedule = JSON.stringify([{ day: "Mon", enabled: true, startTime: "09:00", endTime: "10:00" }]);
  for (const [id, user, kind, specialty, expiry, available, fullName] of [
    ["01", "doc1", "Doctor", "Cardiology", "9999-12-31", true, "Doctor One"],
    ["03", "nurse", "Nurse", "Cardiology", "9999-12-31", true, "Nurse"],
    ["04", "near", "Doctor", "Paediatric Cardiology", "9999-12-31", true, "Near"],
    ["05", "old", "Doctor", "Cardiology", "2000-01-01", true, "Expired"],
    ["06", "off", "Doctor", "Cardiology", "9999-12-31", false, "Unavailable"],
    ["07", "nameless", "Doctor", "Cardiology", "9999-12-31", true, ""],
    ["08", "doc2", "Doctor", "cardiology", "9999-12-31", true, "Doctor Two"],
    ["09", "doc3", "Doctor", "Cardiology", "9999-12-31", true, "Doctor Three"],
    ["10", "doc4", "Doctor", "Cardiology", "9999-12-31", true, "Doctor Four"],
  ]) {
    await db.prepare("INSERT INTO verification_applications(id,user_id,kind,status,details,valid_until) VALUES (?,?,?,'Approved',?,?)")
      .bind(id, user, kind, JSON.stringify({ fullName, specialty }), expiry).run();
    if (available)
      await db.prepare("INSERT OR IGNORE INTO doctor_availability(user_id,schedule) VALUES (?,?)").bind(user, schedule).run();
  }

  replies.push({ medical: true });
  const validationOnly = await request("/v1/files?validateMedical=1&space=" + space, { body: pdf, type: "application/pdf" });
  assert.equal(validationOnly.status, 200, await validationOnly.clone().text());
  const validationOnlyId = (await validationOnly.json()).fileId;
  replies.push({ tool: { medical: true, ...referral } });
  const upload = await request("/v1/files?validateMedical=1&summarize=1&space=" + space, { body: pdf, type: "application/pdf" });
  assert.equal(upload.status, 200, await upload.clone().text());
  const { fileId, ...uploadFields } = await upload.json();
  assert.deepEqual(Object.keys(uploadFields).sort(), ["mime", "name"]);
  assert.equal(replies.length, 0);

  const legacyId = randomUUID();
  const negatedId = randomUUID();
  for (const id of [legacyId, negatedId])
    await bucket.put(space + "/" + id, pdf, { httpMetadata: { contentType: "application/pdf" } });
  state.records = [{ id: "validation-only", fileId: validationOnlyId }, { id: "new", fileId }, { id: "legacy", fileId: legacyId }, { id: "negated", fileId: negatedId }];
  await db.prepare("UPDATE care_spaces SET state=?").bind(JSON.stringify(state)).run();
  const endpoint = (id, target = space) => "/v1/records/" + id + "/doctor-match?space=" + target;

  assert.equal((await request(endpoint("new"), { user: null })).status, 401);
  assert.equal((await request(endpoint("new"), { user: "family" })).status, 403);
  assert.equal((await request(endpoint("new"), { user: "other" })).status, 404);
  assert.equal((await request(endpoint("new", "personal_other"), { user: "other" })).status, 404);
  assert.equal((await request(endpoint("new"), { body: { consent: "true" } })).status, 400);
  const saved = await request(endpoint("new"));
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal(saved.headers.get("Cache-Control"), "no-store");
  const match = await saved.json();
  assert.equal(match.summary, summary);
  assert.equal(match.specialty, "Cardiology");
  assert.deepEqual(match.doctors.map(({ id }) => id), ["doc1", "doc2", "doc3"]);
  assert.deepEqual(await (await request(endpoint("new"), { body: { consent: true } })).json(), match);

  assert.equal((await request(endpoint("validation-only"))).status, 404);
  assert.equal((await request(endpoint("legacy"))).status, 404);
  assert.equal((await request(endpoint("legacy"), { user: "other", body: { consent: true } })).status, 404);
  replies.push(referral, review);
  assert.deepEqual(await (await request(endpoint("legacy"), { body: { consent: true } })).json(), match);
  assert.deepEqual(await (await request(endpoint("legacy"))).json(), match);
  assert.equal((await request(endpoint("legacy"), { user: "other" })).status, 404);

  replies.push({ ...referral, evidence: "No referral to Cardiology." }, review);
  const negated = await request(endpoint("negated"), { body: { consent: true } });
  assert.deepEqual(await negated.json(), { summary, specialty: null, doctors: [] });
  assert.equal(replies.length, 0);

  const removed = await request("/v1/actions?space=" + space, {
    body: { revision: 0, operationId: randomUUID(), action: { type: "deleteRecord", recordId: "legacy" } },
  });
  assert.equal(removed.status, 200, await removed.clone().text());
  for (let attempt = 0; attempt < 30 && await bucket.head(space + "/" + legacyId); attempt++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  for (let attempt = 0; attempt < 30 && (await bucket.list({ prefix: "record-reports/" + space + "/" + legacyId + "/" })).objects.length; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await bucket.head(space + "/" + legacyId), null);
  assert.equal((await bucket.list({ prefix: "record-reports/" + space + "/" + legacyId + "/" })).objects.length, 0);
  assert.equal((await request(endpoint("legacy"))).status, 404);
  console.log("Passed doctor-match upload, retrieval, legacy scan, isolation, filtering, and cleanup.");
}

test().finally(() => mf.dispose()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
