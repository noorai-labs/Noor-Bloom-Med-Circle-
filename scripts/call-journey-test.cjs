process.env.TZ = "America/New_York";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
function load(file, imports = {}) {
  const module_ = { exports: {} };
  new Function("module", "exports", "require", ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(module_, module_.exports, (name) => imports[name]);
  return module_.exports;
}
const window = load("src/call-window.ts");
const clinic = load("src/clinic.ts", { "./data": load("src/data.ts"), "./call-window": window });
const c = load("src/screens/consultation-status.ts", { "../clinic": clinic, "../call-window": window });
const min = 60_000;
const visit = (more) => ({ id: "v", providerId: "1", date: "2026-12-28", time: "02:40 PM", service: "Online Consultation", status: "Confirmed", ...more });
const start = Date.parse("2026-12-28T14:40:00+05:30");
const state = (more) => ({ serverNow: start, opensAt: start - 10 * min, startsAt: start, endsAt: start + 60 * min, visitStatus: "Confirmed", phase: "open", startedAt: null, endedAt: null, patient: "absent", doctor: "absent", canJoin: true, canEnd: false, canStartNow: false, blocked: null, ...more });
const label = (at, v, call) => c.consultationStatus(visit(v), at, call).label;

// One label for everyone, with and without the server's answer.
for (const call of [undefined, state()]) {
  assert.equal(label(start - 11 * min, {}, call), "Join from 2:30 PM", "times are India time on any phone");
  assert.match(label(start - 26 * 60 * min, {}, call), /^Confirmed$/, "cards for another day do not name a time");
  assert.equal(label(start - 10 * min, {}, call), "Join now");
  assert.equal(label(start, { status: "In Progress" }, call), "In consultation");
  assert.equal(label(start + 60 * min, {}, call), "Missed");
  assert.equal(label(start + 60 * min, { status: "In Progress" }, call), "Consultation ended", "both were there, so it was not missed");
  for (const status of ["Requested", "Completed", "Cancelled"]) assert.equal(label(start, { status }, call && state({ visitStatus: status })), status);
}
assert.equal(label(start, { service: "Home Visit" }), "Confirmed");
assert.equal(label(start, {}, state({ endedAt: start, startedAt: start - min })), "Consultation ended");
assert.equal(label(start + 60 * min, {}, state({ endedAt: start })), "Missed", "ended before both met is still missed once closed");
assert.equal(label(start, {}, state({ blocked: "Verify" })), "Cannot join yet");
assert.equal(label(start, { status: "Completed" }, state({ visitStatus: "In Progress" })), "Completed", "an older answer never undoes a newer status");
assert.equal(label(start, {}, state({ visitStatus: "Cancelled" })), "Cancelled");
assert.equal(label(start, { status: "In Progress" }, state({ startsAt: start + 90 * min, opensAt: start + 80 * min, endsAt: start + 150 * min })), "Join from 4:00 PM", "a started visit that got a new time is confirmed again");
assert.equal(label(start - 25 * min, {}, state({ opensAt: start - 30 * min })), "Join now", "the server sets the window");

const wide = { early: 30, late: 120 };
assert.equal(c.consultationStatus(visit(), start - 25 * min, undefined, wide).label, "Join now", "lists use the deployed window");
assert.equal(c.consultationStatus(visit(), start + 90 * min, undefined, wide).label, "Join now");
assert.equal(label(start + 70 * min, {}, state({ phase: "expired", startedAt: start, endedAt: start + min })), "Consultation ended", "the end is remembered after the window closes");
assert.equal(label(start + 70 * min, {}, state({ phase: "expired", startedAt: start })), "Consultation ended", "a call that simply ran out was not missed");

// Join is enabled by the server, not the phone.
const allowed = (stage, at, call, failed = false) => c.joinAllowed(stage, at, call, failed);
assert.equal(allowed("open", start, undefined), false, "still checking");
assert.equal(allowed("early", start, undefined, true), true, "an older server leaves the choice to join itself");
assert.equal(allowed("missed", start, undefined, true), false);
assert.equal(allowed("open", start, state({ canJoin: false })), false);
assert.equal(allowed("open", start, state()), true);
assert.equal(allowed("ended", start, state({ endedAt: start })), true, "the doctor may reopen when the server says so");
assert.equal(allowed("ended", start, state({ endedAt: start, canJoin: false }), true), false, "a patient cannot rejoin an ended call");
assert.equal(allowed("open", start, state({ canJoin: false }), true), true, "it opened while offline");
assert.equal(allowed("blocked", start, state({ canJoin: false, blocked: "x" }), true), false);
assert.equal(allowed("open", start + 60 * min, state()), false);

// While the first answer loads, a button holds the place of the one to come, and only if one can come.
const expected = (at, v, doctor, noted = false) => c.expectedButton(c.consultationStatus(visit(v), at).stage, doctor, noted);
for (const doctor of [true, false]) {
  assert.equal(expected(start, {}, doctor), "join");
  assert.equal(expected(start, { status: "In Progress" }, doctor), "join");
  for (const v of [{ status: "Requested" }, { status: "Completed" }, { status: "Cancelled" }, { service: "Home Visit" }]) assert.equal(expected(start, v, doctor), undefined);
}
for (const at of [start - 60 * min, start + 60 * min]) assert.deepEqual([expected(at, {}, true), expected(at, {}, false)], ["start", undefined]);
assert.deepEqual([expected(start + 60 * min, { status: "In Progress" }, true), expected(start + 60 * min, { status: "In Progress" }, true, true)], ["start", undefined], "a visit with saved notes is not started again");

assert.deepEqual([0, 1, 59_001, 272_000, 59 * min, 80 * min, 120 * min, 24 * 60 * min, 51 * 60 * min].map(c.countdown), ["00:00", "00:01", "01:00", "04:32", "59:00", "1 hr 20 min", "2 hr", "1 day", "2 days 3 hr"]);
assert.equal(c.countdown(-5000), "00:00");

assert.equal(c.clockOffset(10_000, 4_000, 6_000), 5_000);
assert.equal(c.toPhoneClock(start, 900), start, "network delay does not move the end time");
assert.equal(c.toPhoneClock(start, 20 * min), start - 20 * min);

assert.equal(c.nextCheck(start), 5000);
assert.equal(c.nextCheck(start - 10 * min - 2000, state()), 2200, "asks again as the call opens");
assert.equal(c.nextCheck(start, state(), 1), 10_000);
assert.equal(c.nextCheck(start, state(), 9), min);
assert.equal(c.nextCheck(start - 10 * min - 2000, state(), 9), 2200);

const text = (more, call, role = "Patient", stage = "open", failed = false) => c.waitingText({ stage, role, peer: "Dr Rao", call, failed, now: start, ...more });
assert.equal(text({}, undefined).title, "Checking your appointment…");
assert.match(text({}, undefined, "Patient", "open", true).body, /still try/);
assert.equal(text({}, state({ doctor: "present" })).title, "Dr Rao has joined");
assert.deepEqual(text({}, state({ doctor: "left" })), { title: "Dr Rao has left the call", body: "They can rejoin until 3:40 PM." });
assert.equal(text({}, state({ patient: "present", doctor: "absent" })).title, "Ready to join", "your own presence is not the other person's");
assert.equal(text({}, state({ patient: "present" }), "Doctor").title, "Dr Rao has joined");
assert.equal(text({}, state({ canJoin: false, blocked: "Verify first." })).body, "Verify first.");
assert.equal(text({}, state({ endedAt: start, startedAt: start }), "Patient", "ended").title, "Dr Rao ended this consultation");
assert.match(text({}, state({ endedAt: start, startedAt: start }), "Doctor", "ended").body, /notes/);

assert.deepEqual(["left", "lost", "failed", "encryption", "revoked", "expired", "ended"].map((kind) => c.afterCall(kind, false)), ["waiting", "waiting", "waiting", "waiting", "waiting", "waiting", "visit"]);
assert.equal(c.afterCall("expired", true), "visit");
assert.deepEqual(c.exitNotice({ kind: "left", message: "You left the consultation." }), { title: "You left the consultation", body: "" });
assert.match(c.exitNotice({ kind: "revoked", message: "Removed." }).body, /^Removed\. Please check your appointment/);
console.log("Call journey tests passed.");
