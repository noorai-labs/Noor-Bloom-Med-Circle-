const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
module.exports = async ({ db, request, mf, until, prescription, scans }) => {
  const pdf = "%PDF-1.7 synthetic";
  const upload = (user, space) =>
    request(user, "/v1/files?validateMedical=1&space=" + space, "POST", pdf, "application/pdf");
  const spaceOf = async (user) => (await request(user, "/v1/state")).data.spaceId;

  const space = await spaceOf("files_patient");
  const shared = await spaceOf("files_other");
  await db.prepare("INSERT INTO memberships(user_id,space_id,role) VALUES ('files_patient',?,'Patient')").bind(shared).run();
  const burst = await Promise.all(Array.from({ length: 9 }, (_, i) => upload("files_patient", i % 2 ? space : shared)));
  assert.equal(burst.filter((r) => r.status === 200).length, 6, "parallel uploads share one personal limit across care spaces");
  const refused = burst.filter((r) => r.status === 429);
  assert.equal(refused.length, 3);
  assert.match(refused[0].data.error, /limit of 6 record uploads.*tomorrow/);
  assert.equal((await upload("files_other", shared)).status, 200, "one person's limit does not block another");
  await db.prepare("UPDATE voice_rate_limits SET window=window-1 WHERE bucket='record-upload:files_patient'").run();
  assert.equal((await upload("files_patient", space)).status, 200, "the limit resets the next day");

  const bucket = await mf.getR2Bucket("FILES");
  const key = (target, id) => "main/" + target + "/" + id;
  const report = (target, id) => "main/record-reports/" + target + "/" + id + "/files_patient";
  async function store(target, age) {
    const id = randomUUID();
    await bucket.put(key(target, id), pdf);
    await bucket.put(report(target, id), "{}");
    await db.prepare("INSERT INTO attachments(id,space_id,name,mime,size,created_at) VALUES (?,?,'f','application/pdf',1,datetime('now',?))")
      .bind(id, target, age).run();
    return id;
  }
  const exists = async (target, id) => [
    !!(await bucket.head(key(target, id))),
    !!(await bucket.head(report(target, id))),
    !!(await db.prepare("SELECT 1 FROM attachments WHERE id=?").bind(id).first()),
  ];
  const kept = [true, true, true], gone = [false, false, false];
  const setState = (target, state) =>
    db.prepare("UPDATE care_spaces SET state=? WHERE id=?").bind(state, target).run();
  const nightly = async () => (await mf.getWorker()).scheduled({ cron: "0 3 * * *" });
  const { state } = (await request("files_patient", "/v1/state")).data;

  const scanned = await store(space, "-1 minute");
  await bucket.put(key(space, scanned), Buffer.from(prescription, "base64"), { httpMetadata: { contentType: "image/png" } });
  await setState(space, JSON.stringify({ ...state, records: [{ id: "scan", fileId: scanned, category: "Prescription" }] }));
  const day = Number(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10).replaceAll("-", ""));
  await db.prepare("INSERT INTO voice_rate_limits(bucket,window,count) VALUES ('record-scan:files_patient',?,29)").bind(day).run();
  const scan = () => request("files_patient", "/v1/records/scan/scan-prescription?space=" + space, "POST", { consent: true });
  assert.equal((await scan()).status, 200);
  const calls = scans();
  const limited = await scan();
  assert.equal(limited.status, 429);
  assert.match(limited.data.error, /limit of 30 record scans/);
  assert.equal(scans(), calls, "a refused scan must not reach the paid service");

  const referenced = await store(space, "-3 days");
  const versioned = await store(space, "-3 days");
  const fresh = await store(space, "-23 hours");
  const first = await store(space, "-5 days");
  const late = await store(space, "-4 days");
  const orphan = await store(space, "-25 hours");
  const elsewhere = [];
  for (const [i, broken] of ["{", "", "null", "{}", '{"records":{}}', '{"records":null}'].entries()) {
    const target = await spaceOf("files_broken_" + i);
    await setState(target, broken);
    elsewhere.push([target, await store(target, "-3 days")]);
  }
  const records = [{ id: "kept", fileId: referenced }];
  await setState(space, JSON.stringify({ ...state, records }));
  await db.prepare("INSERT INTO record_versions(space_id,record_id,version,metadata,actor_id,reason) VALUES (?,'old',1,?,'files_patient','test')")
    .bind(space, JSON.stringify({ id: "old", fileId: versioned })).run();
  await db.prepare(
    `CREATE TRIGGER late_save AFTER UPDATE ON attachments WHEN NEW.id='${first}' BEGIN
       UPDATE care_spaces SET state='${JSON.stringify({ ...state, records: [...records, { id: "late", fileId: late }] })}' WHERE id='${space}'; END`,
  ).run();
  await nightly();
  await until(async () => String(await exists(space, orphan)) === String(gone));
  assert.deepEqual(await exists(space, first), gone);
  assert.deepEqual(await exists(space, referenced), kept, "a file in a record survives");
  assert.deepEqual(await exists(space, versioned), kept, "a file in the record history survives");
  assert.deepEqual(await exists(space, fresh), kept, "a fresh upload survives");
  assert.deepEqual(await exists(space, late), kept, "a record saved after the file was selected keeps its file");
  for (const [target, id] of elsewhere)
    assert.deepEqual(await exists(target, id), kept, "unreadable state deletes nothing");
  await db.prepare("DROP TRIGGER late_save").run();

  const save = (user, target, fileId) =>
    request(user, "/v1/actions?space=" + target, "POST", {
      revision: 0,
      operationId: randomUUID(),
      action: { type: "record", record: { name: "Race", category: "Lab report", date: "2026-01-01", detail: "Race", mime: "application/pdf", fileId } },
    });
  const claimedSpace = await spaceOf("files_claimed");
  const claimed = await store(claimedSpace, "-1 hour");
  await db.prepare("UPDATE attachments SET deleting=1 WHERE id=?").bind(claimed).run();
  assert.equal((await save("files_claimed", claimedSpace, claimed)).status, 403, "a file being deleted cannot be saved to a record");

  const racers = [];
  for (let i = 0; i < 20; i++) {
    const target = await spaceOf("files_race_" + i);
    racers.push(["files_race_" + i, target, await store(target, "-2 days")]);
  }
  const cleaning = nightly();
  const saves = await Promise.all(racers.map((racer) => save(...racer)));
  await cleaning;
  await until(async () => !(await db.prepare("SELECT 1 FROM attachments WHERE deleting=1").first()));
  for (const [i, [, target, id]] of racers.entries())
    if (saves[i].status === 200)
      assert.deepEqual(await exists(target, id), kept, "a saved record never loses its file");
    else assert.ok([403, 409].includes(saves[i].status), JSON.stringify(saves[i].data));

  const owner = "files_delete";
  const target = await spaceOf(owner);
  const [solo, twice, busy] = [await store(target, "-1 hour"), await store(target, "-1 hour"), await store(target, "-1 hour")];
  const base = (await request(owner, "/v1/state")).data.state;
  await setState(target, JSON.stringify({ ...base, records: [
    { id: "solo", fileId: solo }, { id: "one", fileId: twice }, { id: "two", fileId: twice }, { id: "busy", fileId: busy },
  ] }));
  await db.prepare("INSERT INTO record_versions(space_id,record_id,version,metadata,actor_id,reason) VALUES (?,'solo',1,?,?,'test')")
    .bind(target, JSON.stringify({ id: "solo", fileId: solo }), owner).run();
  const remove = async (recordId, revision, operationId = randomUUID()) =>
    request(owner, "/v1/actions?space=" + target, "POST", {
      revision: revision ?? (await request(owner, "/v1/state")).data.revision,
      operationId,
      action: { type: "deleteRecord", recordId },
    });
  const marked = async (id) =>
    (await db.prepare("SELECT deleting FROM attachments WHERE id=?").bind(id).first())?.deleting;
  const rowsFor = async (table, where, value) =>
    (await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE space_id=? AND ${where}=?`).bind(target, value).first()).n;

  assert.equal((await remove("busy", 99)).status, 409);
  for (const outcome of ["RAISE(IGNORE)", "RAISE(ABORT,'synthetic')"]) {
    await db.prepare(`CREATE TRIGGER lost_save BEFORE UPDATE ON care_spaces WHEN NEW.id='${target}' BEGIN SELECT ${outcome}; END`).run();
    const operation = randomUUID();
    assert.ok((await remove("busy", undefined, operation)).status >= 409, "the save must not succeed");
    await db.prepare("DROP TRIGGER lost_save").run();
    assert.equal(await rowsFor("completed_operations", "operation_id", operation), 0);
  }
  assert.equal(await marked(busy), 0, "a conflicting or failed save marks nothing");
  assert.equal(await rowsFor("security_audit", "target_id", "busy"), 0);
  assert.deepEqual(await exists(target, busy), kept);

  assert.equal((await remove("one")).status, 200);
  assert.equal(await marked(twice), 0, "a file another record uses is never marked");

  await bucket.put("fail-delete/" + key(target, solo), "1");
  const soloOperation = randomUUID();
  const removed = await remove("solo", undefined, soloOperation);
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  assert.ok(!removed.data.state.records.some((r) => r.id === "solo"));
  assert.equal(await rowsFor("completed_operations", "operation_id", soloOperation), 1);
  assert.equal(await rowsFor("security_audit", "target_id", "solo"), 1);
  await until(async () => !(await bucket.head("fail-delete/" + key(target, solo))));
  assert.equal(await marked(solo), 1);
  assert.deepEqual(await exists(target, solo), kept, "the failed storage delete leaves everything for the retry");
  await bucket.put("fail-delete/" + key(target, solo), "1");
  await nightly();
  await until(async () => !(await bucket.head("fail-delete/" + key(target, solo))));
  assert.deepEqual(await exists(target, solo), kept, "a failed cleanup keeps the mark");
  await nightly();
  await until(async () => String(await exists(target, solo)) === String(gone));
  assert.deepEqual(await exists(target, twice), kept);

  assert.equal((await remove("two")).status, 200);
  await until(async () => String(await exists(target, twice)) === String(gone));
  console.log(
    "Passed: a deleted record's file is marked with the save, retried nightly after a storage failure, and kept while another record uses it.",
  );
  console.log(
    `Passed: personal daily upload and scan limits, nightly removal of unreferenced files, and safe concurrent saves (${saves.filter((r) => r.status === 200).length} of 20 saved first).`,
  );
};
