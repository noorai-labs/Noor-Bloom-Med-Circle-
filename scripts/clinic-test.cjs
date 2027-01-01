const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const file = path.join(__dirname, "..", "src", name + ".ts");
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(
    code,
    {
      module,
      exports: module.exports,
      require: (file) => (file.startsWith("./") ? load(file.slice(2)) : require(file)),
      Date,
      JSON,
    },
    { filename: file },
  );
  cache.set(name, module.exports);
  return module.exports;
}
const { createState, transition, nextDays, visibleVisits, dayKey, migrate } =
  load("clinic");
const { initialState } = load("data");
const { cloudTransition } = load("cloud-transition");
let state = createState();
const session = (role, providerId = "") => {
  state = transition(state, {
    type: "session",
    session: { role, providerId, identifier: "demo@example.com" },
  });
};
const change = (action) => {
  state = transition(state, action);
};
session("Patient");
const { ageFromBirthDate } = load("clinic");
assert.equal(ageFromBirthDate("2000-12-11", new Date(2026, 11, 10)), 25);
assert.equal(ageFromBirthDate("2000-12-11", new Date(2026, 11, 11)), 26);
assert.equal(ageFromBirthDate("2001-02-29", new Date(2026, 11, 11)), null);
const dobUpdate = {
  type: "profile",
  profile: { ...state.profile, name: "Demo Patient", age: "2", dateOfBirth: "2000-02-29" },
};
const updatedProfile = transition(state, dobUpdate).profile;
assert.equal(JSON.parse(JSON.stringify(updatedProfile)).dateOfBirth, "2000-02-29");
assert.equal(updatedProfile.age, String(ageFromBirthDate("2000-02-29")));
const { dateOfBirth: olderClientOmittedBirthDate, ...legacyProfile } = updatedProfile;
assert.equal(transition({ ...state, profile: updatedProfile }, {
  type: "profile", profile: legacyProfile,
}).profile.dateOfBirth, olderClientOmittedBirthDate);
const partial = transition(state, { type: "profile", profile: { address: "New address" } }).profile;
assert.deepEqual(JSON.parse(JSON.stringify(partial)), { ...state.profile, address: "New address" }, "fields left out of a profile save stay as they are");
const before = state;
change({
  type: "book",
  visit: {
    providerId: "n1",
    date: nextDays()[0],
    time: "09:00 AM",
    service: "Home nursing",
    frequency: "2 hours",
    address: state.profile.address,
    reason: "Demo care support",
  },
});
const nurseVisit = state.visits.at(-1).id;
assert.equal(before.visits.length, 1, "State must remain immutable");
assert.equal(state.visits.at(-1).status, "Requested");
assert.throws(
  () => transition(state, { type: "book", visit: { ...state.visits.at(-1) } }),
  /already booked/,
);
assert.throws(
  () =>
    transition(state, {
      type: "book",
      visit: { ...state.visits.at(-1), date: "2020-01-01" },
    }),
  /future/,
);
session("Family");
assert.equal(
  visibleVisits(state).length,
  0,
  "Family must not see records before consent",
);
assert.throws(
  () => transition(state, { type: "dose", medicineId: "m1", status: "Taken" }),
  /current role/,
);
session("Patient");
change({ type: "profile", profile: { ...state.profile, consent: true } });
session("Family");
assert.equal(visibleVisits(state).length, 2);
session("Nurse", "n2");
assert.equal(
  visibleVisits(state).length,
  0,
  "Care queue is scoped to provider",
);
assert.throws(
  () =>
    transition(state, {
      type: "status",
      visitId: nurseVisit,
      status: "Confirmed",
    }),
  /another care professional/,
);
session("Nurse", "n1");
assert.equal(visibleVisits(state).length, 1);
change({ type: "status", visitId: nurseVisit, status: "Confirmed" });
change({ type: "status", visitId: nurseVisit, status: "In Progress" });
assert.throws(
  () =>
    transition(state, {
      type: "status",
      visitId: nurseVisit,
      status: "Completed",
    }),
  /checklist/,
);
for (let index = 0; index < 4; index++)
  change({ type: "check", visitId: nurseVisit, index });
change({
  type: "visitNote",
  visitId: nurseVisit,
  text: "Demo checklist completed",
});
change({ type: "status", visitId: nurseVisit, status: "Completed" });
assert.equal(state.visits.at(-1).status, "Completed");
assert.throws(
  () => transition(state, { type: "check", visitId: nurseVisit, index: 0 }),
  /Start the visit/,
);
session("Doctor", "1");
const doctorVisit = state.visits[0].id;
change({ type: "status", visitId: doctorVisit, status: "In Progress" });
assert.throws(
  () =>
    transition(state, {
      type: "status",
      visitId: doctorVisit,
      status: "Completed",
    }),
  /consultation notes/,
);
change({
  type: "consult",
  visitId: doctorVisit,
  text: "Demo follow-up discussed",
  prescription: "Demo instructions",
  followUp: nextDays()[6],
  medicine: {
    name: "Demo prescribed medicine",
    dosage: "As prescribed",
    time: "08:00",
    frequency: "Once daily",
    duration: "7 days",
  },
});
assert.equal(state.consultations.length, 1);
const restrictedSnapshot = {
  ...state,
  consultations: [],
  savedConsultationVisitIds: [doctorVisit],
};
const optimisticCompletion = cloudTransition(
  restrictedSnapshot,
  { type: "status", visitId: doctorVisit, status: "Completed" },
  "complete",
);
assert.equal(optimisticCompletion.visits[0].status, "Completed");
assert.equal(
  state.medicines.length,
  3,
  "Doctor plan must add a patient reminder",
);
assert.throws(
  () =>
    transition(state, {
      type: "consult",
      visitId: doctorVisit,
      text: "Duplicate",
      prescription: "",
      followUp: "",
    }),
  /already been saved/,
);
change({ type: "status", visitId: doctorVisit, status: "Completed" });
session("Patient");
change({ type: "dose", medicineId: state.medicines[0].id, status: "Taken" });
assert.equal(state.medicines[0].logs[dayKey()], "Taken");
change({ type: "dose", medicineId: state.medicines[0].id, status: "Pending" });
assert.equal(state.medicines[0].logs[dayKey()], undefined);
{
  const { scheduledDoses } = load("clinic");
  const times = ["08:00", "14:00", "20:00"];
  let sample = transition(state, { type: "medicine", medicine: {
    name: "Mock", dosage: "Mock", time: times[0], times, frequency: "Three times daily", duration: "Mock",
  } });
  const dose = { type: "dose", medicineId: sample.medicines[0].id, date: dayKey() };
  const morning = transition(sample, { ...dose, time: "08:00", status: "Taken" });
  assert.equal(morning.medicines[0].logs[dayKey()], "Taken");
  assert.equal(morning.medicines[1].time, "08:00");
  assert.equal(morning.medicines[1].logs[dayKey()], undefined);
  const statuses = () => scheduledDoses([sample.medicines[0]], dayKey()).map(d => d.status).join(",");
  sample = transition(sample, { ...dose, time: times[1], status: "Taken" });
  sample = transition(sample, { ...dose, time: times[2], status: "Skipped" });
  assert.equal(statuses(), ",Taken,Skipped");
  sample = transition(sample, { ...dose, time: times[1], status: "Pending" });
  assert.equal(statuses(), ",,Skipped");
  assert.throws(() => transition(sample, { ...dose, time: "11:00", status: "Taken" }));
  const weekly = { name: "Weekly", dosage: "Mock", time: "", times: [], frequency: "Once weekly", duration: "Mock" };
  sample = transition(state, { type: "medicine", medicine: weekly });
  assert.equal(sample.medicines[0].frequency, "Once weekly");
  assert.equal(sample.activities[0].body, "Weekly · Once weekly");
  assert.equal(scheduledDoses([sample.medicines[0]], dayKey()).length, 0);
  assert.throws(
    () => transition(state, { type: "medicine", medicine: { ...weekly, time: "08:00", times: ["08:00"] } }),
    /Reminders aren't available/,
  );
}
{
  const { draftNote, editNote, saveNote, draftPlan, editPlan, dropPlan, emptyPlan, clearDrafts } = load("note-draft");
  const sent = [];
  const errors = [];
  const save = (accept = true) => saveNote("v", (action, done) => (sent.push({ text: action.text, done }), accept), (e) => errors.push(e));
  assert.equal(save(), true, "nothing typed, nothing to send");
  assert.equal(sent.length, 0);
  editNote("v", "Dressing");
  save();
  save();
  assert.equal(sent.length, 1, "a save already on its way is not sent twice");
  editNote("v", "Dressing changed");
  save();
  sent[0].done();
  assert.equal(draftNote("v"), "Dressing changed", "an older save must not drop newer text");
  sent[1].done("Offline");
  assert.equal(errors.at(-1), "Offline");
  assert.equal(draftNote("v"), "Dressing changed", "a failed save keeps the text");
  assert.equal(save(false), false);
  assert.equal(draftNote("v"), "Dressing changed");
  save();
  sent.at(-1).done();
  assert.equal(sent.length, 4);
  assert.equal(draftNote("v"), undefined);
  editPlan("doctor", "v", { ...emptyPlan, notes: "Rest" });
  assert.equal(draftPlan("doctor", "v").notes, "Rest");
  assert.equal(draftPlan("other", "v").notes, "", "another signed-in user must not see the draft");
  assert.equal(draftPlan("doctor", "w").notes, "");
  dropPlan("doctor", "v");
  assert.equal(draftPlan("doctor", "v").notes, "", "cleared after a confirmed save");
  editPlan("doctor", "v", { ...emptyPlan, notes: "Rest" });
  editNote("v", "Dressing");
  clearDrafts();
  assert.deepEqual([draftPlan("doctor", "v").notes, draftNote("v")], ["", undefined], "sign-out clears every draft");
}
assert.throws(
  () =>
    transition(state, {
      type: "medicine",
      medicine: {
        name: "Test",
        dosage: "Test",
        time: "88:00",
        frequency: "Once daily",
        duration: "",
      },
    }),
  /valid 24-hour time/,
);
change({
  type: "book",
  visit: {
    providerId: "2",
    date: nextDays()[1],
    time: "02:00 PM",
    service: "Online Consultation",
    frequency: "One visit",
    address: "",
    reason: "Demo follow-up",
  },
});
const anotherVisit = state.visits.at(-1).id;
change({
  type: "reschedule",
  visitId: anotherVisit,
  date: nextDays()[2],
  time: "04:30 PM",
});
assert.equal(state.visits.at(-1).date, nextDays()[2]);
change({ type: "status", visitId: anotherVisit, status: "Cancelled" });
assert.throws(
  () =>
    transition(state, {
      type: "reschedule",
      visitId: anotherVisit,
      date: nextDays()[3],
      time: "09:00 AM",
    }),
  /upcoming/,
);
{
  const { callMissed, newTimeRequested, visitStart } = load("clinic");
  const online = (over) => ({
    id: "missed", providerId: "2", date: "2026-01-05", time: "10:00 AM", service: "Online Consultation",
    frequency: "One visit", address: "", reason: "Demo", status: "Confirmed", checklist: [], notes: "", ...over,
  });
  // 10:00 AM in India, whatever timezone this runs in.
  const start = Date.parse("2026-01-05T04:30:00Z");
  assert.equal(visitStart(online()), start);
  const missedAt = (minutes, over) => callMissed(online(over), new Date(start + minutes * 60000));
  assert.equal(missedAt(-11), false);
  assert.equal(missedAt(60 - 1 / 60000), false, "joinable until the last millisecond");
  assert.equal(missedAt(60), true, "closed exactly 60 minutes after the start, as in callWindow");
  assert.equal(missedAt(60, { status: "In Progress" }), false, "both people met, so it was not missed");
  const { defaultJoinWindow, readJoinWindow } = load("call-window");
  const minutes = (env) => Object.values(readJoinWindow(env)).join();
  const wide = { CALL_JOIN_EARLY_MINUTES: "1440", CALL_JOIN_LATE_MINUTES: "600" };
  assert.equal(minutes({}), "10,60");
  for (const prefix of ["dev/", "qa/"]) assert.equal(minutes({ ...wide, FILES_PREFIX: prefix }), "1440,600");
  for (const prefix of [undefined, "", "main/", "dev"])
    assert.equal(minutes({ ...wide, FILES_PREFIX: prefix }), "10,60", "only dev and qa can be widened");
  assert.equal(minutes({ CALL_JOIN_EARLY_MINUTES: "0", CALL_JOIN_LATE_MINUTES: "5" }), "0,5", "production can be narrower");
  for (const bad of ["", "abc", "-5", "1441", "99999", "1e3", "7.5"])
    assert.equal(minutes({ CALL_JOIN_EARLY_MINUTES: bad, CALL_JOIN_LATE_MINUTES: bad, FILES_PREFIX: "dev/" }), "10,60", bad);
  assert.equal(minutes({ CALL_JOIN_LATE_MINUTES: "4" }), "10,60");
  const after = (at) => new Date(start + at * 60000);
  const { visitJoinable, upcomingVisit, nextVisit, indiaSlot, slotMinutes } = load("clinic");
  const longer = { ...defaultJoinWindow, late: 90 };
  assert.deepEqual([visitJoinable(online(), after(80)), visitJoinable(online(), after(80), longer)], [false, true]);
  assert.deepEqual([callMissed(online(), after(80)), callMissed(online(), after(80), longer)], [true, false]);
  assert.equal(upcomingVisit(online(), after(80), longer), true);
  assert.equal(nextVisit([online()], after(80), longer).id, "missed");
  for (const [utc, date, time, minute] of [
    ["2026-01-05T10:37:59Z", "2026-01-05", "04:07 PM", 967], ["2026-01-05T18:30:00Z", "2026-01-06", "12:00 AM", 0],
    ["2026-01-05T07:00:00Z", "2026-01-05", "12:30 PM", 750],
  ]) {
    assert.equal(JSON.stringify(indiaSlot(new Date(utc))), JSON.stringify({ date, time }));
    assert.equal(slotMinutes(time), minute);
    assert.equal(visitStart({ date, time }), Math.floor(Date.parse(utc) / 60000) * 60000);
  }
  for (const over of [{ status: "Requested" }, { status: "Completed" }, { status: "Cancelled" }, { service: "Home Visit" }])
    assert.equal(missedAt(600, over), false, JSON.stringify(over));

  const at = (visit, role = "Patient", providerId = "") => ({
    ...state, visits: [visit], profile: { ...state.profile, consent: true },
    session: { role, providerId, identifier: "demo@example.com" },
  });
  const ask = { type: "requestReschedule", visitId: "missed" };
  for (const role of ["Patient", "Family"]) {
    const asked = transition(at(online(), role), ask);
    assert.equal(newTimeRequested(asked.visits[0]), true);
    assert.equal(asked.activities[0].title, "New time requested");
    assert.equal(asked.activities[0].visitId, "missed");
    assert.throws(() => transition(asked, ask), /already has this request/);
  }
  const refused = [
    [at({ ...online(), date: nextDays()[0] }), /only after/],
    [at(online({ status: "Requested" })), /only after/],
    [at(online({ status: "In Progress" })), /only after/],
    [at(online({ status: "Completed" })), /only after/],
    [at(online({ status: "Cancelled" })), /only after/],
    [at(online({ service: "Home Visit" })), /only after/],
    [at(online(), "Doctor", "2"), /current role/],
    [at(online(), "Nurse", "2"), /current role/],
    [at(online(), "Admin"), /current role/],
    [{ ...at(online(), "Family"), profile: { ...state.profile, consent: false } }, /current role/],
    [at(online({ id: "other" })), /not found/],
  ];
  for (const [from, reason] of refused) assert.throws(() => transition(from, ask), reason);

  const waiting = online({ rescheduleRequested: true });
  const move = { type: "reschedule", visitId: "missed", date: nextDays()[2], time: "04:30 PM" };
  const moved = transition(at(waiting, "Doctor", "2"), move);
  assert.equal(moved.visits[0].date, nextDays()[2]);
  assert.equal("rescheduleRequested" in JSON.parse(JSON.stringify(moved.visits[0])), false, "a new time answers the request");
  assert.equal(moved.activities[0].title, "Appointment rescheduled");
  assert.throws(() => transition(at(waiting, "Doctor", "1"), move), /another care professional/);
  assert.throws(() => transition(at(waiting, "Nurse", "2"), move), /current role/);
  assert.throws(() => transition(at(online({ status: "Completed" }), "Doctor", "2"), move), /Only upcoming/);
  const busy = at(waiting, "Doctor", "2");
  busy.visits.push(online({ id: "taken", date: move.date, time: move.time }));
  assert.throws(() => transition(busy, move), /already booked/);
  const ready = { type: "startNow", visitId: "missed" };
  const begun = transition(at(waiting, "Doctor", "2"), ready).visits[0];
  assert.ok(Math.abs(visitStart(begun) - Date.now()) < 120000);
  assert.equal(begun.rescheduleRequested, undefined);
  assert.throws(() => transition(at(waiting), ready), /current role/);
  assert.throws(() => transition(at(waiting, "Doctor", "1"), ready), /another care professional/);
  const running = online({ status: "In Progress" });
  for (const action of [move, ready]) {
    const again = transition(at(running, "Doctor", "2"), action).visits[0];
    assert.equal(again.status, "Confirmed", "the doctor can give a started call a new time");
    assert.throws(() => transition(at(running, "Doctor", "1"), action), /another care professional/);
    for (const role of ["Patient", "Family", "Admin"])
      assert.throws(() => transition(at(running, role), action), /Only upcoming|current role/);
    const written = at(running, "Doctor", "2");
    assert.throws(() => transition({ ...written, consultations: [{ visitId: "missed" }] }, action), /Only/);
    assert.throws(() => transition({ ...written, savedConsultationVisitIds: ["missed"] }, action), /Only/);
    assert.throws(() => transition(at({ ...running, service: "Home Visit" }, "Doctor", "2"), action), /Only/);
  }
  for (const [minutesAgo, open] of [[-11, false], [-9, true], [59, true], [61, false]]) {
    const near = at(online(indiaSlot(new Date(Date.now() - minutesAgo * 60000))), "Doctor", "2");
    if (open) assert.throws(() => transition(near, ready), /already open/, String(minutesAgo));
    else assert.equal(transition(near, ready).visits[0].status, "Confirmed");
  }
  const clash = at(waiting, "Doctor", "2");
  clash.visits.push(online({ id: "next", ...indiaSlot() }));
  assert.throws(() => transition(clash, ready), /another visit at/);
}
{
  const { callClient } = load("cloud-calls");
  const sent = [];
  const client = () =>
    callClient(async (visitId, operation, body) => {
      sent.push([visitId, operation, body]);
      return operation === "join" ? { joinId: 7 } : {};
    }, new Map());
  (async () => {
    const joined = client();
    await joined.join("v");
    await joined.leave("v");
    await client().leave("v");
    await joined.end("v");
    assert.equal(
      JSON.stringify(sent),
      JSON.stringify([["v", "join", {}], ["v", "leave", { joinId: 7 }], ["v", "end", {}]]),
      "a tab that never joined sends no leave",
    );
    sent.length = 0;
    const renewed = client();
    const { renew, closing } = await renewed.join("v");
    closing("lost.network");
    void renew();
    await renewed.leave("v");
    await renewed.join("v");
    await renewed.leave("v");
    assert.equal(
      JSON.stringify(sent.map(([, operation, body]) => [operation, body.reason])),
      JSON.stringify([["join", null], ["join", null], ["leave", "lost.network"], ["join", null], ["leave", null]]),
      "a renewed join is left too, and a reason belongs to one call only",
    );
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
change({ type: "sos", active: true });
assert.equal(state.sos, true);
change({ type: "sos", active: false });
change({
  type: "record",
  record: {
    name: "Demo.pdf",
    category: "Lab report",
    date: dayKey(),
    detail: "Demo attachment",
  },
});
assert.equal(state.records[0].name, "Demo.pdf");
change({ type: "deleteRecord", recordId: state.records[0].id });
change({ type: "issue", subject: "Demo support request" });
session("Admin");
change({ type: "resolve", issueId: state.issues[0].id });
assert.equal(state.issues[0].resolved, true);
change({ type: "approve", providerId: "2" });
session("Patient");
assert.throws(
  () =>
    transition(state, {
      type: "book",
      visit: {
        providerId: "2",
        date: nextDays()[1],
        time: "09:00 AM",
        service: "Home Visit",
        frequency: "One visit",
        address: "Demo",
        reason: "Demo",
      },
    }),
  /not accepting/,
);
change({ type: "read" });
assert.ok(state.activities.every((n) => n.read));
assert.equal(
  migrate(JSON.parse(JSON.stringify(state))).visits.length,
  state.visits.length,
  "State must round-trip through JSON persistence",
);
assert.equal(
  migrate(initialState).visits.length,
  1,
  "Legacy prototype data must migrate",
);
assert.equal(migrate(initialState).records.length, 2);
assert.throws(() => migrate({ version: 2 }), /invalid/);
console.log(
  "Passed: complete nurse & doctor journeys, linked prescriptions, provider scope, family consent, booking conflicts, rescheduling, daily doses, records, support, SOS, approvals and persistence migration.",
);
