/* global __dirname */
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { mock } = require("node:test");
const ts = require("typescript");
const livekit = require("livekit-client");
const { RoomEvent, DisconnectReason, Track, TrackEvent, VideoQuality } = livekit;
class CloudError extends Error {
  constructor(message, status, reason) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}
const load = (name, modules) => {
  const file = path.join(__dirname, "../src/calls", name);
  const exports_ = {};
  new Function("exports", "require", ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports_, (id) => {
    assert.ok(id in modules, "unexpected import " + id);
    return modules[id];
  });
  return exports_;
};
const access = load("access.ts", { "../cloud-api": { CloudError }, "../call-types": load("../call-types.ts") });
const { transition, exitForDisconnect, mediaProblem, startCallSession, videoOptions, CallFailure } = load("session.ts", { "livekit-client": livekit, "./access": access });

const named = (name) => Object.assign(new Error(name), { name });
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done));
};
const tick = async (ms) => {
  mock.timers.tick(ms);
  await settle();
};

class FakePerson {
  constructor(encrypted = true) {
    this.pubs = new Map();
    this.encrypted = encrypted;
    this.isMicrophoneEnabled = false;
    this.isCameraEnabled = false;
    this.connectionQuality = "good";
    this.isSpeaking = false;
    this.audioLevel = 0;
  }
  get trackPublications() {
    return this.pubs;
  }
  /** The other person's camera, remembering the best copy we asked for. */
  getTrackPublication() {
    return (this.camera ??= { track: {}, setVideoQuality(quality) { this.quality = quality; } });
  }
  setVolume(volume) {
    this.volume = volume;
  }
}
const inputs = { mic: "audioinput", camera: "videoinput" };
class FakeRoom extends EventEmitter {
  constructor(options) {
    super();
    const room = this;
    this.options = structuredClone(videoOptions);
    this.best = options.best ?? 1080; // What the camera can do.
    this.stats = [];
    this.state = "disconnected";
    this.isE2EEEnabled = false;
    this.remoteParticipants = new Map();
    this.calls = [];
    this.fail = options.fail ?? {};
    const local = new FakePerson();
    const capture = (resolution) => (room.height = Math.min(room.best, resolution.height));
    const set = (kind, flag) => async (on) => {
      room.calls.push(kind + (on ? " on" : " off"));
      await options.gate?.[kind];
      if (on && room.fail[kind]) throw room.fail[kind];
      local[flag] = on;
      if (on && !local.pubs.has(kind)) publish(kind, open(kind));
    };
    const open = (kind) => {
      const track = Object.assign(new EventEmitter(), {
        constraints: {},
        stopped: false,
        stop() {
          this.stopped = true;
        },
        mediaStreamTrack: { getSettings: () => ({ facingMode: room.facing ?? "user", deviceId: room.using[inputs[kind]], width: (room.height * 16) / 9, height: room.height }) },
        getSenderStats: async () => room.stats,
        async restartTrack({ facingMode, resolution }) {
          room.calls.push("face " + facingMode);
          if (room.fail["face " + facingMode]) throw named("NotReadableError");
          room.facing = facingMode;
          capture(resolution);
          track.emit(TrackEvent.Restarted);
        },
      });
      return track;
    };
    const publish = (kind, track) => {
      const publication = { isEncrypted: options.localEncrypted !== false, track, videoTrack: track };
      local.pubs.set(kind, publication);
      room.emit(RoomEvent.LocalTrackPublished, publication);
    };
    local.setMicrophoneEnabled = set("mic", "isMicrophoneEnabled");
    local.setCameraEnabled = set("camera", "isCameraEnabled");
    local.createTracks = async () => {
      const { resolution } = room.options.videoCaptureDefaults;
      room.calls.push("camera on");
      await options.gate?.camera;
      if (room.fail.camera) throw room.fail.camera;
      if (room.fail["camera " + resolution.height]) throw room.fail["camera " + resolution.height];
      capture(resolution);
      return [open("camera")];
    };
    local.publishTrack = async (track, publishOptions) => {
      if (room.fail.publish) throw room.fail.publish;
      track.publishOptions = publishOptions;
      local.isCameraEnabled = true;
      publish("camera", track);
    };
    local.getTrackPublication = (source) => local.pubs.get(source === Track.Source.Camera ? "camera" : "mic");
    this.localParticipant = local;
    // What the hardware uses, and what LiveKit was asked for. A device that is off only takes the request.
    this.using = { audioinput: "default", videoinput: "cam1" };
    this.active = { audioinput: "default", videoinput: "cam1" };
    this.gone = new Set();
  }
  getActiveDevice(kind) {
    return this.active[kind];
  }
  async switchActiveDevice(kind, id) {
    this.calls.push("use " + id);
    const local = this.localParticipant;
    const on = kind === "audioinput" ? local.isMicrophoneEnabled : local.isCameraEnabled;
    if (on && this.gone.has(id)) throw named("OverconstrainedError");
    if (on && this.stuck) return false;
    if (on) this.using[kind] = id;
    this.active[kind] = id;
    if (this.leak) local.pubs.get(kind === "audioinput" ? "mic" : "camera").isEncrypted = false;
    return true;
  }
  async disconnect() {
    this.calls.push("disconnect");
  }
  join(person = new FakePerson()) {
    this.remoteParticipants.set("other", person);
    this.emit(RoomEvent.ParticipantConnected, person);
  }
  part(reason) {
    const person = this.remoteParticipants.get("other");
    this.remoteParticipants.delete("other");
    this.emit(RoomEvent.ParticipantDisconnected, person, reason);
  }
  talk(person, level) {
    person.isSpeaking = level !== null;
    person.audioLevel = level ?? 0;
    this.emit(RoomEvent.ActiveSpeakersChanged, []);
  }
  drop(reason) {
    this.state = "disconnected";
    this.emit(RoomEvent.Disconnected, reason);
  }
}
const hour = 3600000;
let held = 0; // Calls keeping the screen on and free to turn.
async function call(options = {}) {
  const room = new FakeRoom(options);
  if (options.other) room.remoteParticipants.set("other", options.other);
  const exits = [],
    views = [],
    voices = [],
    tokens = [],
    reasons = [],
    log = room.calls;
  const session = startCallSession({
    credentials: { serverUrl: "", token: "", roomId: "", sharedKey: "key", endsAt: Date.now() + hour, startedAt: null, role: "Patient", encryption: "required", closing: (reason) => reasons.push(reason), ...options.credentials },
    initialVideo: options.video ?? true,
    open(fail) {
      room.encryptionBroke = fail;
      return {
        room,
        async connect(using) {
          log.push("connect");
          tokens.push(using.token);
          await options.connect?.(room);
          room.state = "connected";
          room.isE2EEEnabled = options.encrypted !== false;
        },
        release: () => log.push("release"),
      };
    },
    mediaDevices: options.media,
    holdScreen() {
      held++;
      return () => held--;
    },
    async startAudio() {
      log.push("audio start");
      if (options.noAudio) throw new Error("no audio");
      return { state: () => ({ outputs: [], activeId: null, canSelect: false }), subscribe: () => () => {}, select: async () => { throw new Error("refused"); }, stop: async () => void log.push("audio stop") };
    },
    check: options.check ?? (async () => ({})),
    onChange: (view) => views.push(view),
    onVoice: (you, peer) => voices.push([you, peer]),
    onExit: (exit) => exits.push(exit),
  });
  await settle();
  return { room, session, exits, log, tokens, reasons, phase: () => views.at(-1).phase, view: () => views.at(-1), views, voice: () => voices.at(-1) };
}
async function done({ session }) {
  session.dispose();
  await settle();
}

(async () => {
  // Pure transitions.
  const from = (phase, met = false, startedAt = null, swapped = false) => ({ phase, met, startedAt, swapped });
  const step = (state, event) => transition(state, event).phase;
  const at = 5;
  assert.equal(step(from("connecting"), { type: "connected", present: false, at }), "waitingForOther");
  assert.deepEqual(transition(from("connecting"), { type: "connected", present: true, at }), from("inConsultation", true, 5));
  assert.equal(transition(from("connecting", false, 2), { type: "connected", present: true, at }).startedAt, 2, "the server's start wins");
  assert.equal(step(from("connecting"), { type: "joined", at }), "connecting");
  assert.equal(step(from("connecting"), { type: "reconnecting" }), "connecting");
  assert.equal(step(from("waitingForOther"), { type: "joined", at }), "inConsultation");
  assert.equal(step(from("waitingForOther"), { type: "departed" }), "waitingForOther");
  assert.equal(step(from("inConsultation", true), { type: "departed" }), "otherLeft");
  assert.deepEqual(transition(from("otherLeft", true, 2), { type: "joined", at }), from("inConsultation", true, 2));
  assert.equal(step(from("inConsultation", true), { type: "reconnecting" }), "reconnecting");
  assert.equal(step(from("reconnecting", true), { type: "joined", at }), "reconnecting");
  assert.equal(step(from("reconnecting", true), { type: "departed" }), "reconnecting");
  assert.equal(step(from("reconnecting", true), { type: "reconnected", present: true, at }), "inConsultation");
  assert.equal(step(from("reconnecting", true), { type: "reconnected", present: false, at }), "otherLeft");
  assert.equal(step(from("reconnecting"), { type: "reconnected", present: false, at }), "waitingForOther");
  for (const [kind, phase] of Object.entries({ left: "left", lost: "left", ended: "ended", expired: "ended", revoked: "ended", failed: "failed", encryption: "failed" })) {
    const over = transition(from("inConsultation", true), { type: "exit", kind });
    assert.equal(over.phase, phase);
    for (const event of [{ type: "joined", at }, { type: "connected", present: true, at }, { type: "reconnecting" }, { type: "exit", kind: "failed" }])
      assert.equal(transition(over, event), over, "a finished call never comes back");
  }

  // Swapping the two videos.
  const swapped = transition(from("inConsultation", true), { type: "swap" });
  assert.equal(swapped.swapped, true);
  assert.equal(transition(swapped, { type: "swap" }).swapped, false);
  const dropped = transition(swapped, { type: "reconnecting" });
  assert.equal(dropped.swapped, true, "a short network drop keeps the layout");
  assert.equal(transition(dropped, { type: "reconnected", present: true, at }).swapped, true);
  assert.equal(transition(dropped, { type: "reconnected", present: false, at }).swapped, false);
  const alone = transition(swapped, { type: "departed" });
  assert.equal(alone.swapped, false);
  assert.equal(transition(alone, { type: "joined", at }).swapped, false, "it starts normal again when they return");
  assert.equal(transition(swapped, { type: "exit", kind: "left" }).swapped, false);
  for (const phase of ["connecting", "waitingForOther", "otherLeft", "ended"])
    assert.equal(transition(from(phase, true), { type: "swap" }).swapped, false, "nobody to swap with in " + phase);

  // Disconnect reasons.
  const why = (reason, connected = true) => exitForDisconnect(reason, { connected, endsAt: 0 }).kind;
  assert.equal(why(DisconnectReason.ROOM_DELETED), "ended");
  assert.equal(why(DisconnectReason.PARTICIPANT_REMOVED), "revoked");
  assert.equal(why(DisconnectReason.DUPLICATE_IDENTITY), "left");
  assert.equal(exitForDisconnect(DisconnectReason.DUPLICATE_IDENTITY, { connected: true, endsAt: 0 }).replaced, true);
  for (const reason of [undefined, DisconnectReason.SIGNAL_CLOSE, DisconnectReason.SERVER_SHUTDOWN, DisconnectReason.STATE_MISMATCH, DisconnectReason.CLIENT_INITIATED]) {
    assert.equal(why(reason), "lost");
    assert.equal(why(reason, false), "failed");
  }

  // Media errors.
  for (const [name, problem] of Object.entries({ NotAllowedError: "denied", PermissionDeniedError: "denied", SecurityError: "denied", NotFoundError: "missing", OverconstrainedError: "missing", NotReadableError: "busy", AbortError: "busy", DOMException: "failed" }))
    assert.equal(mediaProblem({ name }), problem);
  assert.equal(mediaProblem(undefined), "failed");

  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });

  // Order, waiting, meeting, leaving, rejoining.
  let c = await call();
  assert.equal(held, 1, "the screen is held during a call");
  assert.deepEqual(c.log, ["audio start", "connect", "mic on", "camera on"], "audio, then connect, then microphone, then camera");
  assert.equal(c.phase(), "waitingForOther");
  c.room.join();
  assert.equal(c.phase(), "inConsultation");
  assert.equal(c.view().startedAt, Date.now());
  c.room.part(DisconnectReason.CLIENT_INITIATED);
  assert.equal(c.phase(), "otherLeft");
  assert.equal(c.view().remote.leftOnPurpose, true);
  c.room.join();
  c.room.part(DisconnectReason.SIGNAL_CLOSE);
  assert.equal(c.view().remote.leftOnPurpose, false);
  assert.deepEqual(c.exits, [], "the other person leaving never ends the call");
  // Reconnecting, by either LiveKit path.
  for (const event of [RoomEvent.Reconnecting, RoomEvent.SignalReconnecting]) {
    c.room.join();
    c.room.emit(event);
    assert.equal(c.phase(), "reconnecting");
    c.room.emit(RoomEvent.Reconnected);
    assert.equal(c.phase(), "inConsultation");
  }
  // One exit, everything released, in order.
  const stopped = [...c.room.localParticipant.pubs.values()].map((item) => item.track);
  c.session.leave();
  assert.equal(held, 0, "leaving lets go of the screen at once");
  c.session.leave();
  c.room.drop(DisconnectReason.CLIENT_INITIATED);
  c.room.emit(RoomEvent.EncryptionError, new Error());
  await settle();
  assert.deepEqual(c.exits.map((e) => e.kind), ["left"], "one exit only");
  assert.ok(stopped.every((track) => track.stopped));
  assert.deepEqual(c.log.slice(-3), ["disconnect", "audio stop", "release"]);
  assert.equal(c.room.eventNames().length, 0, "no listeners stay");
  c.session.dispose();
  await settle();
  assert.equal(c.log.filter((item) => item === "disconnect").length, 1);

  // Camera and microphone failures never end the call, and can be retried.
  c = await call({ fail: { camera: named("NotReadableError"), mic: named("SecurityError") } });
  assert.deepEqual([c.view().mic.problem, c.view().camera.problem], ["denied", "busy"]);
  assert.equal(c.phase(), "waitingForOther");
  c.room.fail = {};
  c.session.toggleCamera();
  await settle();
  assert.deepEqual(c.view().camera, { on: true, busy: false, problem: null });
  // Switching camera: a failure puts the first one back.
  c.session.switchCamera();
  await settle();
  assert.equal(c.view().facing, "environment");
  c.room.fail = { "face user": true };
  c.session.switchCamera();
  await settle();
  assert.equal(c.view().facing, "environment");
  assert.match(c.view().notice, /Could not switch/);
  c.room.fail = { "face user": true, "face environment": true };
  c.session.switchCamera();
  await settle();
  assert.deepEqual(c.view().camera, { on: false, busy: false, problem: "busy" });
  assert.deepEqual(c.exits, []);
  await done(c);

  // Audio only, and no audio route: the call still runs.
  c = await call({ video: false, noAudio: true });
  assert.deepEqual(c.log, ["audio start", "connect", "mic on"]);
  await assert.rejects(c.session.selectAudio("speaker"));
  await done(c);
  c = await call();
  await assert.rejects(c.session.selectAudio("speaker"), /refused/, "a refused route is reported, never hidden");
  await done(c);

  // Choosing a microphone or camera.
  const named_ = (kind, id, label = id) => ({ kind, deviceId: id, label });
  const usb = named_("audioinput", "usb", "USB mic"),
    cam2 = named_("videoinput", "cam2");
  const computer = [named_("audioinput", "default", "Default"), usb, named_("videoinput", "cam1"), cam2, named_("audiooutput", "out"), named_("audioinput", "", ""), named_("audioinput", "unnamed", "")];
  const media = { list: computer, async enumerateDevices() { return this.list; } };
  const uses = (one) => one.log.filter((item) => item.startsWith("use "));
  c = await call({ media });
  assert.deepEqual(c.view().devices.mic, { options: [{ id: "default", name: "Default" }, { id: "usb", name: "USB mic" }], activeId: "default" }, "only real, named devices");
  assert.deepEqual(c.view().devices.camera.options.map((item) => item.id), ["cam1", "cam2"]);
  await c.session.selectDevice("mic", "usb");
  assert.equal(c.view().devices.mic.activeId, "usb");
  await assert.rejects(c.session.selectDevice("mic", "invented"), /not available/);
  // Refused: the old one keeps working and is the one shown.
  c.room.gone.add("cam2");
  await assert.rejects(c.session.selectDevice("camera", "cam2"));
  assert.deepEqual([c.view().devices.camera.activeId, c.view().camera.on, c.view().camera.problem], ["cam1", true, null]);
  // Neither starts: the call goes on without a camera.
  c.room.gone.add("cam1");
  await assert.rejects(c.session.selectDevice("camera", "cam2"));
  assert.deepEqual(c.view().camera, { on: false, busy: false, problem: "missing" });
  assert.deepEqual(c.exits, []);
  // Unplugged: fall back and say so.
  c.room.gone.add("usb");
  media.list = computer.filter((item) => item !== usb);
  c.room.emit(RoomEvent.MediaDevicesChanged);
  await settle();
  assert.equal(c.view().devices.mic.activeId, "default");
  assert.equal(c.view().mic.on, true);
  assert.match(c.view().notice, /USB mic was disconnected. Now using Default/);
  await done(c);
  media.list = computer;
  c = await call({ media });
  c.room.stuck = true;
  await assert.rejects(c.session.selectDevice("mic", "usb"), /did not change/, "a silent refusal is not reported as success");
  await done(c);
  // Off stays off, and the choice is used when it is turned on.
  c = await call({ media, video: false });
  c.session.toggleMic();
  await settle();
  await c.session.selectDevice("mic", "usb");
  await c.session.selectDevice("camera", "cam2");
  assert.deepEqual([c.view().mic.on, c.view().camera.on], [false, false]);
  assert.deepEqual([c.view().devices.mic.activeId, c.view().devices.camera.activeId], ["usb", "cam2"]);
  assert.deepEqual(c.log.filter((item) => /^(mic|camera)/.test(item)), ["mic on", "mic off"]);
  media.list = computer.filter((item) => item !== usb);
  c.room.emit(RoomEvent.MediaDevicesChanged);
  await settle();
  assert.deepEqual([c.view().mic.on, c.view().devices.mic.activeId], [false, "default"], "unplugged while muted");
  await done(c);
  // A replacement that is not encrypted closes the call.
  media.list = computer;
  c = await call({ media });
  c.room.leak = true;
  await c.session.selectDevice("mic", "usb");
  assert.deepEqual(c.exits.map((e) => e.kind), ["encryption"]);
  // Phones have no list.
  c = await call();
  assert.deepEqual(c.view().devices.mic, { options: [], activeId: null });
  await assert.rejects(c.session.selectDevice("mic", "usb"));
  assert.deepEqual(uses(c), []);
  await done(c);

  // Encryption is never optional.
  const plain = { isEncrypted: false };
  const breaks = [
    [{ encrypted: false }],
    [{ credentials: { encryption: "none" } }],
    [{ credentials: { sharedKey: "" } }],
    [{ localEncrypted: false }],
    [{ other: Object.assign(new FakePerson(), { pubs: new Map([["mic", plain]]) }) }],
    [{ connect: async () => { throw new CallFailure("encryption", "unsupported"); } }],
    [{}, (room) => room.emit(RoomEvent.EncryptionError, new Error())],
    [{}, (room) => room.emit(RoomEvent.TrackPublished, plain)],
    [{}, (room) => room.emit(RoomEvent.TrackSubscribed, {}, plain)],
    [{}, (room) => { room.isE2EEEnabled = false; room.emit(RoomEvent.Reconnected); }],
  ];
  for (const [index, [options, act]] of breaks.entries()) {
    c = await call(options);
    act?.(c.room);
    await settle();
    assert.deepEqual(c.exits.map((e) => e.kind), ["encryption"], "encryption case " + index);
    assert.equal(held, 0);
    assert.equal(c.phase?.(), "failed");
    if (index < 3 || index === 4) assert.ok(!c.log.includes("mic on"), "nothing is published without encryption");
  }

  // Connecting: refused, too slow, and too slow only in encryption.
  c = await call({ connect: async (room) => { room.drop(DisconnectReason.JOIN_FAILURE); throw new Error("no route"); } });
  assert.deepEqual(c.exits.map((e) => e.kind), ["failed"]);
  assert.equal(held, 0);
  c = await call({ connect: () => new Promise(() => {}) });
  await tick(30000);
  assert.deepEqual(c.exits.map((e) => e.kind), ["failed"], "a slow network is not blamed on encryption");
  c = await call({ connect: (room) => { room.state = "connected"; return new Promise(() => {}); } });
  await tick(30000);
  assert.deepEqual(c.exits.map((e) => e.kind), ["encryption"]);
  c = await call({ credentials: { endsAt: Date.now() - 1 } });
  assert.deepEqual(c.exits.map((e) => e.kind), ["expired"]);

  // Leaving the screen while connecting, or while a permission prompt is open.
  let open;
  c = await call({ connect: () => new Promise((resolve) => (open = resolve)) });
  assert.equal(held, 1, "connecting holds the screen too");
  c.session.dispose();
  assert.equal(held, 0, "so does going away");
  open();
  await settle();
  assert.deepEqual(c.exits, [], "an unmounted screen hears nothing");
  assert.deepEqual(c.log, ["audio start", "connect", "disconnect", "audio stop", "release"]);
  let allow;
  c = await call({ gate: { mic: new Promise((resolve) => (allow = resolve)) } });
  assert.equal(c.phase(), "waitingForOther", "a prompt does not hide the call");
  c.session.dispose();
  allow();
  await settle();
  assert.ok(c.room.localParticipant.pubs.get("mic").track.stopped, "a late microphone is stopped");

  const sending = (item) => [item.view().mic.on, item.view().camera.on];
  // The room closing: ask the server why.
  const because = async (check, reason = DisconnectReason.ROOM_DELETED, role = "Patient") => {
    let refuse = false;
    const one = await call({ credentials: { role }, check: async () => { if (refuse) return check(); } });
    refuse = true;
    one.room.drop(reason);
    await settle();
    await tick(4000);
    assert.equal(one.exits.length, 1);
    assert.equal(held, 0);
    return one.exits[0];
  };
  const refuse = (reason, status = 403) => async () => { throw new CloudError("Because " + reason, status, reason); };
  assert.deepEqual(await because(refuse("ended")), { kind: "ended", message: "The doctor ended the consultation.", code: "ended" });
  assert.match((await because(refuse("ended"), undefined, "Doctor")).message, /for everyone/);
  assert.equal((await because(refuse("completed"))).kind, "ended");
  assert.deepEqual(await because(refuse("expired")), { kind: "expired", message: "Because expired", code: "expired" });
  assert.deepEqual(await because(refuse("cancelled")), { kind: "revoked", message: "Because cancelled", code: "cancelled" });
  assert.equal((await because(refuse("ended"), DisconnectReason.PARTICIPANT_REMOVED)).kind, "ended");
  assert.equal((await because(async () => { throw new TypeError("offline"); })).kind, "ended");
  assert.equal((await because(() => new Promise(() => {}))).kind, "ended", "a silent server does not hold the screen");
  assert.equal((await because(async () => {}, DisconnectReason.SIGNAL_CLOSE)).kind, "lost");
  assert.equal((await because(async () => {}, DisconnectReason.DUPLICATE_IDENTITY)).replaced, true);

  // The regular check: end of the window, refusals, and the server's start time.
  c = await call({ check: async () => ({ startedAt: 42 }) });
  assert.equal(c.view().startedAt, 42);
  await tick(hour);
  assert.deepEqual(c.exits.map((e) => e.kind), ["expired"]);
  c = await call({ check: refuse("rescheduled") });
  assert.deepEqual(c.exits, [{ kind: "revoked", message: "Because rescheduled", code: "rescheduled" }]);

  // Ending for everyone.
  c = await call();
  await c.session.endForEveryone(async () => { throw new Error("offline"); });
  assert.deepEqual(c.exits, []);
  assert.equal(c.view().ending, false);
  assert.match(c.view().notice, /Could not end/);
  await c.session.endForEveryone(async () => { c.room.drop(DisconnectReason.ROOM_DELETED); });
  assert.deepEqual(c.exits, [{ kind: "ended", message: "You ended the consultation for everyone.", code: "button" }]);

  // A lost connection: joins again with new credentials for as long as it takes.
  let online = true;
  const renewing = async (options = {}) => {
    online = true;
    let joins = 0;
    return call({
      ...options,
      check: async () => { if (!online) throw new TypeError("offline"); return options.check?.(); },
      credentials: { token: "first", renew: async () => { joins++; if (options.renew) await options.renew(joins); return { token: "again " + joins, sharedKey: "key" }; }, ...options.credentials },
    });
  };
  const lose = async (one) => {
    online = false;
    one.room.isE2EEEnabled = true;
    const local = one.room.localParticipant;
    local.pubs.clear();
    local.isMicrophoneEnabled = local.isCameraEnabled = false;
    one.room.drop();
    await settle();
  };
  c = await renewing({ other: new FakePerson() });
  c.session.setPlace("hidden", true);
  await settle();
  await lose(c);
  for (let i = 0; i < 40; i++) await tick(15000);
  assert.deepEqual([c.phase(), c.exits, c.tokens], ["reconnecting", [], ["first"]], "ten minutes without a network do not end the call");
  assert.equal(held, 1, "the call service stays");
  assert.deepEqual(sending(c), [true, false]);
  online = true;
  c.session.setPlace("front", true);
  await settle();
  assert.deepEqual([c.phase(), c.tokens], ["inConsultation", ["first", "again 1"]], "coming back tries at once");
  assert.deepEqual(sending(c), [true, true]);
  // Muting while it reconnects is kept.
  await lose(c);
  c.session.toggleMic();
  online = true;
  await tick(1000);
  assert.deepEqual([c.phase(), ...sending(c)], ["inConsultation", false, true]);
  await lose(c);
  c.session.leave(undefined, "notification");
  await tick(60000);
  assert.deepEqual([c.exits.map((e) => e.kind), c.reasons, c.tokens.length], [["left"], ["left.notification"], 3], "leaving stops the tries");
  // A join that is refused for a moment is tried again; one that fails to connect too.
  let broken = false;
  c = await renewing({ renew: async (n) => { if (n === 1) throw new CloudError("This call just changed.", 409); }, connect: async (room) => { if (broken) { broken = false; room.drop(DisconnectReason.JOIN_FAILURE); throw new Error("no route"); } } });
  await lose(c);
  online = broken = true;
  await tick(1000);
  await tick(2000);
  assert.deepEqual([c.phase(), c.exits], ["reconnecting", []]);
  await tick(4000);
  assert.deepEqual([c.phase(), c.tokens], ["waitingForOther", ["first", "again 2", "again 3"]]);
  await done(c);
  // What ended meanwhile stays ended, and is never joined again.
  for (const [reason, kind] of [["ended", "ended"], ["cancelled", "revoked"], ["rescheduled", "revoked"], ["access", "revoked"], ["expired", "expired"]]) {
    let gone = false;
    c = await renewing({ check: async () => { if (gone) return refuse(reason)(); } });
    await lose(c);
    online = gone = true;
    await tick(1000);
    assert.deepEqual([c.exits.map((e) => e.kind), c.reasons, c.tokens], [[kind], [kind + "." + reason], ["first"]]);
    assert.equal(held, 0);
  }
  // The end of the window closes it out of sight and offline.
  c = await renewing({ credentials: { endsAt: Date.now() + 60000 } });
  c.session.setPlace("hidden", true);
  await lose(c);
  for (let i = 0; i < 5; i++) await tick(15000);
  assert.deepEqual([c.exits.map((e) => e.kind), c.reasons], [["expired"], ["expired.time"]]);
  // Encryption is checked again.
  const unsafe = new FakePerson();
  unsafe.pubs.set("camera", { isEncrypted: false });
  c = await renewing();
  await lose(c);
  c.room.remoteParticipants.set("other", unsafe);
  online = true;
  await tick(1000);
  assert.deepEqual([c.exits.map((e) => e.kind), c.reasons], [["encryption"], ["encryption.track"]]);
  assert.ok(!c.log.slice(c.log.lastIndexOf("connect")).includes("mic on"));

  // Background without the call service: off while away, back as it was, and the room stays.
  c = await call();
  c.session.toggleCamera();
  await settle();
  c.session.setPlace("hidden", false);
  await settle();
  assert.deepEqual(sending(c), [false, false]);
  assert.deepEqual(c.exits, []);
  c.session.setPlace("front", false);
  await settle();
  assert.deepEqual(sending(c), [true, false], "only what was on comes back");
  assert.match(c.view().notice, /^Your microphone was paused .*background/);
  await tick(6000);
  assert.equal(c.view().notice, "");
  c.room.drop();
  assert.equal(c.exits[0].kind, "lost");
  // Without the call service, Android's own permission prompt looks "hidden".
  c = await call({ video: false, gate: { mic: new Promise((resolve) => (allow = resolve)) } });
  c.session.setPlace("hidden", false);
  allow();
  await settle();
  c.session.setPlace("front", false);
  await tick(500);
  assert.deepEqual(c.log.filter((item) => item.startsWith("mic")), ["mic on"], "a permission prompt does not mute the call");
  assert.equal(c.view().notice, "");
  await done(c);
  // With it: the microphone goes on everywhere, the camera only while its owner can see the call.
  let checks = 0;
  c = await call({ other: new FakePerson(), check: async () => { checks++; if (checks > 3) throw new CloudError("Ended.", 409, "ended"); return {}; } });
  c.session.setPlace("front", true);
  c.session.setPlace("floating", true);
  await settle();
  assert.deepEqual(sending(c), [true, true], "the floating window keeps both");
  c.room.remoteParticipants.get("other").isMicrophoneEnabled = true;
  c.room.talk(c.room.remoteParticipants.get("other"), 1);
  assert.deepEqual(c.voice(), [0, 0], "no wave runs off screen");
  c.session.setPlace("hidden", true);
  await settle();
  assert.deepEqual(sending(c), [true, false], "locked: the other person sees the camera go off");
  c.session.setPlace("floating", true);
  await settle();
  assert.deepEqual(sending(c), [true, true], "unlocked with the window still there");
  c.session.cameraFreed();
  await settle();
  assert.deepEqual(sending(c), [true, false], "another app took the camera");
  c.session.setPlace("front", true);
  await settle();
  assert.deepEqual(sending(c), [true, true]);
  assert.match(c.view().notice, /^Your camera was paused/);
  assert.ok(c.voice()[1] > 0, "the wave is back");
  c.session.cameraFreed();
  await settle();
  assert.deepEqual(sending(c), [true, true], "on screen, a released camera is our own doing");
  c.session.toggleCamera();
  await settle();
  c.session.setPlace("hidden", true);
  c.session.setPlace("front", true);
  await settle();
  assert.deepEqual(sending(c), [true, false], "a camera that was off stays off");
  // The service failing later stops the microphone.
  c.session.setPlace("hidden", true);
  c.session.setPlace("hidden", false);
  await settle();
  assert.deepEqual(sending(c), [false, false]);
  // The access check goes on out of sight and closes the call.
  for (let i = 0; i < 3; i++) await tick(15000);
  assert.deepEqual(c.exits.map((e) => e.kind), ["ended"]);
  // A phone call: both directions go quiet, then come back.
  c = await call({ other: new FakePerson(), video: false });
  c.session.setPlace("hidden", true);
  c.session.setInterrupted(true);
  await settle();
  assert.deepEqual([c.view().mic.on, c.room.remoteParticipants.get("other").volume], [false, 0]);
  const late = new FakePerson();
  c.room.emit(RoomEvent.TrackSubscribed, {}, { isEncrypted: true }, late);
  assert.equal(late.volume, 0, "someone who joins during a phone call is quiet too");
  c.session.setInterrupted(false);
  await settle();
  assert.deepEqual([c.view().mic.on, c.room.remoteParticipants.get("other").volume], [true, 1]);
  c.session.toggleMic();
  c.session.setInterrupted(true);
  c.session.setInterrupted(false);
  await settle();
  assert.equal(c.view().mic.on, false, "a phone call never unmutes anyone");
  await done(c);
  assert.equal(held, 0, "every exit in this file let go of the screen");

  // The screen itself, on each platform, with both packages working, missing or failing.
  const screen = ({ os = "android", isPad = false, installed = true, broken = false } = {}) => {
    const calls = [];
    const act = (name) => async (value) => {
      calls.push(value === undefined ? name : name + " " + value);
      if (broken) throw new Error("refused");
    };
    const packages = {
      "expo-keep-awake": { activateKeepAwakeAsync: act("awake"), deactivateKeepAwake: act("sleep") },
      "expo-screen-orientation": { OrientationLock: { PORTRAIT_UP: "portrait" }, unlockAsync: act("unlock"), lockAsync: act("lock") },
    };
    const modules = { expo: { requireOptionalNativeModule: () => (installed && os !== "web" ? {} : null) }, "react-native": { Platform: { OS: os, isPad } } };
    for (const [id, value] of Object.entries(packages))
      Object.defineProperty(modules, id, { enumerable: true, get() { assert.ok(installed, "never load a package the build lacks"); return value; } });
    return { ...load("screen.ts", modules), calls };
  };
  const on = "awake consultation-call",
    away = "sleep consultation-call";
  for (const broken of [false, true]) {
    const one = screen({ broken });
    const back = one.holdScreen();
    back();
    one.holdScreen();
    await settle();
    assert.deepEqual(one.calls, [on, "unlock", away, "lock portrait", on, "unlock"], "a quick rejoin keeps its own hold");
  }
  let one = screen({ os: "ios", isPad: true });
  one.holdScreen()();
  await settle();
  assert.deepEqual(one.calls, [on, away], "an iPad turns freely already");
  one = screen({ installed: false });
  one.lockPortrait();
  one.holdScreen()();
  await settle();
  assert.deepEqual(one.calls, []);
  const page = new EventTarget();
  globalThis.document = page;
  one = screen({ os: "web" });
  const back = one.holdScreen();
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  back();
  page.dispatchEvent(new Event("visibilitychange"));
  await settle();
  assert.deepEqual(one.calls, [on, on, away], "browsers lose the wake lock in a hidden tab");
  delete globalThis.document;

  // Up to 1080p, and less where it does not fit.
  const layers = (item) => item.room.localParticipant.pubs.get("camera").track.publishOptions.videoSimulcastLayers.map((l) => l.height);
  assert.deepEqual(videoOptions.videoCaptureDefaults.resolution, { width: 1920, height: 1080, frameRate: 30, aspectRatio: 16 / 9 });
  c = await call({ other: new FakePerson() });
  assert.deepEqual([c.room.height, ...layers(c)], [1080, 360, 720]);
  c.room.best = 720;
  c.session.switchCamera();
  await settle();
  assert.deepEqual([c.room.height, ...layers(c)], [720, 180, 360], "a lesser second camera does not send 720p twice");
  c.room.best = 1080;
  c.session.switchCamera();
  await settle();
  assert.deepEqual([c.room.height, ...layers(c)], [1080, 360, 720], "and back at full size");
  // Only a large view gets 1080p.
  const watched = () => c.room.remoteParticipants.get("other").camera.quality;
  assert.equal(watched(), VideoQuality.HIGH);
  c.session.swap();
  assert.equal(watched(), VideoQuality.MEDIUM, "small tile");
  c.session.swap();
  assert.equal(watched(), VideoQuality.HIGH);
  c.session.setPlace("floating", true);
  assert.equal(watched(), VideoQuality.MEDIUM, "floating window");
  c.session.setPlace("front", true);
  await settle();
  // A phone that stays too slow goes down once. A slow network, a short dip or an unwatched layer does not count.
  const faces = () => c.log.filter((line) => line.startsWith("face")).length;
  const wait = async (count) => { for (let i = 0; i < count; i++) await tick(5000); };
  const before1080 = faces();
  for (const stats of [[{ framesPerSecond: 8, qualityLimitationReason: "bandwidth" }], [{ framesPerSecond: 0, qualityLimitationReason: "none" }], [{ framesPerSecond: 28, qualityLimitationReason: "none" }], []]) {
    c.room.stats = stats;
    await wait(4);
  }
  const busyPhone = [{ framesPerSecond: 0 }, { framesPerSecond: 24, qualityLimitationReason: "cpu" }];
  c.room.stats = busyPhone;
  await wait(2);
  c.room.stats = [];
  await wait(1);
  c.room.stats = busyPhone;
  await wait(2);
  assert.equal(faces(), before1080);
  await wait(1);
  assert.deepEqual([faces(), c.room.height, ...layers(c)], [before1080 + 1, 720, 180, 360]);
  c.room.stats = [{ framesPerSecond: 5, qualityLimitationReason: "cpu" }];
  await wait(10);
  assert.equal(faces(), before1080 + 1, "never a second restart");
  c.session.switchCamera();
  await settle();
  assert.equal(c.room.height, 720, "the other camera stays at 720p too");
  assert.deepEqual(c.exits, []);
  await done(c);
  // The camera refuses 1080p, is really in use, or cannot be published.
  c = await call({ fail: { "camera 1080": named("NotReadableError") } });
  assert.deepEqual([c.view().camera.on, c.room.height, ...layers(c)], [true, 720, 180, 360]);
  await done(c);
  for (const [error, tries] of [["NotReadableError", 2], ["NotAllowedError", 1]]) {
    c = await call({ fail: { camera: named(error) } });
    assert.equal(c.log.filter((line) => line === "camera on").length, tries);
    assert.equal(c.view().camera.on, false);
    await done(c);
  }
  c = await call({ fail: { publish: new Error("no") } });
  assert.deepEqual([c.view().camera.on, c.view().camera.problem, c.exits.length], [false, "failed", 0]);
  await done(c);

  // Who is talking.
  const friend = new FakePerson();
  friend.isMicrophoneEnabled = true;
  c = await call({ other: friend });
  const me = c.room.localParticipant;
  const before = c.views.length;
  assert.deepEqual(c.voice(), [0, 0]);
  c.room.talk(friend, 0.25);
  assert.deepEqual(c.voice(), [0, 0.5]);
  c.room.talk(me, 1);
  assert.deepEqual(c.voice(), [1, 0.5], "both at once");
  c.room.talk(friend, 0.01);
  assert.deepEqual(c.voice(), [1, 0.35], "quiet speech still shows");
  c.room.talk(friend, null);
  assert.deepEqual(c.voice(), [1, 0]);
  assert.equal(c.views.length, before, "speaking never renders the screen");
  c.room.talk(friend, 0.25);
  friend.isMicrophoneEnabled = false;
  c.room.emit(RoomEvent.TrackMuted);
  assert.deepEqual(c.voice(), [1, 0], "muted, whatever the last report said");
  friend.isMicrophoneEnabled = true;
  c.room.emit(RoomEvent.TrackUnmuted);
  c.session.toggleMic();
  await settle();
  assert.deepEqual(c.voice(), [0, 0.5], "muting yourself");
  c.session.toggleMic();
  await settle();
  c.room.emit(RoomEvent.Reconnecting);
  assert.deepEqual(c.voice(), [0, 0], "reconnecting");
  c.room.emit(RoomEvent.Reconnected);
  assert.deepEqual(c.voice(), [1, 0.5]);
  c.room.part(DisconnectReason.CLIENT_INITIATED);
  assert.deepEqual(c.voice(), [1, 0], "gone");
  c.session.leave();
  assert.deepEqual(c.voice(), [0, 0], "stops on exit");
  await done(c);
  c = await call({ other: friend });
  c.room.talk(friend, 1);
  assert.deepEqual(c.voice(), [0, 1]);
  await done(c);
  assert.deepEqual(c.voice(), [0, 0], "stops when the screen goes away");

  // Rises fast, fades slowly, and the wave runs only while there is something to show.
  const runs = [];
  let loops = 0;
  class Value {}
  const { createVoice } = load("voice.ts", {
    "react-native": {
      Platform: { OS: "android" },
      Animated: {
        Value,
        timing: (value, config) => ({ start: (end) => runs.push({ ...config, end }) }),
        loop: () => ({ start: () => loops++, stop: () => loops-- }),
      },
    },
  });
  const voice = createVoice();
  voice.hear(0);
  assert.equal(runs.length + loops, 0, "idle does nothing");
  voice.hear(0.5);
  voice.hear(0.5);
  assert.equal(runs.length, 1, "the same level starts nothing new");
  voice.hear(0);
  const [up, down] = runs;
  assert.ok(up.useNativeDriver && down.useNativeDriver);
  assert.ok(down.duration >= up.duration * 3, "no flicker between words");
  voice.hear(0.8);
  down.end({ finished: false });
  assert.equal(loops, 1, "talking again during the fade keeps the wave");
  voice.hear(0);
  runs.at(-1).end({ finished: true });
  assert.equal(loops, 0, "stops once it has faded");
  voice.hear(0.4);
  assert.equal(loops, 1);
  console.log("Call session tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
