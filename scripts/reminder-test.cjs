const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
function load(file, imports = {}) {
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    }).outputText,
    { exports, require: (name) => imports[name], Error },
  );
  return exports;
}
const clinic = load("src/clinic.ts", { "./data": load("src/data.ts"), "./call-window": load("src/call-window.ts") });
const planner = load("src/reminder-plan.ts", { "./clinic": clinic });
const { nextDaily } = load("backend/reminder-time.ts");
assert.equal(
  new Date(
    nextDaily(Date.parse("2026-10-25T00:00:00Z"), "08:00", "Asia/Kolkata"),
  ).toISOString(),
  "2026-10-25T02:30:00.000Z",
);
assert.equal(
  new Date(
    nextDaily(Date.parse("2026-03-08T06:00:00Z"), "02:30", "America/New_York"),
  ).toISOString(),
  "2026-03-09T06:30:00.000Z",
  "skip nonexistent spring DST time",
);
assert.equal(
  new Date(
    nextDaily(Date.parse("2026-11-01T05:45:00Z"), "01:30", "America/New_York"),
  ).toISOString(),
  "2026-11-01T06:30:00.000Z",
  "resolve second fall DST time; occurrence ledger deduplicates the local date",
);
const medicine = {
  id: "med1",
  name: "Private medicine",
  active: true,
  time: "08:00",
  frequency: "Once daily",
};
const prefs = { enabled: true, showNames: false, medicines: {} };
const plan = planner.buildReminderPlan("owner1", [medicine], prefs);
for (const [frequency, times] of [
  ["Twice daily", ["08:00", "20:00"]],
  ["Three times daily", ["08:00", "14:00", "20:00"]],
  ["As needed", []],
]) {
  const row = { ...medicine, frequency, times, time: times[0] || "", logs: {} };
  const alerts = planner.buildReminderPlan("owner1", [row], prefs);
  assert.equal(alerts.map(a => a.hour).join(), times.map(t => Number(t.slice(0,2))).join());
  assert.equal(new Set(alerts.map(a => a.identifier)).size, times.length);
  assert.equal(clinic.scheduledDoses([row], clinic.dayKey()).length, times.length);
  clinic.validateDoseTimes(frequency, times);
}
assert.throws(() => clinic.validateDoseTimes("Twice daily", ["08:00", "08:00"]));
assert.throws(() => clinic.validateDoseTimes("Three times daily", ["08:00"]));
assert.throws(() => clinic.validateDoseTimes("As needed", ["08:00"]));
for (const [wording, frequency] of [
  ["once a day", "Once daily"], ["Twice a day", "Twice daily"], ["BD", "Twice daily"], [" b.i.d. ", "Twice daily"],
  ["TDS", "Three times daily"], ["Thrice  daily", "Three times daily"], ["PRN", "As needed"], ["Once daily", "Once daily"],
  ["Daily", "Once daily"], ["Every night", "Once daily"],
]) assert.equal(clinic.knownFrequency(wording), frequency, wording);
for (const frequency of [
  "Once weekly", "Four times daily", "1-0-1", "1.0.1", "every 8 hours", "Alternate days", "QID", "OD",
  "Twice weekly", "Twice daily for 3 days then once daily", "constructor", "",
]) {
  assert.equal(clinic.knownFrequency(frequency), undefined, frequency);
  assert.equal(clinic.doseCount(frequency), 0, frequency);
  const row = { ...medicine, frequency, times: ["08:00"], logs: {} };
  assert.equal(clinic.scheduledDoses([row], "2026-12-20").length, 0, frequency);
  assert.equal(planner.buildReminderPlan("owner1", [row], {
    ...prefs, medicines: { med1: { enabled: true, times: ["09:00"] } },
  }).length, 0, frequency);
  assert.throws(() => clinic.validateDoseTimes(frequency, ["08:00"]), /Reminders aren't available/);
  clinic.validateDoseTimes(frequency, []);
}
const clock = new Date("2026-12-20T10:00:00+05:30");
const request = { status: "Requested", date: "2026-12-20", time: "10:00 AM" };
assert.ok(clinic.upcomingVisit(request, clock));
assert.ok(clinic.upcomingVisit({ ...request, time: "09:01 AM" }, clock));
assert.ok(!clinic.upcomingVisit({ ...request, time: "09:00 AM" }, clock), "joining closes 60 minutes after the start");
const running = { ...request, status: "In Progress", time: "08:00 AM" };
assert.ok(clinic.upcomingVisit(running, clock));
assert.ok(!clinic.upcomingVisit(running, new Date("2026-12-21T00:00:00+05:30")));
assert.ok(!clinic.upcomingVisit({ ...running, status: "Completed" }, clock));
const later = { ...request, time: "11:30 AM" };
assert.equal(clinic.nextVisit([running, later], clock), later, "a visit that has started is not the next one");
assert.equal(clinic.nextVisit([running], clock), running);
assert.equal(clinic.nextVisit([{ ...request, date: "2026-12-19" }], clock), undefined);
assert.ok(!clinic.upcomingVisit({ ...request, date: "2026-12-19" }, clock));
assert.ok(!clinic.upcomingVisit({ ...request, status: "Cancelled" }, clock));
assert.ok(clinic.upcomingVisit({ ...request, time: "01:00 PM" }, clock));
assert.equal(plan.length, 1);
const together = [
  medicine,
  { ...medicine, id: "med2", name: "Second", frequency: "Twice daily", times: ["08:00", "20:00"] },
  { ...medicine, id: "med3", name: "Third" },
  { ...medicine, id: "med4", frequency: "As needed" },
  { ...medicine, id: "med5", active: false },
];
const grouped = planner.buildReminderPlan("owner1", together, prefs);
assert.equal(grouped.length, 2);
assert.equal(grouped[0].identifier, plan[0].identifier);
assert.match(grouped[0].body, /3 medicines scheduled at 08:00/);
assert.doesNotMatch(grouped[0].body, /Private|Second|Third/);
assert.equal(grouped[1].hour, 20);
const named = planner.buildReminderPlan("server", together, {
  ...prefs, showNames: true, medicines: { med3: { enabled: false } },
});
assert.equal(named.length, 2);
assert.match(named[0].body, /Private medicine, Second\./);
assert.doesNotMatch(named[0].body, /Third/);
assert.equal(plan[0].hour, 8);
assert.ok(!plan[0].body.includes(medicine.name));
assert.equal(
  planner.buildReminderPlan("owner1", [{ ...medicine, active: false }], prefs)
    .length,
  0,
);
assert.equal(
  planner.buildReminderPlan("owner1", [medicine], { ...prefs, enabled: false })
    .length,
  0,
);
assert.equal(
  planner.buildReminderPlan("owner1", [medicine], {
    ...prefs,
    medicines: { med1: { enabled: false, times: ["08:00"] } },
  }).length,
  0,
);
assert.notEqual(
  planner.buildReminderPlan("owner2", [medicine], prefs)[0].identifier,
  plan[0].identifier,
);
assert.equal(
  planner.parseReminderTimes("20:00, 08:00, 08:00").join(","),
  "08:00,20:00",
);
for (const value of ["", "24:00", "8:00", "08:60"])
  assert.throws(() => planner.parseReminderTimes(value));
assert.equal(planner.readReminderPreferences("{broken").enabled, false);
assert.equal(
  planner.buildReminderPlan("owner1", [{ ...medicine, time: "Morning" }], prefs)
    .length,
  0,
);
assert.throws(() =>
  planner.buildReminderPlan(
    "owner1",
    Array.from({ length: 49 }, (_, i) => ({ ...medicine, id: String(i), time: "08:" + String(i).padStart(2, "0") })),
    prefs,
  ),
);
(async () => {
  const scheduled = new Map([
    ["unrelated", { identifier: "unrelated", content: {} }],
  ]);
  const storage = new Map();
  let created = 0;
  const notifications = {
    setNotificationHandler: () => {},
    SchedulableTriggerInputTypes: { DAILY: "daily" },
    getAllScheduledNotificationsAsync: async () => [...scheduled.values()],
    getPresentedNotificationsAsync: async () => [],
    cancelScheduledNotificationAsync: async (id) => scheduled.delete(id),
    scheduleNotificationAsync: async (request) => {
      created++;
      scheduled.set(request.identifier, request);
    },
  };
  const service = load("src/reminder-service.ts", {
    "react-native": { Platform: { OS: "android" } },
    "expo-notifications": notifications,
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: {
        getItem: async (key) => storage.get(key) ?? null,
        setItem: async (key, value) => void storage.set(key, value),
      },
    },
    "./reminder-plan": planner,
  });
  await service.reconcileReminders(plan);
  await service.reconcileReminders(plan);
  assert.equal(created, 1, "sync must not duplicate unchanged alerts");
  assert.equal(scheduled.get(plan[0].identifier).trigger.type, "daily");
  assert.equal(scheduled.get(plan[0].identifier).content.data.medicineId, medicine.id);
  await service.reconcileReminders([
    { ...plan[0], signature: "changed", body: "Changed" },
  ]);
  assert.equal(created, 2, "changed content must replace the alert");
  await service.reconcileReminders(grouped);
  await service.reconcileReminders(grouped);
  assert.equal(scheduled.size, 3, "two time slots and one unrelated notification");
  assert.equal(created, 4);
  assert.equal(scheduled.get(plan[0].identifier).content.body, grouped[0].body);
  assert.equal(scheduled.get(grouped[0].identifier).content.data.medicineId, undefined);
  assert.equal(scheduled.get(grouped[1].identifier).content.data.medicineId, "med2");
  await service.clearMedicineReminders();
  assert.equal(
    scheduled.size,
    1,
    "sign-out/archive must cancel medicine alerts",
  );
  assert.ok(scheduled.has("unrelated"));
  await Promise.all([
    service.reconcileReminders(plan),
    service.clearMedicineReminders(),
  ]);
  assert.equal(
    scheduled.size,
    1,
    "newer cancellation must supersede queued scheduling",
  );
  const alarms = () => scheduled.size - 1;
  const loading = { userId: "user_a", ready: false, role: "", identity: "" };
  const failed = { ...loading, ready: true };
  const loaded = { userId: "user_a", ready: true, role: "Patient", identity: "cloud:user_a:space1" };
  const signedOut = { userId: "", ready: true, role: "", identity: "" };
  const start = async () => {
    await service.releaseForeignReminders(loaded);
    await service.reconcileReminders(plan);
    assert.equal(alarms(), 1);
  };
  await start();
  const before = created;
  await service.releaseForeignReminders(loading);
  assert.equal(alarms(), 1, "a cold start keeps alarms while the account loads");
  await service.releaseForeignReminders(failed);
  assert.equal(alarms(), 1, "a failed load keeps alarms");
  await start();
  assert.equal(created, before, "a successful load leaves unchanged alarms alone");
  for (const [now, why] of [
    [signedOut, "signed out or session expired"],
    [{ ...loading, userId: "user_b" }, "another person signs in, before their data loads"],
    [{ ...failed, userId: "user_b" }, "another person signs in and loading fails"],
    [{ ...loaded, userId: "user_b", identity: "cloud:user_b:space2" }, "account switch"],
    [{ ...loaded, identity: "cloud:user_a:space2" }, "care space switch"],
    [{ ...loaded, role: "Doctor", identity: "" }, "role switch"],
    [{ ...failed, userId: null }, "demo sign-out"],
  ]) {
    await start();
    await service.releaseForeignReminders(now);
    assert.equal(alarms(), 0, why);
  }
  await start();
  await service.reconcileReminders(planner.buildReminderPlan("owner1", [medicine], { ...prefs, enabled: false }));
  assert.equal(alarms(), 0, "reminders turned off, or delivery moved to the server, clears the plan");
  const provider = fs.readFileSync("src/medicine-reminders.tsx", "utf8");
  assert.match(provider, /reconcileReminders\(current\.delivery === "local" \? plan : \[\]\)/);
  assert.equal(provider.match(/reconcileReminders\(\[\]\)/g).length, 2, "only turning off or moving to the server clears directly");
  // Renders the provider once, as if its settings had loaded with this server revision.
  const settings = (revision, signedIn = true) => {
    const sent = [], stored = [], cleared = [], updates = [];
    const loaded = {
      identity: signedIn ? "cloud:me:space" : "demo:me:local",
      tag: "owner1", prefs, revision, delivery: "local",
    };
    let first = true;
    const React = {
      createContext: () => ({ Provider: "provider" }),
      createElement: (type, props) => props.value,
      useEffect: () => {},
      useRef: (current) => ({ current }),
      useState: (initial) => {
        const value = first ? loaded : initial;
        first = false;
        return [value, (next) => updates.push(next)];
      },
    };
    const controls = load("src/medicine-reminders.tsx", {
      react: { __esModule: true, default: React, ...React },
      "react-native": { Platform: { OS: "android" } },
      "@react-native-async-storage/async-storage": {
        __esModule: true,
        default: { setItem: async (key, value) => void stored.push(value) },
      },
      "./reminder-plan": planner,
      "./reminder-service": { reconcileReminders: async (plan) => void cleared.push(plan) },
      "./store": {
        useClinic: () => ({
          state: { session: { role: "Patient", identifier: "me" }, medicines: [medicine] },
          ready: true,
          cloud: signedIn
            ? { userId: "me", spaceId: "space", reminders: { save: async (next) => (sent.push(next), { revision: 4 }) } }
            : undefined,
        }),
      },
    }).MedicineReminderProvider({});
    return { controls, sent, stored, cleared, updates };
  };
  const offline = settings(null);
  for (const change of [
    () => offline.controls.setEnabled(false),
    () => offline.controls.setShowNames(true),
    () => offline.controls.saveMedicine("med1", ["09:00"], true),
  ])
    await assert.rejects(change(), /Connect to the internet and try again/);
  assert.equal(
    [offline.sent, offline.stored, offline.cleared, offline.updates].flat().length,
    0,
    "a refused change must leave the saved settings and alarms alone",
  );
  const online = settings(3);
  await online.controls.setShowNames(true);
  assert.deepEqual([online.sent.length, online.stored.length, online.updates.at(-1).revision], [1, 1, 4]);
  const demo = settings(null, false);
  await demo.controls.setShowNames(true);
  assert.equal(demo.stored.length, 1, "the demo still saves on this phone");
  class CloudError extends Error {
    constructor(status) {
      super("refused");
      this.status = status;
    }
  }
  let failure = null, unregistered = 0;
  const cleared = [];
  const cloud = load("src/cloud-reminders.ts", {
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: { removeItem: async (key) => cleared.push(key) },
    },
    "expo-crypto": {},
    "expo-notifications": {
      unregisterForNotificationsAsync: async () => {
        unregistered++;
        throw new Error("unavailable");
      },
    },
    "./cloud-api": {
      CloudError,
      cloudRequest: async () => {
        if (failure) throw failure;
      },
    },
  });
  await cloud.revokeServerReminders("token");
  failure = new CloudError(404);
  await cloud.revokeServerReminders("token");
  assert.deepEqual([unregistered, cleared.length], [0, 2]);
  for (failure of [new CloudError(401), new Error("offline")])
    await assert.rejects(cloud.revokeServerReminders("token"), failure);
  assert.deepEqual(
    [unregistered, cleared.length],
    [2, 2],
    "a failed sign-out revoke must cancel this phone's push token",
  );
  console.log(
    "Medicine reminder tests passed: privacy, times, account isolation, idempotence and cancellation.",
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
