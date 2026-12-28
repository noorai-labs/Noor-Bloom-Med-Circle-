/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { mock } = require("node:test");
const ts = require("typescript");

const file = path.join(__dirname, "../src/calls/background.ts");
const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done));
};
const wait = async (ms) => {
  mock.timers.tick(ms);
  await settle();
};
const emitter = () => {
  const all = new Set();
  return {
    all,
    addListener(name, run) {
      const item = { name, run, remove: () => all.delete(item) };
      all.add(item);
      return item;
    },
    emit: (name, event) => [...all].filter((item) => item.name === name).forEach((item) => item.run(event)),
  };
};

/** One call on a pretend phone. `service` is what start() answers, or null for an app build without it. */
async function phone({ os = "android", service = true, permission = { granted: true }, killed } = {}) {
  const log = [],
    heard = [],
    tasks = [],
    alerts = [];
  const native = { ...emitter(), answer: service };
  native.start = async (at) => {
    log.push("start " + at);
    if (native.answer instanceof Error) throw native.answer;
    return native.answer;
  };
  native.allowFloating = async (on) => void log.push("float " + on);
  native.stop = async () => void log.push("stop");
  if (killed !== undefined) native.wasKilled = async () => killed;
  const audio = emitter(),
    app = emitter();
  let answer;
  const modules = {
    expo: { requireOptionalNativeModule: (name) => (name === "CallAudio" ? audio : service === null ? null : native) },
    "expo-notifications": {
      getPermissionsAsync: async () => permission,
      requestPermissionsAsync: () => (log.push("prompt"), new Promise((done) => (answer = done))),
    },
    "react-native": {
      Platform: { OS: os },
      Alert: { alert: (title, body, buttons) => alerts.push(buttons) },
      Linking: { openSettings: () => void log.push("settings") },
      AppRegistry: { registerHeadlessTask: (name) => tasks.push(name) },
      AppState: { addEventListener: (name, run) => app.addListener(name, run) },
    },
    "./session": { isOver: (phase) => ["ended", "left", "failed"].includes(phase) },
  };
  const exports_ = {};
  new Function("exports", "require", code)(exports_, (id) => modules[id]);
  const call = exports_.keepCall({
    place: (place, kept) => heard.push(place + (kept ? " kept" : "")),
    hangUp: (code) => heard.push("hang up " + code),
    cameraFreed: () => heard.push("camera freed"),
    interrupted: (value) => heard.push("interrupted " + value),
  });
  await settle();
  let view = { phase: "connecting", mic: { on: false, busy: false }, camera: { on: false, busy: false }, startedAt: null };
  return {
    log, heard, native, audio, app, tasks, alerts, call,
    answer: async () => (answer(), settle()),
    async update(change) {
      view = { ...view, ...change };
      call.update(view);
      await settle();
    },
  };
}
const talking = { phase: "inConsultation", mic: { on: true, busy: false } };

(async () => {
  mock.timers.enable({ apis: ["setTimeout"] });

  // The service starts once the microphone is allowed; the floating window only once connected.
  let p = await phone({ service: false });
  assert.deepEqual(p.tasks, ["CallBackground"], "timers go on in the background");
  assert.deepEqual(p.log, ["start null"]);
  p.native.emit("onPlace", { place: "hidden" });
  assert.deepEqual(p.heard, ["hidden"], "not kept: the session pauses the microphone");
  p.native.emit("onPlace", { place: "front" });
  await p.update({ phase: "waitingForOther", mic: { on: false, busy: true } });
  p.native.answer = true;
  await p.update({ mic: { on: true, busy: true } });
  assert.equal(p.heard.at(-1), "front kept");
  assert.ok(!p.log.includes("float true"), "a prompt may still be open");
  await p.update({ mic: { on: true, busy: false } });
  assert.equal(p.log.at(-1), "float true");
  p.call.focus(false);
  assert.equal(p.log.at(-1), "float false", "a page opened on top of the call never floats");
  await p.update({ phase: "inConsultation" });
  assert.equal(p.log.at(-1), "float false");
  p.call.focus(true);
  assert.equal(p.log.at(-1), "float true");
  await p.update({ phase: "inConsultation", startedAt: 5 });
  assert.equal(p.log.at(-1), "start 5", "the notification gets the running time");
  await p.update({ camera: { on: false, busy: true } });
  assert.equal(p.log.at(-1), "float false", "a camera prompt cannot open the floating window");
  await p.update({ camera: { on: true, busy: false } });
  assert.deepEqual(p.log.slice(-2).sort(), ["float true", "start 5"], "the service may now use the camera");
  for (const place of ["floating", "hidden", "front"]) {
    p.native.emit("onPlace", { place });
    assert.equal(p.heard.at(-1), place + " kept");
  }
  p.app.emit("change", "background");
  assert.equal(p.heard.at(-1), "front kept", "a prompt is not the background");
  p.native.emit("onCameraFreed");
  assert.equal(p.heard.at(-1), "camera freed");
  p.audio.emit("onChange", { interrupted: true });
  assert.equal(p.heard.at(-1), "interrupted true");
  p.native.emit("onHangUp", { code: "swiped" });
  assert.equal(p.heard.at(-1), "hang up swiped");
  assert.equal(p.alerts.length, 0, "an app build that cannot tell says nothing");

  // Ending stops the service once and lets go of everything, even with a start still queued.
  p.call.update({ ...talking, camera: { on: false, busy: false }, startedAt: 9 });
  p.call.stop();
  p.call.stop();
  await p.update({ mic: { on: false, busy: false } });
  await wait(5000);
  assert.deepEqual(p.log.filter((item) => item === "stop"), ["stop"]);
  assert.equal(p.log.at(-1), "stop", "nothing starts again after the end");
  assert.equal(p.native.all.size + p.audio.all.size + p.app.all.size, 0);

  // The phone closed the app during the last call.
  for (const killed of [false, true]) {
    p = await phone({ killed });
    assert.equal(p.alerts.length, killed ? 1 : 0);
    p.call.stop();
  }
  p.alerts[0].at(-1).onPress();
  assert.ok(p.log.includes("settings"));

  // Refused by the phone: said to the session, never thrown, and no floating window.
  p = await phone({ service: new Error("refused") });
  await p.update(talking);
  p.native.emit("onPlace", { place: "hidden" });
  assert.equal(p.heard.at(-1), "hidden");
  assert.ok(!p.log.includes("float true"));
  p.call.stop();

  // Notifications: asked once, after a quiet moment, on screen, and never while floating is possible.
  p = await phone({ permission: { granted: false, canAskAgain: true } });
  await p.update(talking);
  await wait(1900);
  p.native.emit("onPlace", { place: "floating" });
  await wait(100);
  assert.ok(!p.log.includes("prompt"), "not from the floating window");
  p.native.emit("onPlace", { place: "front" });
  await p.update({});
  await wait(2000);
  assert.deepEqual(p.log.slice(-2), ["float false", "prompt"]);
  await p.answer();
  assert.deepEqual(p.log.slice(-2).sort(), ["float true", "start null"], "shows the notification now");
  await p.update({});
  await wait(5000);
  assert.equal(p.log.filter((item) => item === "prompt").length, 1);
  p.call.stop();
  p = await phone({ permission: { granted: false, canAskAgain: false } });
  await p.update(talking);
  await wait(2000);
  assert.ok(!p.log.includes("prompt"), "refused for good: the call just goes on");
  assert.equal(p.log.at(-1), "float true");
  p.call.stop();

  // An older app build pauses as before; iOS goes on by itself.
  p = await phone({ service: null });
  p.app.emit("change", "background");
  assert.deepEqual([p.heard, p.tasks], [["hidden"], []]);
  p.call.stop();
  p = await phone({ os: "ios", service: null });
  p.app.emit("change", "inactive");
  assert.deepEqual(p.heard, []);
  p.app.emit("change", "background");
  p.app.emit("change", "active");
  assert.deepEqual(p.heard, ["hidden kept", "front kept", "interrupted false"]);
  p.call.stop();
  assert.equal(p.app.all.size, 0);
  console.log("Call background tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
