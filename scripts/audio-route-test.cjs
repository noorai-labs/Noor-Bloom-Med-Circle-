/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { mock } = require("node:test");
const ts = require("typescript");
const load = (name, modules = {}) => {
  const file = path.join(__dirname, "../src/calls", name);
  const exports_ = {};
  new Function("exports", "require", ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports_, (id) => modules[id]);
  return exports_;
};
const policy = load("audio-route-policy.ts");
const { createAudioRoute, defaultOutput } = policy;
const speaker = { id: "speaker", kind: "speaker", name: "Speaker" };
const earpiece = { id: "earpiece", kind: "earpiece", name: "Phone earpiece" };
const wired = { id: "wired", kind: "wired", name: "Wired headset" };
const buds = { id: "bt", kind: "bluetooth", name: "Buds" };
const car = { id: "car", kind: "default", name: "CarPlay" };
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A phone whose route only moves when it accepts the request. */
function phone({ video = true, outputs = [speaker, earpiece], activeId = "earpiece", canSelect = true } = {}) {
  const device = { outputs, activeId, canSelect, ignore: false, applied: [], stops: 0 };
  const snapshot = (extra) => ({ outputs: device.outputs, activeId: device.activeId, canSelect: device.canSelect, ...extra });
  const created = createAudioRoute(
    {
      pick: (list, newest) => defaultOutput(list, newest, video),
      async apply(id) {
        device.applied.push(id);
        if (device.throws) throw new Error("refused");
        if (!device.ignore) device.activeId = id;
        return snapshot();
      },
      read: async () => snapshot(),
      stop: async () => void device.stops++,
    },
    snapshot(),
  );
  device.route = created.route;
  device.change = async (next, extra) => {
    Object.assign(device, next);
    created.update(snapshot(extra));
    await settle();
  };
  return device;
}

// A promise that never settles would otherwise end the script early with success.
process.exitCode = 1;
(async () => {
  mock.timers.enable({ apis: ["setTimeout"] });

  // Defaults.
  assert.equal(defaultOutput([speaker, earpiece], null, true), "speaker");
  assert.equal(defaultOutput([speaker, earpiece], null, false), "earpiece");
  assert.equal(defaultOutput([speaker], null, false), "speaker", "a tablet has no earpiece");
  assert.equal(defaultOutput([speaker, earpiece, buds, wired], null, true), "wired");
  assert.equal(defaultOutput([speaker, earpiece, buds, wired], "bt", true), "bt");
  assert.equal(defaultOutput([speaker, earpiece, car], null, true), "car");
  assert.equal(defaultOutput([], null, true), null);

  // Video starts on the speaker, a headset takes over, and unplugging goes back.
  let p = phone();
  await settle();
  assert.equal(p.route.state().activeId, "speaker");
  await p.change({ outputs: [speaker, earpiece, wired] });
  assert.equal(p.route.state().activeId, "wired");
  await p.change({ outputs: [speaker, earpiece, wired, buds] });
  assert.equal(p.route.state().activeId, "bt", "the headset connected last wins");
  await p.change({ outputs: [speaker, earpiece, wired] });
  assert.equal(p.route.state().activeId, "wired");
  p.ignore = true;
  await p.change({ outputs: [speaker, earpiece] });
  assert.equal(p.route.state().activeId, null, "a device that is gone is never shown as active");
  p.ignore = false;
  mock.timers.tick(1000);
  await settle();
  assert.equal(p.route.state().activeId, "speaker", "a refused fallback is retried");

  // An explicit choice survives system resets, until its device goes or a headset is connected.
  p = phone({ outputs: [speaker, earpiece, buds], activeId: "bt" });
  await p.route.select("earpiece");
  await p.change({ activeId: "speaker" }, { reset: true });
  assert.equal(p.route.state().activeId, "earpiece", "restored after WebRTC resets the route");
  await p.change({ outputs: [speaker, earpiece, buds, wired] });
  assert.equal(p.route.state().activeId, "wired", "a new headset takes over from an explicit choice");
  await p.route.select("speaker");
  await p.change({}, { reset: true });
  assert.equal(p.route.state().activeId, "speaker", "the person can switch back");
  await p.change({ outputs: [speaker, earpiece, buds] });
  assert.equal(p.route.state().activeId, "speaker", "another headset leaving changes nothing");
  await p.route.select("bt");
  await p.change({ outputs: [speaker, earpiece] });
  assert.equal(p.route.state().activeId, "speaker");
  await p.change({ activeId: "earpiece" });
  assert.equal(p.route.state().activeId, "earpiece", "a change made in Control Center is shown, not fought");

  // Nothing is applied during a phone call. The route returns afterwards.
  p = phone();
  await settle();
  p.applied = [];
  await p.change({ activeId: "earpiece" }, { interrupted: true, reset: true });
  assert.deepEqual(p.applied, []);
  await p.change({}, { interrupted: false });
  assert.equal(p.route.state().activeId, "speaker");

  // iOS cannot route until LiveKit configures the session.
  p = phone({ canSelect: false });
  await settle();
  assert.deepEqual(p.applied, []);
  await assert.rejects(p.route.select("speaker"));
  await p.change({ canSelect: true });
  assert.equal(p.route.state().activeId, "speaker");

  // Success is only reported once the route is really active.
  p = phone({ outputs: [speaker, earpiece, buds], activeId: "bt" });
  await settle();
  p.ignore = true;
  let result = "waiting";
  const watch = (promise) => promise.then(() => (result = "ok"), (error) => (result = error.message));
  watch(p.route.select("speaker"));
  await settle();
  assert.equal(result, "waiting", "accepted is not confirmed");
  await p.change({ activeId: "speaker" });
  assert.equal(result, "ok");

  result = "waiting";
  p.applied = [];
  watch(p.route.select("bt"));
  mock.timers.tick(2999);
  await settle();
  assert.equal(result, "waiting");
  mock.timers.tick(1);
  await settle();
  assert.match(result, /did not change/);
  assert.equal(p.route.state().activeId, "speaker");
  assert.deepEqual(p.applied, ["bt", "speaker"], "the failed request is cancelled");

  result = "waiting";
  watch(p.route.select("bt"));
  await p.change({ outputs: [speaker, earpiece] });
  assert.match(result, /disconnected/);

  // A headset connected while another output is still being confirmed wins.
  result = "waiting";
  p.ignore = true;
  watch(p.route.select("earpiece"));
  await settle();
  p.ignore = false;
  await p.change({ outputs: [speaker, earpiece, wired] });
  assert.match(result, /headset was connected/);
  assert.equal(p.route.state().activeId, "wired");
  await p.change({ outputs: [speaker, earpiece] });
  assert.equal(p.route.state().activeId, "speaker");
  p.ignore = true;

  result = "waiting";
  watch(p.route.select("earpiece"));
  const second = p.route.select("speaker");
  await settle();
  assert.match(result, /Another/);
  await second;
  p.throws = true;
  await assert.rejects(p.route.select("earpiece"), /refused/);
  await assert.rejects(p.route.select("missing"));

  // Stop is idempotent and final.
  p = phone();
  await settle();
  let calls = 0;
  p.route.subscribe(() => calls++);
  p.ignore = true;
  result = "waiting";
  watch(p.route.select("earpiece"));
  assert.equal(p.route.stop(), p.route.stop());
  await settle();
  assert.match(result, /ended/);
  assert.equal(p.stops, 1);
  p.applied = [];
  await p.change({ outputs: [speaker, earpiece, wired] });
  mock.timers.tick(10000);
  await settle();
  assert.equal(calls, 0);
  assert.deepEqual(p.applied, []);
  await assert.rejects(p.route.select("speaker"));

  // Web: real devices only, confirmed by LiveKit.
  let supported = true;
  const web = load("audio-route.web.ts", {
    "livekit-client": { RoomEvent: { MediaDevicesChanged: "a", ActiveDeviceChanged: "b", LocalTrackPublished: "c" }, supportsAudioOutputSelection: () => supported },
    "./audio-route-policy": policy,
  });
  let devices = [{ kind: "audiooutput", deviceId: "", label: "" }];
  const bus = new Map();
  const media = { enumerateDevices: async () => devices, addEventListener: (n, f) => bus.set(n, f), removeEventListener: (n) => bus.delete(n) };
  Object.defineProperty(globalThis, "navigator", { value: { mediaDevices: media }, configurable: true });
  let active;
  const room = {
    getActiveDevice: () => active,
    async switchActiveDevice(_kind, id) {
      if (id === "broken") throw new Error("no sink");
      active = id;
    },
    on: (n, f) => bus.set(n, f),
    off: (n) => bus.delete(n),
  };
  const browser = await web.startAudioRoute({ video: true, room });
  assert.deepEqual(browser.state(), { outputs: [{ id: "default", kind: "default", name: "System default" }], activeId: "default", canSelect: false });
  devices = [
    { kind: "audiooutput", deviceId: "x", label: "USB Headset" },
    { kind: "audiooutput", deviceId: "broken", label: "Monitor" },
    { kind: "audioinput", deviceId: "m", label: "Mic" },
  ];
  bus.get("c")();
  await settle();
  assert.deepEqual(browser.state().outputs.map((o) => o.kind), ["default", "wired", "default"]);
  assert.equal(browser.state().canSelect, true);
  await browser.select("x");
  assert.equal(browser.state().activeId, "x");
  await assert.rejects(browser.select("broken"), /no sink/);
  assert.equal(browser.state().activeId, "x");
  await browser.select("default");
  assert.equal(active, "", "an unlisted default uses the empty sink ID");
  await browser.stop();
  assert.equal(bus.size, 0);
  supported = false;
  assert.equal((await web.startAudioRoute({ video: true, room })).state().canSelect, false);

  // The call button looks selected for these, whoever changed the route.
  const switched = (kind) => policy.isSwitchedOutput(kind && { id: "x", kind, name: "" });
  assert.deepEqual(["speaker", "bluetooth", "wired", "earpiece", "default", undefined].map(switched), [true, true, true, false, false, false]);

  // Native wrapper: the session is handed over cleanly and a failure never fails the call.
  const native = (module, os) => {
    const log = [];
    const api = load("audio-route.native.ts", {
      "@livekit/react-native": {
        AudioSession: { startAudioSession: async () => void log.push("livekit start"), stopAudioSession: async () => void log.push("livekit stop") },
        setupIOSAudioManagement: (_speaker, own) => void log.push(own ? "call policy" : "default policy"),
      },
      expo: { requireOptionalNativeModule: () => module && module(log) },
      "react-native": { Platform: { OS: os } },
      "./audio-route-policy": policy,
    });
    return { log, start: () => api.startAudioRoute({ video: true }) };
  };
  const working = (log) => {
    const snapshot = { outputs: [speaker, earpiece], activeId: "speaker", canSelect: true };
    return {
      addListener: () => ({ remove: () => void log.push("unlisten") }),
      start: async () => (log.push("start"), snapshot),
      read: async () => snapshot,
      select: async () => snapshot,
      stop: async () => void log.push("stop"),
    };
  };
  let app = native(working, "ios");
  const one = await app.start();
  const two = await app.start();
  await one.stop();
  assert.deepEqual(app.log, ["call policy", "start", "unlisten", "stop", "default policy", "call policy", "start"], "a late stop of the old call leaves the new one alone");
  await two.stop();
  for (const module of [null, (log) => ({ ...working(log), start: async () => { throw new Error("no audio"); } })]) {
    app = native(module, "android");
    const old = await app.start();
    assert.deepEqual(old.state(), { outputs: [], activeId: null, canSelect: false });
    await assert.rejects(old.select("speaker"));
    await Promise.all([old.stop(), old.stop()]);
    assert.deepEqual(app.log.filter((line) => line.startsWith("livekit")), ["livekit start", "livekit stop"]);
  }
  process.exitCode = 0;
  console.log("Audio route: defaults, fallback, confirmation, stop, web and native wrappers passed.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
