const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const root = process.cwd();
function compile(file, modules = {}, globals = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(
    fs.readFileSync(path.join(root, file), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );
  vm.runInNewContext(
    outputText,
    {
      exports,
      require(name) {
        assert.ok(Object.hasOwn(modules, name), "Unexpected import: " + name);
        return modules[name];
      },
      AbortSignal,
      AbortController,
      Request,
      Response,
      URL,
      URLSearchParams,
      TextDecoder,
      crypto,
      setTimeout,
      clearTimeout,
      ...globals,
    },
    { filename: file },
  );
  return exports;
}

const verificationTypes = compile("src/verification-types.ts");
const { providerRoute } = compile("backend/providers.ts", {
  "../src/verification-types": verificationTypes,
});
const { verificationRoute } = compile("backend/verification.ts", {
  "../src/verification-types": verificationTypes,
  "./storage": compile("backend/storage.ts"),
});

const migrationFiles = fs
  .readdirSync(path.join(root, "backend/migrations"))
  .filter((file) => file.endsWith(".sql"))
  .sort();
const migration = "0010_caregivers_and_family_invites.sql";

function database(t, { beforeUpgrade } = {}) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of migrationFiles) {
    if (file === migration) beforeUpgrade?.(sql);
    sql.exec(
      fs.readFileSync(path.join(root, "backend/migrations", file), "utf8"),
    );
    if (file === migration) break;
  }
  // Execute production SQL (including changes() and foreign keys) rather than
  // reproducing its predicates and state changes in D1 mocks.
  const DB = {
    prepare(query) {
      const statement = sql.prepare(query);
      const bind = (...args) => ({
        first: async () => statement.get(...args) ?? null,
        all: async () => ({ results: statement.all(...args) }),
        run: () => ({ meta: { changes: statement.run(...args).changes } }),
      });
      return { ...bind(), bind };
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.run());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { DB, sql };
}

const request = (route, method = "GET", body) =>
  new Request("https://example.test/v1/" + route, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ids = (items) => items.map(({ id }) => id);
const futureDay = () =>
  verificationTypes.verificationDay(new Date(Date.now() + 30 * 86400000));

test("discovery filters before pagination and ranks full result sets", async (t) => {
  const { DB, sql } = database(t);
  const seed = sql.prepare(`INSERT INTO verification_applications
    (id,user_id,kind,status,valid_until,details) VALUES (?,?,?,?,?,?)`);
  const add = (
    id,
    details,
    { kind = "Caregiver", status = "Approved", expiry = futureDay() } = {},
  ) => seed.run(id, id, kind, status, expiry, JSON.stringify(details));
  const local = { city: "  Test City  ", latitude: 0, longitude: 0 };
  // At the equator 0.1 degree of longitude is approximately 11.1 km.
  add("a-edge", {
    ...local,
    longitude: 0.1,
    languages: ["English"],
    modes: ["video"],
  });
  for (const id of ["b-zero", "c-zero", "d-zero", "e-zero", "f-zero", "g-zero"])
    add(id, local);
  add("outside", { ...local, longitude: 0.101 });
  add("unknown-location", { city: local.city, latitude: 0 });
  add("other-city", { ...local, city: "Elsewhere" });
  add("doctor", local, { kind: "Doctor" });
  add("pending", local, { status: "Submitted" });
  add("expires-today", local, { expiry: verificationTypes.verificationDay() });

  async function search(query) {
    return (
      await providerRoute(request("providers?" + query), { DB }, "searcher")
    ).json();
  }
  const filter = "kind=Caregiver&city=%20tEsT%20&lat=0&lng=0&radiusKm=11.1";
  const nearby = await search(filter + "&sort=nearby&limit=2&offset=1");
  assert.deepEqual(ids(nearby.providers), ["c-zero", "d-zero"]);
  assert.deepEqual(nearby.pagination, {
    total: 7,
    limit: 2,
    offset: 1,
    hasMore: true,
  });
  assert.deepEqual(ids(nearby.nearby), [
    "b-zero",
    "c-zero",
    "d-zero",
    "e-zero",
    "f-zero",
  ]);
  assert.deepEqual(ids(nearby.recommended), [
    "a-edge",
    "b-zero",
    "c-zero",
    "d-zero",
    "e-zero",
  ]);
  assert.equal(nearby.recommended[0].distanceKm, 11.1);

  const recommended = await search(filter + "&sort=recommended");
  assert.deepEqual(ids(recommended.providers), [
    "a-edge",
    "b-zero",
    "c-zero",
    "d-zero",
    "e-zero",
    "f-zero",
    "g-zero",
  ]);
  const zero = recommended.providers[1];
  assert.equal(zero.distanceKm, 0);
  assert.equal(zero.city, "Test City");
  assert.equal(zero.name, "Caregiver Provider");
  assert.equal(zero.specialty, "Home Caregiving");

  const last = await search(filter + "&sort=nearby&limit=2&offset=6");
  assert.deepEqual(ids(last.providers), ["a-edge"]);
  assert.equal(last.pagination.hasMore, false);

  const cityOnly = await search("city=test&kind=Caregiver");
  const unlocated = cityOnly.providers.find(
    ({ id }) => id === "unknown-location",
  );
  assert.ok(unlocated, "City search can include providers without coordinates");
  assert.equal("distanceKm" in unlocated, false);
  assert.deepEqual(cityOnly.nearby, []);
});

test("discovery rejects malformed filters and accepts geographic boundaries", async (t) => {
  const invalid = [
    "lat=0",
    "lng=0",
    "lat=%20&lng=0",
    "lat=0&lng=",
    "lat=NaN&lng=0",
    "lat=0&lng=Infinity",
    "lat=-90.01&lng=0",
    "lat=0&lng=180.01",
    "radiusKm=",
    "radiusKm=-1",
    "radiusKm=500.1",
    "sort=closest",
    "city=" + "x".repeat(81),
  ];
  for (const query of invalid) {
    await assert.rejects(
      providerRoute(request("providers?" + query), {}, "searcher"),
      { status: 400 },
      query,
    );
  }
  const { DB } = database(t);
  for (const query of ["lat=-90&lng=180", "lat=90&lng=-180"]) {
    const response = await providerRoute(
      request("providers?" + query + "&radiusKm=500"),
      { DB },
      "searcher",
    );
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).providers, []);
  }
});

test("caregiver verification requires experience and identity, and stores boundary coordinates", async (t) => {
  const { DB, sql } = database(t);
  sql.exec(`
    INSERT INTO verification_documents(id,user_id,name,mime,size,ready)
      VALUES ('evidence','caregiver','proof.pdf','application/pdf',20,1);
    INSERT INTO verification_reviewers(user_id) VALUES ('reviewer');
  `);
  const details = {
    fullName: "Test Caregiver",
    country: "India",
    consent: true,
    qualification: "Home care experience",
  };
  const submit = (overrides, kind = "Caregiver") =>
    verificationRoute(
      request("verification/submit", "POST", {
        kind,
        revision: 0,
        details: { ...details, ...overrides },
        documents: ["evidence"],
      }),
      { DB },
      "caregiver",
    );
  for (const location of [
    { latitude: 0 },
    { longitude: 0 },
    { latitude: "0", longitude: 0 },
    { latitude: null, longitude: 0 },
    { latitude: 90.01, longitude: 0 },
    { latitude: 0, longitude: -180.01 },
  ]) {
    await assert.rejects(submit(location), {
      status: 400,
      message: /coordinates/,
    });
  }
  await assert.rejects(submit({ qualification: " " }), {
    status: 400,
    message: /caregiving/,
  });
  for (const kind of ["Doctor", "Nurse"])
    await assert.rejects(submit({}, kind), { status: 400, message: /council/ });
  assert.equal(
    sql.prepare("SELECT count(*) AS count FROM verification_applications").get()
      .count,
    0,
  );

  const city = "X".repeat(80);
  const response = await submit({
    city: " " + city + " excess ",
    latitude: -90,
    longitude: 180,
  });
  const { id, revision } = await response.json();
  const saved = () =>
    sql
      .prepare(
        "SELECT status, details FROM verification_applications WHERE id=?",
      )
      .get(id);
  assert.deepEqual(JSON.parse(saved().details), {
    ...details,
    authority: "",
    registrationNumber: "",
    city,
    latitude: -90,
    longitude: 180,
  });
  const approve = (identityReference) =>
    verificationRoute(
      request("verification/review", "POST", {
        id,
        revision,
        identityReference,
        status: "Approved",
        reason: "Reviewed caregiver training",
        validUntil: futureDay(),
      }),
      { DB },
      "reviewer",
    );
  await assert.rejects(approve(""), { status: 400, message: /identity/ });
  assert.equal(saved().status, "Submitted");
  assert.equal((await approve("identity-verified")).status, 200);
  assert.equal(saved().status, "Approved");
});

test("migration preserves existing verification evidence and the audit sequence", (t) => {
  const { sql } = database(t, {
    beforeUpgrade(db) {
      db.exec(`
        INSERT INTO verification_applications(id,user_id,kind,status,details)
          VALUES ('app','doctor','Doctor','Submitted','{}');
        INSERT INTO verification_documents(id,user_id,name,mime,size)
          VALUES ('proof','doctor','proof.pdf','application/pdf',20);
        INSERT INTO verification_submission_documents VALUES ('app',1,'proof');
        INSERT INTO verification_events(id,application_id,revision,actor_id,action,reason,details)
          VALUES (10,'app',1,'doctor','Submitted','','{}'), (20,'app',2,'doctor','Rejected','','{}');
        DELETE FROM verification_events WHERE id=20;
      `);
    },
  });
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(
    sql
      .prepare(
        `SELECT count(*) AS count FROM verification_applications a
    JOIN verification_submission_documents s ON s.application_id=a.id AND s.submission_revision=a.revision
    JOIN verification_documents d ON d.id=s.document_id
    JOIN verification_events e ON e.application_id=a.id AND e.revision=s.submission_revision
    WHERE a.id='app' AND a.kind='Doctor' AND d.id='proof' AND e.id=10`,
      )
      .get().count,
    1,
  );
  assert.equal(
    sql
      .prepare(
        `INSERT INTO verification_events(application_id,revision,actor_id,action,reason,details)
    VALUES ('app',2,'reviewer','Approved','','{}')`,
      )
      .run().lastInsertRowid,
    21,
  );
});

const invitePath = "family/invites";

function familyFixture(t, fetch) {
  const { DB, sql } = database(t);
  sql.exec(`
    INSERT INTO care_spaces(id,state) VALUES ('patient-space','{}'), ('other-space','{}');
    INSERT INTO memberships(user_id,space_id,role) VALUES
      ('patient','patient-space','Patient'),
      ('other','other-space','Patient'),
      ('relative','other-space','Family');
  `);
  const { familyRoute } = compile("backend/family.ts", {}, { fetch });
  const spaces = {
    patient: "patient-space",
    other: "other-space",
    relative: "other-space",
  };
  const call = (user, route, method, body, secret = "fixture-key") =>
    familyRoute(
      request(route, method, body),
      { DB, CLERK_SECRET_KEY: secret },
      user,
      spaces[user],
    );
  const create = async (body = {}, user = "patient") =>
    (await (await call(user, invitePath, "POST", body)).json()).invite;
  const accept = (user, inviteCode, secret) =>
    call(user, invitePath + "/accept", "POST", { inviteCode }, secret);
  const revoke = (id) =>
    call("patient", invitePath + "/" + id + "/revoke", "POST");
  const list = async (user) =>
    (await (await call(user, invitePath)).json()).invites;
  const memberships = () =>
    sql
      .prepare(
        `SELECT user_id,role,records_access,family_invite_id
    FROM memberships WHERE space_id='patient-space' AND role='Family'`,
      )
      .all()
      .map((row) => ({ ...row }));
  return { sql, call, create, accept, revoke, list, memberships };
}

test("expired and revoked pending invites stay inactive and are listed only for their owner", async (t) => {
  const { sql, create, accept, revoke, list, call, memberships } =
    familyFixture(t, () => {
      assert.fail("Untargeted invites do not need an email lookup");
    });
  await assert.rejects(call("relative", invitePath, "POST", {}), {
    status: 403,
  });
  await assert.rejects(accept("relative", "  "), { status: 400 });
  await assert.rejects(accept("relative", "unknown"), { status: 404 });
  await assert.rejects(revoke("unknown"), { status: 404 });

  const expired = await create();
  sql
    .prepare("UPDATE family_invites SET expires_at=? WHERE id=?")
    .run("2000-01-01T00:00:00.000Z", expired.id);
  await assert.rejects(accept("relative", expired.inviteCode), { status: 410 });
  await assert.rejects(accept("relative", expired.inviteCode), { status: 409 });
  await assert.rejects(revoke(expired.id), { status: 409 });

  const revoked = await create();
  assert.equal((await (await revoke(revoked.id)).json()).status, "Revoked");
  await assert.rejects(revoke(revoked.id), { status: 409 });
  await assert.rejects(accept("relative", revoked.inviteCode), { status: 409 });
  const other = await create({}, "other");
  assert.deepEqual(ids(await list("other")), [other.id]);
  assert.deepEqual(await list("relative"), []);
  const states = Object.fromEntries(
    (await list("patient")).map(({ id, status }) => [id, status]),
  );
  assert.deepEqual(states, {
    [expired.id]: "Expired",
    [revoked.id]: "Revoked",
  });
  assert.deepEqual(memberships(), []);
});

test("email-targeted acceptance fails closed and can be retried by the verified recipient", async (t) => {
  let lookup;
  const { call, create, accept, list, memberships } = familyFixture(
    t,
    async () => lookup,
  );
  const body = { familyEmail: "  FAMILY@example.test " };
  await assert.rejects(call("patient", invitePath, "POST", body, ""), {
    status: 503,
  });
  const invite = await create(body);
  assert.equal(invite.familyEmail, "family@example.test");
  await assert.rejects(accept("relative", invite.inviteCode, ""), {
    status: 503,
  });

  lookup = new Response(null, { status: 503 });
  await assert.rejects(accept("relative", invite.inviteCode), { status: 503 });
  lookup = new Response("invalid-json");
  await assert.rejects(accept("relative", invite.inviteCode), { status: 503 });

  const email = {
    email_address: " Family@Example.test ",
    verification: { status: "verified" },
  };
  lookup = Response.json({ id: "another-account", email_addresses: [email] });
  await assert.rejects(accept("relative", invite.inviteCode), { status: 403 });
  assert.equal((await list("patient"))[0].status, "Pending");
  assert.deepEqual(memberships(), []);

  lookup = Response.json({ id: "relative", email_addresses: [email] });
  const result = await (
    await accept("relative", " " + invite.inviteCode.toLowerCase() + " ")
  ).json();
  assert.equal(result.invite.status, "Accepted");
  assert.equal(result.invite.recordsAccess, false);
  assert.deepEqual(memberships(), [
    {
      user_id: "relative",
      role: "Family",
      records_access: 0,
      family_invite_id: invite.id,
    },
  ]);
});

test(
  "only one concurrent redemption claims the invite, membership and audit",
  { timeout: 5000 },
  async (t) => {
    const email = "shared@example.test";
    const gate = Promise.withResolvers();
    const checkedUsers = [];
    const { sql, create, accept, revoke, list, memberships } = familyFixture(
      t,
      async (url) => {
        const id = new URL(url).pathname.split("/").at(-1);
        checkedUsers.push(id);
        // Both requests must have read the Pending invite before either can claim it.
        if (checkedUsers.length === 2) gate.resolve();
        await gate.promise;
        return Response.json({
          id,
          email_addresses: [
            { email_address: email, verification: { status: "verified" } },
          ],
        });
      },
    );
    const invite = await create({ familyEmail: email });
    const attempts = await Promise.allSettled([
      accept("relative", invite.inviteCode),
      accept("other", invite.inviteCode),
    ]);
    const winnerIndex = attempts.findIndex(
      ({ status }) => status === "fulfilled",
    );
    assert.deepEqual(checkedUsers.sort(), ["other", "relative"]);
    assert.notEqual(winnerIndex, -1);
    const loser = attempts[1 - winnerIndex];
    assert.equal(loser.status, "rejected");
    assert.equal(loser.reason.status, 409);
    const winner = ["relative", "other"][winnerIndex];
    assert.equal((await list("patient"))[0].familyUserId, winner);
    assert.deepEqual(memberships(), [
      {
        user_id: winner,
        role: "Family",
        records_access: 0,
        family_invite_id: invite.id,
      },
    ]);
    const audit = sql.prepare(
      "SELECT actor_id FROM security_audit WHERE target_id=? AND action='family.invite.accept'",
    );
    assert.deepEqual(
      audit.all(invite.id).map(({ actor_id }) => actor_id),
      [winner],
    );
    await revoke(invite.id);
    assert.deepEqual(memberships(), []);
  },
);

test("provider client sends zero coordinates and the display cache retains caregiver distance", async () => {
  const caregiver = {
    id: "caregiver",
    kind: "Caregiver",
    name: "Test Caregiver",
    qualification: "Home care experience",
    specialty: "Mobility",
    authority: "",
    registrationNumber: "",
    verified: true,
    languages: ["English"],
    modes: ["in-person"],
    city: "Test & City",
    distanceKm: 0,
  };
  const response = {
    providers: [caregiver],
    nearby: [caregiver],
    recommended: [caregiver],
    pagination: { total: 1, limit: 1, offset: 0, hasMore: false },
  };
  const calls = [];
  const { listCloudProviders } = compile(
    "src/cloud-api.ts",
    {
      "./cloud-config": { apiUrl: "https://example.test" },
    },
    {
      async fetch(url, init) {
        calls.push(new Request(url, init));
        return Response.json(response);
      },
    },
  );
  const results = await listCloudProviders("test-token", {
    kind: "Caregiver",
    city: " Test & City ",
    lat: 0,
    lng: 0,
    radiusKm: 10,
    sort: "nearby",
    limit: 1,
    offset: 0,
  });
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, "/v1/providers");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    kind: "Caregiver",
    city: "Test & City",
    lat: "0",
    lng: "0",
    radiusKm: "10",
    sort: "nearby",
    limit: "1",
    offset: "0",
  });
  assert.deepEqual(results, response);
  for (const partial of [{ lat: 0 }, { lng: 0 }]) {
    await listCloudProviders("test-token", { city: "   ", ...partial });
    assert.equal(new URL(calls.at(-1).url).search, "");
  }

  const { cacheCloudProviders, findProvider } = compile(
    "src/provider-display.ts",
    {
      "./clinic": { doctors: [], nurses: [] },
      "./cloud-config": { cloudMode: true },
    },
  );
  const [display] = cacheCloudProviders(results.providers);
  assert.equal(findProvider(caregiver.id), display);
  assert.equal(display.kind, "Caregiver");
  assert.equal(display.city, "Test & City");
  assert.equal(display.distanceKm, 0);
  assert.equal(display.color, "#E8E3F5");
});
