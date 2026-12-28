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
      },
    }).outputText,
    { exports, require: (name) => imports[name], Error },
  );
  return exports;
}
const clinic = load("src/clinic.ts", { "./data": load("src/data.ts") });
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
const clock = new Date(2026, 11, 20, 10, 0);
const request = { status: "Requested", date: "2026-12-20", time: "10:00 AM" };
assert.ok(clinic.upcomingVisit(request, clock));
assert.ok(!clinic.upcomingVisit({ ...request, time: "09:59 AM" }, clock));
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
