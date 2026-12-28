const assert = require("node:assert/strict");
const path = require("node:path");
const { randomUUID, createHmac } = require("node:crypto");
module.exports = async ({ db, request, mediaRooms, media, mf, asSession }) => {
  const doctor = "call_doctor",
    date = new Date(Date.now() + 330 * 60000),
    hour = date.getUTCHours();
  const day = date.toISOString().slice(0, 10),
    time = `${String(hour % 12 || 12).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
  const expiry = new Date(Date.now() + 365 * 86400000)
    .toISOString()
    .slice(0, 10);
  async function approve(user, kind) {
    await db
      .prepare(
        "INSERT INTO verification_applications(id,user_id,kind,status,details,valid_until) VALUES (?,?,?,'Approved','{}',?)",
      )
      .bind(randomUUID(), user, kind, expiry)
      .run();
  }
  await approve(doctor, "Doctor");
  const fixtures = [];
  for (let i = 0; i < 4; i++) {
    const user = "call_patient_" + i,
      snapshot = (await request(user, "/v1/state")).data,
      visit = {
        id: randomUUID(),
        providerId: "1",
        date: day,
        time,
        service: "Online Consultation",
        frequency: "Once",
        address: "",
        reason: "PRIVATE REASON",
        status: "Confirmed",
        checklist: [],
        notes: "",
      };
    snapshot.state.visits = [visit];
    await db
      .prepare("UPDATE care_spaces SET state=? WHERE id=?")
      .bind(JSON.stringify(snapshot.state), snapshot.spaceId)
      .run();
    await db
      .prepare(
        "INSERT INTO memberships(user_id,space_id,role,provider_id) VALUES (?,?,'Doctor','1')",
      )
      .bind(doctor, snapshot.spaceId)
      .run();
    await approve(user, "Patient");
    fixtures.push({
      user,
      space: snapshot.spaceId,
      visit,
      state: snapshot.state,
      path: "/v1/calls/" + visit.id,
    });
  }
  const [first] = fixtures,
    path = first.path + "/join?space=" + first.space;
  assert.equal((await request("call_intruder", path, "POST", {})).status, 403);
  await db
    .prepare(
      "INSERT INTO memberships(user_id,space_id,role) VALUES (?,?,'Family')",
    )
    .bind("call_family", first.space)
    .run();
  assert.equal((await request("call_family", path, "POST", {})).status, 403);
  await db
    .prepare(
      "UPDATE verification_applications SET status='Submitted' WHERE user_id=?",
    )
    .bind(first.user)
    .run();
  assert.equal((await request(first.user, path, "POST", {})).status, 403);
  await db
    .prepare(
      "UPDATE verification_applications SET status='Approved' WHERE user_id=?",
    )
    .bind(first.user)
    .run();
  const joins = await Promise.all(
    fixtures.map((f) =>
      request(f.user, f.path + "/join?space=" + f.space, "POST", {}),
    ),
  );
  assert.deepEqual(
    joins.map((r) => r.status).sort(),
    [200, 200, 200, 503],
    "exactly three consultation rooms may reserve capacity",
  );
  assert.equal(mediaRooms.size, 3);
  const index = joins.findIndex((r) => r.status === 200),
    fixture = fixtures[index],
    credentials = joins[index].data;
  assert.equal(credentials.encryption, "required");
  assert.equal(credentials.role, "Patient");
  assert.ok(credentials.sharedKey.length >= 32);
  assert.ok(!JSON.stringify(credentials).includes("PRIVATE REASON"));
  const [header, payload, signature] = credentials.token.split("."),
    claims = JSON.parse(Buffer.from(payload, "base64url"));
  assert.equal(
    createHmac("sha256", "a".repeat(64))
      .update(header + "." + payload)
      .digest("base64url"),
    signature,
  );
  assert.equal(claims.video.room, credentials.roomId);
  assert.equal(claims.video.roomJoin, true);
  assert.equal(claims.video.canPublishData, false);
  assert.ok(!claims.video.roomAdmin);
  assert.ok(!claims.video.roomCreate);
  assert.ok(claims.exp - claims.nbf <= 95);
  const joinedDoctor = await request(
    doctor,
    fixture.path + "/join?space=" + fixture.space,
    "POST",
    {},
  );
  assert.equal(joinedDoctor.status, 200, JSON.stringify(joinedDoctor.data));
  assert.equal(joinedDoctor.data.sharedKey, credentials.sharedKey);
  assert.equal(joinedDoctor.data.roomId, credentials.roomId);
  assert.equal(
    mediaRooms.size,
    3,
    "a second participant must share its existing slot",
  );
  assert.equal(
    (
      await request(
        fixture.user,
        fixture.path + "/status?space=" + fixture.space,
      )
    ).status,
    200,
  );
  const again = await request(fixture.user, fixture.path + "/join?space=" + fixture.space, "POST", {});
  assert.equal(again.status, 200, "a quick retry is not refused");
  assert.equal(again.data.roomId, credentials.roomId);
  assert.equal(again.data.sharedKey, credentials.sharedKey);
  const busy = fixtures[joins.findIndex((r) => r.status === 503)];
  await request(
    fixture.user,
    fixture.path + "/leave?space=" + fixture.space,
    "POST",
    {},
  );
  assert.equal(
    (
      await request(
        fixture.user,
        fixture.path + "/status?space=" + fixture.space,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        doctor,
        fixture.path + "/leave?space=" + fixture.space,
        "POST",
        {},
      )
    ).status,
    200,
  );
  assert.equal(mediaRooms.size, 2);
  assert.equal(
    (
      await request(
        busy.user,
        busy.path + "/join?space=" + busy.space,
        "POST",
        {},
      )
    ).status,
    200,
    "released slots must be reusable",
  );
  await db
    .prepare(
      "UPDATE verification_applications SET status='Suspended' WHERE user_id=?",
    )
    .bind(doctor)
    .run();
  assert.equal(
    (await request(busy.user, busy.path + "/status?space=" + busy.space))
      .status,
    403,
  );
  await db
    .prepare(
      "UPDATE verification_applications SET status='Approved' WHERE user_id=?",
    )
    .bind(doctor)
    .run();
  const cancelled = fixtures.find((f) => f !== fixture && f !== busy);
  const cancelledRoom = (
    await db
      .prepare("SELECT room_id FROM consultation_calls WHERE space_id=?")
      .bind(cancelled.space)
      .first()
  ).room_id;
  const cancellation = await request(
    cancelled.user,
    "/v1/actions?space=" + cancelled.space,
    "POST",
    {
      revision: 0,
      operationId: randomUUID(),
      action: {
        type: "status",
        visitId: cancelled.visit.id,
        status: "Cancelled",
      },
    },
  );
  assert.equal(cancellation.status, 200, JSON.stringify(cancellation.data));
  for (let i = 0; i < 30 && mediaRooms.has(cancelledRoom); i++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(
    !mediaRooms.has(cancelledRoom),
    "cancelling the appointment must delete the media room",
  );
  assert.equal(
    (
      await request(
        cancelled.user,
        cancelled.path + "/join?space=" + cancelled.space,
        "POST",
        {},
      )
    ).status,
    409,
  );
  for (const f of fixtures)
    await request(f.user, "/v1/reminders/revoke-session", "POST", {});
  for (let i = 0; i < 30 && mediaRooms.size; i++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(mediaRooms.size, 0);
  assert.equal(
    (
      await db
        .prepare("SELECT COUNT(*) AS count FROM consultation_call_slots")
        .first()
    ).count,
    0,
  );
  assert.equal(
    (
      await request(
        busy.user,
        busy.path + "/join?space=" + busy.space,
        "POST",
        {},
      )
    ).status,
    401,
  );
  const maintain = async (rooms) => {
    await db.prepare("UPDATE consultation_calls SET last_checked=0 WHERE state<>'closed'").run();
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "* * * * *" });
    for (let i = 0; i < 100; i++) {
      const left = await db
        .prepare("SELECT 1 FROM consultation_calls WHERE state<>'closed' AND last_checked=0")
        .first();
      if (!left && mediaRooms.size === rooms) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    return [...mediaRooms.keys()].sort();
  };
  for (const [i, f] of fixtures.entries()) {
    await db
      .prepare("UPDATE care_spaces SET state=? WHERE id=?")
      .bind(JSON.stringify(f.state), f.space)
      .run();
    await db
      .prepare(
        "INSERT INTO consultation_calls(space_id,visit_id,room_id,schedule_key,ends_at,created_at) VALUES (?,?,?,?,?,0) ON CONFLICT(space_id,visit_id) DO UPDATE SET room_id=excluded.room_id,state='open',ends_at=excluded.ends_at",
      )
      .bind(f.space, f.visit.id, "maintain-" + i, `${day} ${time}`, Date.now() + 3600000)
      .run();
    mediaRooms.set("maintain-" + i, { name: "maintain-" + i });
  }
  const all = [0, 1, 2, 3].map((i) => "maintain-" + i);
  assert.deepEqual(await maintain(4), all);
  await db.prepare("ALTER TABLE verification_applications RENAME TO unavailable").run();
  assert.deepEqual(await maintain(4), all, "a database error must not end a visit");
  await db.prepare("ALTER TABLE unavailable RENAME TO verification_applications").run();
  await db.prepare("UPDATE care_spaces SET state='{' WHERE id=?").bind(fixtures[0].space).run();
  await db
    .prepare("UPDATE consultation_calls SET schedule_key='moved' WHERE room_id='maintain-1'")
    .run();
  await db.prepare("DELETE FROM memberships WHERE space_id=? AND role='Patient'").bind(fixtures[2].space).run();
  await db
    .prepare("UPDATE verification_applications SET status='Suspended' WHERE user_id=?")
    .bind(fixtures[3].user)
    .run();
  assert.deepEqual(
    await maintain(1),
    ["maintain-0"],
    "real refusals close their rooms even when another row fails",
  );
  await db.prepare("UPDATE consultation_calls SET ends_at=0 WHERE room_id='maintain-0'").run();
  assert.deepEqual(await maintain(0), [], "the end time closes a call that cannot be checked");
  const [visit] = fixtures;
  await db.prepare("UPDATE care_spaces SET state=? WHERE id=?").bind(JSON.stringify(visit.state), visit.space).run();
  await db.prepare("DELETE FROM reminder_revoked_sessions WHERE user_id=?").bind(visit.user).run();
  const enter = (user) => request(user, visit.path + "/join?space=" + visit.space, "POST", {});
  const slots = async () =>
    (await db.prepare("SELECT COUNT(*) AS count FROM consultation_call_slots").first()).count;
  const failures = {
    "the media server fails": () => new Response("{}", { status: 500 }),
    "the second access check fails": async () => {
      await db.prepare("ALTER TABLE verification_applications RENAME TO unavailable").run();
    },
  };
  async function failedJoin(user, name) {
    media.onCreate = failures[name];
    const result = await enter(user);
    media.onCreate = undefined;
    if (name === "the second access check fails")
      await db.prepare("ALTER TABLE unavailable RENAME TO verification_applications").run();
    assert.equal(result.status, 500, name);
  }
  for (const name of Object.keys(failures)) {
    await failedJoin(visit.user, name);
    assert.deepEqual([mediaRooms.size, await slots()], [0, 0], "an empty call frees its slot when " + name);
  }
  const inside = await enter(visit.user);
  assert.equal(inside.status, 200, JSON.stringify(inside.data));
  for (const name of Object.keys(failures)) {
    await failedJoin(doctor, name);
    assert.ok(mediaRooms.has(inside.data.roomId), "the person inside keeps the visit when " + name);
    assert.equal((await request(visit.user, visit.path + "/status?space=" + visit.space)).status, 200);
    assert.equal(await slots(), 1);
  }
  const retried = await enter(doctor);
  assert.equal(retried.status, 200, JSON.stringify(retried.data));
  assert.equal(retried.data.roomId, inside.data.roomId, "a retry reaches the same visit");
  await db.prepare("UPDATE consultation_call_participants SET last_issued=0").run();
  const setDoctor = (status) =>
    db.prepare("UPDATE verification_applications SET status=? WHERE user_id=?").bind(status, doctor).run();
  media.onCreate = async () => void (await setDoctor("Suspended"));
  assert.equal((await enter(doctor)).status, 403);
  media.onCreate = undefined;
  await setDoctor("Approved");
  assert.deepEqual([mediaRooms.size, await slots()], [0, 0], "a definite refusal still closes the room");
  await lifecycle({ db, request, mediaRooms, media, maintain, slots, approve, asSession });
  console.log(
    "Passed: appointment call authorization, verification and suspension gates, three-room concurrency limit, room-specific short-lived tokens, shared E2EE key, leave/reuse, cancellation, logout cleanup and maintenance and failed joins that leave running visits open.",
  );
};

const MINUTE = 60000;
/** Loads a backend file in this process, so a test can stand between it and the database. */
function bundled(entry) {
  const { outputFiles } = require("esbuild").buildSync({
    entryPoints: [path.join(__dirname, "..", entry)], bundle: true, write: false, platform: "node", format: "cjs", logLevel: "error",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
/** The minute `offset` minutes from now, in India, as visits store it. */
function slotAt(offset) {
  const at = new Date(Math.floor(Date.now() / MINUTE) * MINUTE + (offset + 330) * MINUTE);
  const hour = at.getUTCHours();
  return {
    date: at.toISOString().slice(0, 10),
    time: `${String(hour % 12 || 12).padStart(2, "0")}:${String(at.getUTCMinutes()).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`,
  };
}
async function lifecycle({ db, request, mediaRooms, media, maintain, slots, approve, asSession }) {
  const doctor = "life_doctor";
  await approve(doctor, "Doctor");
  let count = 0;
  async function make(offset, { provider = doctor, ...over } = {}) {
    const user = "life_patient_" + ++count;
    const snapshot = (await request(user, "/v1/state")).data;
    const visit = {
      id: randomUUID(), providerId: provider, ...slotAt(offset), service: "Online Consultation", frequency: "Once",
      address: "", reason: "PRIVATE REASON", status: "Confirmed", checklist: [], notes: "", ...over,
    };
    snapshot.state.visits = [visit];
    snapshot.state.activities = [];
    await db.prepare("UPDATE care_spaces SET state=? WHERE id=?")
      .bind(JSON.stringify({ ...snapshot.state, session: null, joinWindow: undefined }), snapshot.spaceId).run();
    await db.prepare("INSERT INTO memberships(user_id,space_id,role,provider_id) VALUES (?,?,'Doctor',?)")
      .bind(provider, snapshot.spaceId, provider).run();
    await db.prepare("INSERT INTO appointment_slots(id,provider_id,date,time,space_id,visit_id,status) VALUES (?,?,?,?,?,?,?)")
      .bind(`slot_${snapshot.spaceId}_${visit.id}`, provider, visit.date, visit.time, snapshot.spaceId, visit.id, visit.status).run();
    await approve(user, "Patient");
    const space = snapshot.spaceId;
    const call = (who, operation, body) =>
      request(who, `/v1/calls/${visit.id}/${operation}?space=${space}`, body ? "POST" : "GET", body);
    const fixture = {
      user, space, visit, call,
      join: (who) => call(who, "join", {}),
      // Lets the next check ask LiveKit again without waiting.
      state: async (who = user) => {
        await db.prepare("UPDATE consultation_calls SET presence_at=0 WHERE space_id=?").bind(space).run();
        const result = await call(who, "state");
        assert.equal(result.status, 200, JSON.stringify(result.data));
        return result.data;
      },
      saved: async () => {
        const row = await db.prepare("SELECT state,revision FROM care_spaces WHERE id=?").bind(space).first();
        return { ...JSON.parse(row.state), revision: row.revision };
      },
      row: () => db.prepare("SELECT * FROM consultation_calls WHERE space_id=?").bind(space).first(),
      slot: () => db.prepare("SELECT * FROM appointment_slots WHERE space_id=?").bind(space).first(),
      act: async (who, action, operationId = randomUUID(), revision) =>
        request(who, "/v1/actions?space=" + space, "POST", {
          revision: revision ?? (await fixture.saved()).revision, operationId, action,
        }),
      close: async () => {
        await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.visits[0].status','Cancelled') WHERE id=?").bind(space).run();
        await db.prepare("DELETE FROM appointment_slots WHERE space_id=?").bind(space).run();
        const row = await fixture.row();
        if (row) mediaRooms.delete(row.room_id);
        await db.prepare("DELETE FROM consultation_call_slots WHERE room_id=?").bind(row?.room_id ?? "").run();
        await db.prepare("DELETE FROM consultation_calls WHERE space_id=?").bind(space).run();
      },
    };
    return fixture;
  }
  const claims = (joined) => JSON.parse(Buffer.from(joined.data.token.split(".")[1], "base64url"));
  const connect = (joined, state = "ACTIVE") => {
    assert.equal(joined.status, 200, JSON.stringify(joined.data));
    if (!media.people.has(joined.data.roomId)) media.people.set(joined.data.roomId, new Map());
    media.people.get(joined.data.roomId).set(claims(joined).sub, state);
    return joined.data;
  };
  const drop = (joined) => media.people.get(joined.data.roomId)?.delete(claims(joined).sub);
  const refusedWith = (result, status, reason) =>
    assert.deepEqual([result.status, result.data.reason], [status, reason], JSON.stringify(result.data));

  // The window: production ignores the 600 late minutes in this Worker's settings and keeps the narrower 5 early ones.
  const early = await make(7);
  const tooSoon = await early.join(early.user);
  refusedWith(tooSoon, 403, "early");
  assert.match(tooSoon.data.error, /5 minutes before your appointment until 60 minutes after/);
  const before = await early.state();
  const start = Date.parse(before.startsAt ? new Date(before.startsAt).toISOString() : "");
  assert.deepEqual([before.opensAt, before.endsAt], [start - 5 * MINUTE, start + 60 * MINUTE]);
  assert.deepEqual(
    [before.phase, before.canJoin, before.canEnd, before.canStartNow, before.patient, before.doctor, before.startedAt, before.blocked],
    ["early", false, false, false, "absent", "absent", null, null],
  );
  assert.equal((await early.state(doctor)).canStartNow, true);
  assert.deepEqual((await request(early.user, "/v1/state?space=" + early.space)).data.state.joinWindow, { early: 5, late: 60 });
  for (const [offset, phase] of [[4, "open"], [-58, "open"], [-60, "expired"]]) {
    const at = await make(offset);
    const state = await at.state();
    assert.deepEqual([state.phase, state.canJoin], [phase, phase === "open"], "starts in " + offset);
    if (phase === "expired") refusedWith(await at.join(at.user), 403, "expired");
    await at.close();
  }
  for (const status of ["Requested", "Completed", "Cancelled"]) {
    const other = await make(0, { status });
    const state = await other.state();
    assert.deepEqual([state.phase, state.visitStatus, state.canJoin, state.blocked], ["closed", status, false, null]);
    refusedWith(await other.join(other.user), 409, { Requested: "access", Completed: "completed", Cancelled: "cancelled" }[status]);
    await other.close();
  }

  // Isolation.
  await approve("life_doctor_other", "Doctor");
  for (const [who, role, provider] of [["life_doctor_other", "Doctor", "life_doctor_other"], ["life_family", "Family", ""], ["life_nurse", "Nurse", "n"]])
    await db.prepare("INSERT INTO memberships(user_id,space_id,role,provider_id) VALUES (?,?,?,?)").bind(who, early.space, role, provider).run();
  for (const who of ["life_outsider", "life_doctor_other", "life_family", "life_nurse"])
    for (const [operation, body] of [["state"], ["status"], ["join", {}], ["end", {}]]) {
      const denied = await early.call(who, operation, body);
      refusedWith(denied, 403, "access");
      assert.deepEqual(Object.keys(denied.data).sort(), ["error", "reason"]);
    }
  assert.equal((await request("life_outsider", `/v1/calls/${randomUUID()}/state?space=${early.space}`)).status, 403, "outsiders cannot probe for visits");
  await db.prepare("UPDATE verification_applications SET status='Suspended' WHERE user_id=?").bind(early.user).run();
  const mine = await early.state(), theirs = await early.state(doctor);
  assert.deepEqual([mine.needsVerification, theirs.needsVerification], [true, false], "only the unverified person is asked to act");
  assert.match(mine.blocked, /^Your identity verification/);
  assert.match(theirs.blocked, /^The patient's identity verification/);
  await early.close();

  // Joining together gives one room, and one person alone does not start the visit.
  const visit = await make(0);
  const both = await Promise.all([visit.join(visit.user), visit.join(doctor), visit.join(visit.user), visit.join(doctor)]);
  for (const joined of both) assert.equal(joined.status, 200, JSON.stringify(joined.data));
  assert.equal(new Set(both.map((joined) => joined.data.roomId)).size, 1);
  assert.deepEqual([mediaRooms.size, await slots()], [1, 1]);
  assert.equal(claims(both[0]).sub, claims(both[2]).sub, "a retry keeps the identity");
  assert.equal(claims(both[0]).name, "Patient");
  const [patientIn, doctorIn] = both;
  connect(patientIn);
  connect(doctorIn, "JOINING");
  let state = await visit.state(doctor);
  assert.deepEqual([state.patient, state.doctor, state.startedAt, state.visitStatus, state.canEnd], ["present", "absent", null, "Confirmed", true]);
  assert.equal((await visit.saved()).visits[0].status, "Confirmed", "one person alone does not start the visit");

  // Waiting people share LiveKit checks.
  await visit.state();
  const lists = media.lists;
  await Promise.all([visit.call(visit.user, "state"), visit.call(doctor, "state"), visit.call(visit.user, "status")]);
  assert.equal(media.lists, lists, "polls within a few seconds reuse the last answer");

  // The first meeting starts the visit once, while the patient is saving something else.
  connect(doctorIn);
  const old = (await visit.saved()).revision;
  await db.prepare("UPDATE consultation_calls SET presence_at=0").run();
  let edits = 0;
  media.onList = async () => {
    media.onList = undefined;
    // Lands while the check is running, so its revision is older than this edit.
    const edit = await visit.act(visit.user, { type: "issue", subject: "During the start" });
    assert.equal(edit.status, 200, JSON.stringify(edit.data));
    edits++;
  };
  const polls = await Promise.all([
    visit.call(visit.user, "state"), visit.call(doctor, "status"), visit.call(doctor, "state"),
    ...Array.from({ length: 4 }, async (_, i) => {
      const edit = await visit.act(visit.user, { type: "issue", subject: "Race " + i });
      if (edit.status === 200) edits++;
      else assert.match(edit.data.error, /^Care data changed/);
    }),
  ]);
  assert.equal(polls[0].status, 200);
  state = await visit.state();
  assert.deepEqual([state.patient, state.doctor, state.visitStatus, state.phase], ["present", "present", "In Progress", "open"]);
  const startedAt = state.startedAt;
  assert.ok(Math.abs(startedAt - Date.now()) < 30000);
  assert.equal((await visit.call(doctor, "status")).data.startedAt, startedAt);
  const saved = await visit.saved();
  assert.equal(saved.visits[0].status, "In Progress");
  assert.equal(saved.session, null);
  assert.equal("joinWindow" in saved, false, "the window is never stored");
  assert.equal(saved.issues.length, edits, "every accepted patient edit survives");
  assert.equal(saved.revision, old + edits + 1, "the start is one revision");
  assert.equal(saved.activities.filter((item) => item.title === "Visit in progress").length, 1);
  assert.equal((await visit.slot()).status, "In Progress");
  const audits = async (action) =>
    (await db.prepare("SELECT COUNT(*) AS count FROM security_audit WHERE space_id=? AND action=?").bind(visit.space, action).first()).count;
  assert.equal(await audits("call.start"), 1);
  const stale = await visit.act(visit.user, { type: "issue", subject: "Old revision" }, randomUUID(), old);
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /^Care data changed/, "src/cloud-save.ts reloads and resends on this wording");

  // The exact race: a patient edit is saved between the start's read and its write.
  const raced = await make(-1);
  connect(await raced.join(raced.user));
  connect(await raced.join(doctor));
  const { callRoute } = bundled("backend/calls.ts");
  let interrupted = false;
  const DB = {
    batch: (statements) => db.batch(statements),
    prepare(sql) {
      const statement = db.prepare(sql);
      if (!sql.startsWith("SELECT state,revision FROM care_spaces")) return statement;
      return {
        bind: (...values) => ({
          async first() {
            const row = await statement.bind(...values).first();
            if (!interrupted) {
              interrupted = true;
              const edit = await raced.act(raced.user, { type: "issue", subject: "In between" });
              assert.equal(edit.status, 200, JSON.stringify(edit.data));
            }
            return row;
          },
        }),
      };
    },
  };
  const realFetch = globalThis.fetch;
  const people = [...media.people.get((await raced.row()).room_id)].map(([identity, state]) => ({ identity, state }));
  globalThis.fetch = async () => Response.json({ participants: people });
  try {
    const answer = await callRoute(
      new Request(`http://test/v1/calls/${raced.visit.id}/state?space=${raced.space}`),
      { DB, LIVEKIT_URL: "wss://livekit.test", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "a".repeat(64), LIVEKIT_E2EE_SECRET: "b".repeat(64) },
      raced.user, "sess_test",
    );
    assert.ok((await answer.json()).startedAt);
  } finally {
    globalThis.fetch = realFetch;
  }
  const merged = await raced.saved();
  assert.ok(interrupted);
  assert.deepEqual([merged.issues.length, merged.visits[0].status], [1, "In Progress"], "the edit and the start both survive");
  assert.equal(merged.activities.filter((item) => item.title === "Visit in progress").length, 1);
  await raced.close();

  // A start that keeps losing the revision race is tried again by the next check and never half applied.
  const contested = await make(-1);
  connect(await contested.join(contested.user));
  connect(await contested.join(doctor));
  await db.prepare("CREATE TRIGGER lose_race BEFORE UPDATE OF state ON care_spaces WHEN NEW.state LIKE '%In Progress%' BEGIN SELECT RAISE(IGNORE); END").run();
  assert.equal((await contested.state()).startedAt, null);
  assert.deepEqual([(await contested.slot()).status, (await contested.row()).started_at], ["Confirmed", null]);
  await db.prepare("DROP TRIGGER lose_race").run();
  assert.ok((await contested.state()).startedAt);
  await contested.close();

  // LiveKit down: the last known people are kept.
  media.down = true;
  state = await visit.state();
  assert.deepEqual([state.patient, state.doctor, state.startedAt], ["present", "present", startedAt]);
  assert.equal((await visit.call(visit.user, "status")).status, 200);
  media.down = false;

  // Leaving does not end it for the other person, is safe to repeat, and rejoining keeps the start.
  drop(patientIn);
  for (let i = 0; i < 2; i++) assert.equal((await visit.call(visit.user, "leave", {})).status, 200);
  assert.equal((await visit.call(doctor, "status")).status, 200);
  state = await visit.state(doctor);
  assert.deepEqual([state.patient, state.doctor, state.phase, state.endedAt], ["left", "present", "open", null]);
  const back = await visit.join(visit.user);
  assert.deepEqual([connect(back).roomId, back.data.startedAt], [patientIn.data.roomId, startedAt]);
  drop(back);
  drop(doctorIn);
  await visit.call(visit.user, "leave", {});
  await visit.call(doctor, "leave", {});
  assert.deepEqual([mediaRooms.size, await slots(), (await visit.row()).state], [0, 0, "closed"], "the last person out closes the room");
  state = await visit.state();
  assert.deepEqual([state.patient, state.doctor, state.canJoin, state.startedAt], ["left", "left", true, startedAt]);
  const reopened = await visit.join(visit.user);
  assert.notEqual(connect(reopened).roomId, patientIn.data.roomId);
  assert.equal(reopened.data.startedAt, startedAt, "history survives a new room");

  // Two devices: the newest one is in the call, and the old one leaving late changes nothing.
  const newer = await asSession("sess_second", () => visit.join(visit.user));
  assert.equal(claims(newer).sub, claims(reopened).sub);
  refusedWith(await visit.call(visit.user, "status"), 403, "access");
  await visit.call(visit.user, "leave", {});
  assert.ok(media.people.get(newer.data.roomId).has(claims(newer).sub));
  await asSession("sess_second", async () => {
    assert.equal((await visit.call(visit.user, "status")).status, 200);
    const tab = await visit.join(visit.user);
    await visit.call(visit.user, "leave", { joinId: newer.data.joinId });
    assert.equal((await visit.call(visit.user, "status")).status, 200, "a delayed leave does not remove a newer join");
    await visit.call(visit.user, "leave", { joinId: tab.data.joinId });
    refusedWith(await visit.call(visit.user, "status"), 403, "access");
    // Why it closed: fixed words only.
    for (const [reason, action] of [
      ["lost.network", "call.leave.lost.network"],
      [undefined, "call.leave"],
      ["lost", "call.leave"],
      ["lost.network.more", "call.leave"],
      ["lost.PRIVATE REASON", "call.leave"],
      ["private.network", "call.leave"],
      [{ kind: "lost" }, "call.leave"],
    ]) {
      const { joinId } = (await visit.join(visit.user)).data;
      assert.equal((await visit.call(visit.user, "leave", { joinId, reason })).status, 200);
      const last = await db.prepare("SELECT action FROM security_audit WHERE actor_id=? ORDER BY rowid DESC LIMIT 1").bind(visit.user).first();
      assert.equal(last.action, action, "reason " + JSON.stringify(reason));
    }
  });

  // Ending.
  connect(await visit.join(visit.user));
  const live = await visit.join(doctor);
  connect(live);
  refusedWith(await visit.call(visit.user, "end", {}), 403, "access");
  assert.equal((await visit.call(doctor, "end", {})).status, 200);
  const { ended_at, ended_by } = await visit.row();
  assert.equal(ended_by, doctor);
  assert.equal((await visit.call(doctor, "end", {})).status, 200);
  assert.equal((await visit.row()).ended_at, ended_at, "ending twice keeps the first time");
  assert.equal(await audits("call.end"), 1);
  assert.deepEqual([mediaRooms.size, await slots()], [0, 0]);
  refusedWith(await visit.call(visit.user, "status"), 409, "ended");
  refusedWith(await visit.join(visit.user), 409, "ended");
  state = await visit.state();
  assert.deepEqual([state.phase, state.canJoin, state.endedAt, state.visitStatus], ["ended", false, ended_at, "In Progress"]);
  state = await visit.state(doctor);
  assert.deepEqual([state.phase, state.canJoin, state.canEnd], ["ended", true, false]);
  assert.equal((await visit.act(doctor, { type: "status", visitId: visit.visit.id, status: "Completed" })).status, 400, "notes are still required");
  const reopen = await visit.join(doctor);
  assert.deepEqual([reopen.status, reopen.data.startedAt], [200, startedAt]);
  assert.equal((await visit.state()).canJoin, true);
  assert.equal((await visit.join(visit.user)).data.roomId, reopen.data.roomId);

  // Ending while LiveKit is down still ends it, and maintenance removes the room.
  media.down = true;
  assert.equal((await visit.call(doctor, "end", {})).status, 200);
  refusedWith(await visit.call(visit.user, "status"), 409, "ended");
  media.down = false;
  assert.equal(mediaRooms.size, 1);
  await maintain(0);
  assert.deepEqual([mediaRooms.size, await slots()], [0, 0]);
  // LiveKit makes a room again for a token issued just before the end.
  const ghost = (await visit.row()).room_id;
  mediaRooms.set(ghost, { name: ghost });
  await maintain(0);
  assert.equal(mediaRooms.has(ghost), false, "a recreated room is removed");
  await visit.close();

  // A short call: both met, but nobody checked before the doctor ended it.
  const short = await make(0);
  connect(await short.join(short.user));
  connect(await short.join(doctor));
  await short.call(doctor, "end", {});
  assert.equal((await short.saved()).visits[0].status, "In Progress");
  await short.close();

  // Ending during a join leaves nothing behind.
  const crossed = await make(0);
  await crossed.join(doctor);
  media.onCreate = async () => {
    media.onCreate = undefined;
    assert.equal((await crossed.call(doctor, "end", {})).status, 200);
  };
  refusedWith(await crossed.join(crossed.user), 409, "ended");
  assert.deepEqual([mediaRooms.size, await slots()], [0, 0]);
  assert.equal((await crossed.saved()).visits[0].status, "Confirmed", "nobody met, so it can still be moved");
  await crossed.close();

  // Start now.
  const later = await make(26 * 60);
  const startNow = { type: "startNow", visitId: later.visit.id };
  await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.visits[0].rescheduleRequested',json('true')) WHERE id=?").bind(later.space).run();
  assert.match((await later.act(later.user, startNow)).data.error, /current role/);
  await db.prepare("INSERT INTO memberships(user_id,space_id,role,provider_id) VALUES ('life_doctor_other',?,'Doctor','life_doctor_other')").bind(later.space).run();
  assert.equal((await later.act("life_doctor_other", startNow)).status, 403);
  const near = await make(12);
  const clash = await later.act(doctor, startNow);
  assert.equal(clash.status, 409);
  assert.match(clash.data.error, new RegExp("another visit at " + near.visit.time));
  await near.close();
  const operationId = randomUUID();
  const moved = await later.act(doctor, startNow, operationId);
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  const now = moved.data.state.visits[0];
  assert.ok([slotAt(0).time, slotAt(-1).time].includes(now.time), now.time);
  assert.deepEqual([now.date, now.status, "rescheduleRequested" in now], [slotAt(0).date, "Confirmed", false]);
  const slot = await later.slot();
  assert.deepEqual([slot.date, slot.time], [now.date, now.time], "the old slot is free");
  assert.equal((await later.act(doctor, startNow, operationId)).headers.get("x-idempotent-replay"), "true");
  assert.equal((await later.saved()).activities.filter((item) => item.title === "Your doctor is ready now").length, 1);
  state = await later.state(doctor);
  assert.deepEqual([state.phase, state.canJoin, state.canStartNow], ["open", true, false], "an open call is joined, not started again");
  assert.equal((await later.join(later.user)).status, 200);
  const opened = (await later.row()).room_id;
  const throwOut = await later.act(doctor, startNow);
  assert.equal(throwOut.status, 400);
  assert.match(throwOut.data.error, /already open/);
  assert.equal((await later.call(later.user, "status")).status, 200, "the waiting patient stays");
  const { closeCall } = bundled("backend/calls.ts");
  await closeCall({ DB: db }, later.space, later.visit.id, now);
  assert.ok(mediaRooms.has(opened) && (await later.row()).state === "open", "a room already open for this time is kept");
  await later.close();
  for (const over of [{ status: "Requested" }, { status: "Completed" }, { service: "Home Visit" }]) {
    const other = await make(26 * 60, over);
    const denied = await other.act(doctor, { type: "startNow", visitId: other.visit.id });
    assert.match(denied.data.error, /Only a confirmed online/, JSON.stringify(over));
    await other.close();
  }

  // A few seconds together started the visit. Only its doctor can still give it a new time, until notes exist.
  const future = slotAt(5 * 24 * 60).date;
  const brief = await make(3);
  const move = { type: "reschedule", visitId: brief.visit.id, date: future, time: "02:00 PM" };
  connect(await brief.join(brief.user));
  connect(await brief.join(doctor));
  await brief.state();
  await brief.call(doctor, "end", {});
  let row = await brief.row();
  assert.ok(row.started_at && row.ended_at && row.patient_joined_at && row.doctor_joined_at);
  assert.equal((await brief.state(doctor)).canStartNow, false, "an ended call inside its window is reopened by joining");
  assert.equal((await brief.act(brief.user, move)).status, 400);
  await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.consultations',json('[{\"visitId\":\"' || ? || '\"}]')) WHERE id=?").bind(brief.visit.id, brief.space).run();
  assert.equal((await brief.act(doctor, move)).status, 400, "saved notes fix the visit in place");
  await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.consultations',json('[]')) WHERE id=?").bind(brief.space).run();
  const again = await brief.act(doctor, move);
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.deepEqual([again.data.state.visits[0].status, (await brief.slot()).status, (await brief.slot()).date], ["Confirmed", "Confirmed", future]);
  const cleared = async (fixture) => {
    for (let i = 0; i < 40; i++) {
      row = await fixture.row();
      if (!row.ended_at && !row.started_at) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.deepEqual([row.started_at, row.ended_at, row.ended_by, row.patient_joined_at, row.doctor_joined_at], [null, null, null, null, null]);
  };
  await cleared(brief);
  // Back at the first time, the earlier end is forgotten.
  await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.visits[0].date',?,'$.visits[0].time',?) WHERE id=?")
    .bind(brief.visit.date, brief.visit.time, brief.space).run();
  state = await brief.state();
  assert.deepEqual([state.phase, state.canJoin, state.startedAt, state.patient], ["open", true, null, "absent"]);
  await brief.close();
  // The same after the window closed: start now.
  const over = await make(-90, { status: "In Progress" });
  assert.equal((await over.state(doctor)).canStartNow, true);
  assert.equal((await over.state()).canStartNow, false);
  await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.consultations',json('[{\"visitId\":\"' || ? || '\"}]')) WHERE id=?").bind(over.visit.id, over.space).run();
  assert.equal((await over.state(doctor)).canStartNow, false);
  await db.prepare("UPDATE care_spaces SET state=json_set(state,'$.consultations',json('[]')) WHERE id=?").bind(over.space).run();
  const restarted = await over.act(doctor, { type: "startNow", visitId: over.visit.id });
  assert.equal(restarted.status, 200, JSON.stringify(restarted.data));
  assert.deepEqual([restarted.data.state.visits[0].status, (await over.slot()).status], ["Confirmed", "Confirmed"]);
  await over.close();

  // Moving a visit while someone waits closes the old room and says why.
  const alone = await make(3);
  const waiting = await alone.join(alone.user);
  connect(waiting);
  await alone.state();
  assert.equal((await alone.act(doctor, { ...move, visitId: alone.visit.id, time: "04:30 PM" })).status, 200);
  refusedWith(await alone.call(alone.user, "status"), 409, "rescheduled");
  for (let i = 0; i < 40 && mediaRooms.has(waiting.data.roomId); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(mediaRooms.has(waiting.data.roomId), false);
  await cleared(alone);
  await alone.close();

  // Abuse protection.
  const busy = await make(0);
  await db.prepare("INSERT OR REPLACE INTO voice_rate_limits(bucket,window,count) VALUES (?,?,20),(?,?,20)")
    .bind("call-join:" + busy.user, Math.floor(Date.now() / MINUTE), "call-join:" + busy.user, Math.floor(Date.now() / MINUTE) + 1).run();
  assert.equal((await busy.join(busy.user)).status, 429);
  await busy.close();
  assert.equal(await slots(), 0);
  console.log(
    "Passed: join window limits, call state and isolation, shared presence checks, one start with concurrent edits, LiveKit outages, leaving, rejoining and two devices, ending and reopening, orphan rooms, Start now, and moved visits.",
  );
}
