const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const cache = {};
function load(name) {
  if (cache[name]) return cache[name];
  const module_ = { exports: {} };
  const source = fs.readFileSync(path.join(__dirname, "../src", name + ".ts"), "utf8");
  new Function("module", "exports", "require", ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(module_, module_.exports, (id) => id === "./cloud-config" ? { apiUrl: "" } : load(id.slice(2)));
  return (cache[name] = module_.exports);
}
const { CloudError } = load("cloud-api");
const { cloudTransition } = load("cloud-transition");
const { createCloudState } = load("cloud-state");
const { drainSaves, changedProfile, newerSnapshot, conflictMessage, unknownMessage, skippedMessage } = load("cloud-save");
const { nextDays } = load("clinic");
const offline = () => new TypeError("Network request failed");
const taken = "This slot is already booked for this care professional.";
const copy = (value) => JSON.parse(JSON.stringify(value));
const medicine = (name) => ({ type: "medicine", medicine: { name, dosage: "1", frequency: "Once daily", duration: "7 days", time: "08:00", times: ["08:00"] } });

// Same order of checks as POST /v1/actions: repeat, revision, then the change itself.
function setup(edit = () => {}) {
  const state = createCloudState();
  state.session = { role: "Patient", identifier: "user_a", providerId: "" };
  Object.assign(state.profile, { name: "Asha", age: "40", allergies: "Dust", address: "Home", consent: true });
  state.approved = ["1"];
  edit(state);
  const server = { state: copy(state), revision: 1, done: new Set(), writes: [], reads: 0 };
  const snapshot = () => copy({ state: server.state, revision: server.revision, spaceId: "s" });
  const apply = (action, id) => {
    server.state = copy(cloudTransition(server.state, action, id));
    server.revision++;
    server.done.add(id);
  };
  const box = { alive: true, faults: [], readFaults: [], toasts: [], waits: [], results: [], shown: null };
  const base = { current: snapshot() };
  const pending = { current: [] };
  let count = 0;
  const add = (action, quiet) => {
    const operationId = `00000000-0000-4000-8000-${String(++count).padStart(12, "0")}`;
    const at = box.results.push([]) - 1;
    pending.current.push({ action, operationId, onSaved: quiet ? undefined : (error) => box.results[at].push(error) });
    return operationId;
  };
  const run = () => drainSaves({
    base, pending,
    live: () => box.alive,
    write: async (sent, action, id) => {
      server.writes.push({ action: copy(action), id, revision: sent.revision });
      const fault = box.faults.shift();
      if (fault === "before") throw offline();
      if (fault instanceof Error) throw fault;
      if (typeof fault === "function") fault();
      if (server.done.has(id)) return snapshot();
      if (sent.revision !== server.revision) throw new CloudError("Care data changed on another device. Refresh and try again.", 409);
      try { apply(action, id); } catch (e) { throw new CloudError(e.message, 400); }
      if (fault === "after") throw offline();
      return snapshot();
    },
    read: async () => {
      server.reads++;
      const fault = box.readFaults.shift();
      if (fault) throw fault;
      return snapshot();
    },
    publish: () => { box.shown = base.current?.state ?? null; },
    notify: (message) => box.toasts.push(message),
    wait: async (ms) => { box.waits.push(ms); box.onWait?.(); },
  });
  return { server, apply, box, base, pending, add, run };
}

(async () => {
  let t = setup();
  t.add(medicine("Metformin"));
  t.box.faults = ["after"];
  assert.equal(await t.run(), "");
  assert.equal(t.server.state.medicines.length, 1, "a lost reply must not add the medicine twice");
  assert.deepEqual(t.box.results, [[undefined]]);
  assert.equal(t.server.writes[0].id, t.server.writes[1].id);

  t = setup();
  t.add(medicine("Metformin"));
  t.box.faults = ["before", "before"];
  await t.run();
  assert.deepEqual(t.box.waits, [1000, 3000]);
  assert.deepEqual(t.box.results, [[undefined]]);

  t = setup();
  t.add(medicine("Metformin"));
  t.box.faults = ["after", "before", "before"];
  await t.run();
  assert.deepEqual(t.box.results, [[undefined]], "the re-read shows it landed");
  assert.equal(t.base.current.state.medicines.length, 1);

  t = setup();
  t.add(medicine("Metformin"));
  t.add(medicine("Aspirin"));
  t.box.faults = ["after", "before", "before"];
  t.box.readFaults = [offline()];
  assert.equal(await t.run(), unknownMessage);
  assert.deepEqual(t.box.results, [[unknownMessage], [skippedMessage]]);
  assert.equal(t.pending.current.length, 0);

  t = setup();
  t.add(medicine("Metformin"), true);
  t.box.faults = ["before", "before", "before"];
  await t.run();
  assert.deepEqual(t.box.toasts, [unknownMessage], "never claims a revert it cannot know about");

  t = setup();
  t.add(medicine("Metformin"));
  t.box.faults = ["before"];
  t.box.onWait = () => { t.box.alive = false; };
  await t.run();
  assert.equal(t.server.writes.length, 1, "signing out stops the resend");
  assert.deepEqual(t.box.results, [[]]);

  t = setup();
  t.apply(medicine("From the other phone"), "other");
  t.add(medicine("Metformin"));
  assert.equal(await t.run(), "");
  assert.deepEqual(t.box.results, [[undefined]]);
  assert.equal(t.base.current.state.medicines.length, 2, "a revision conflict is re-read and retried");

  t = setup();
  t.add(medicine("Metformin"));
  t.box.faults = [1, 2].map((n) => () => t.apply(medicine("Other " + n), "other" + n));
  await t.run();
  assert.equal(t.server.writes.length, 2, "a conflict is retried once");
  assert.deepEqual(t.box.results, [[conflictMessage]]);

  t = setup();
  const book = (time) => ({ type: "book", visit: { providerId: "1", date: nextDays()[1], time, service: "Home Visit", frequency: "One visit", address: "Home", reason: "Checkup" } });
  t.add(book("10:00 AM"));
  t.add(medicine("Aspirin"));
  t.box.faults = [new CloudError(taken, 409)];
  assert.equal(await t.run(), "", "a refused booking does not block later changes");
  assert.deepEqual(t.box.results, [[taken], [undefined]]);
  assert.equal(t.server.writes.length, 2, "a taken slot is not retried");

  t = setup();
  t.add(book("10:00 AM"));
  t.box.faults = ["after", new CloudError(taken, 409)];
  await t.run();
  assert.deepEqual(t.box.results, [[undefined]], "our own first try holding the slot is not a refusal");
  assert.equal(t.server.state.visits.length, 1);

  t = setup();
  const failedId = t.add(medicine("Metformin"));
  t.add({ type: "dose", medicineId: `med-${failedId}-1`, status: "Taken" });
  t.add(medicine("Aspirin"));
  t.box.faults = [new CloudError("Refused.", 400)];
  await t.run();
  assert.deepEqual(t.box.results, [["Refused."], [skippedMessage], [undefined]], "only dependent changes are dropped");

  t = setup();
  t.add(medicine("Metformin"));
  t.add(medicine("Aspirin"), true);
  t.box.faults = [new CloudError("Session expired. Sign in again.", 401)];
  await t.run();
  assert.equal(t.base.current, null, "losing access still clears the care data");
  assert.deepEqual(t.box.results[0], ["Session expired. Sign in again."]);
  assert.equal(t.server.writes.length, 1);

  // A nurse's checklist tap is a toggle: resending it over someone else's tick would untick it.
  const nurse = (s) => {
    s.session = { role: "Nurse", identifier: "n", providerId: "1" };
    s.visits = [{ id: "v1", providerId: "1", providerKind: "Nurse", status: "In Progress", date: nextDays()[0], time: "10:00 AM", checklist: [false, false, false, false], notes: "" }];
  };
  const tick = { type: "check", visitId: "v1", index: 0 };
  t = setup(nurse);
  t.apply(tick, "other");
  t.add(tick);
  await t.run();
  assert.deepEqual(t.box.results, [[conflictMessage]]);
  assert.equal(t.server.state.visits[0].checklist[0], true);
  t = setup(nurse);
  t.add(tick);
  t.add({ ...tick, index: 1 });
  await t.run();
  assert.deepEqual(t.box.results, [[undefined], [undefined]], "our own earlier change is not a conflict");

  // Profile: the form opened with old data, then another phone added an allergy and stopped family access.
  t = setup();
  const old = t.base.current.state.profile;
  t.apply({ type: "profile", profile: { ...old, allergies: "Dust, penicillin", consent: false } }, "other");
  t.add(changedProfile({ type: "profile", profile: { ...old, address: "New home" } }, old));
  await t.run();
  assert.deepEqual(t.box.results, [[undefined]]);
  const merged = t.server.state.profile;
  assert.deepEqual([merged.address, merged.allergies, merged.consent], ["New home", "Dust, penicillin", false]);
  assert.equal(t.server.writes.at(-1).action.profile.allergies, "Dust, penicillin", "older servers get a full, current profile");

  t = setup();
  t.apply({ type: "profile", profile: { allergies: "Dust, penicillin" } }, "other");
  t.add({ type: "profile", profile: { allergies: "Dust, pollen" } });
  await t.run();
  assert.deepEqual(t.box.results, [[conflictMessage]], "two edits to the same field are not silently overwritten");
  assert.equal(t.server.state.profile.allergies, "Dust, penicillin");

  const shot = (revision, spaceId = "s") => ({ revision, spaceId });
  assert.equal(newerSnapshot(shot(5), shot(4)).revision, 5, "a slow refresh cannot undo a newer save");
  assert.equal(newerSnapshot(shot(5), shot(4, "other")).revision, 4);
  assert.equal(newerSnapshot(null, shot(4)).revision, 4);
  console.log("Cloud save tests passed: resend, conflicts, refusals, unknown results, dependent changes and profile merging.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
