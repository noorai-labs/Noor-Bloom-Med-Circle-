const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, imports = {}, globals = {}) {
  const exports = {};
  const src = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  vm.runInNewContext(
    ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, require: (n) => imports[n] ?? {}, Promise, Error, JSON, Number, String, Map, Math, Object, Array, ...globals },
  );
  return exports;
}

let now = 0;
let timers = [];
let nextId = 1;
const clock = {
  setTimeout: (fn, ms) => (timers.push({ id: nextId, at: now + ms, fn }), nextId++),
  clearTimeout: (id) => (timers = timers.filter((t) => t.id !== id)),
  setInterval: () => nextId++,
  clearInterval: () => {},
};
function advance(ms) {
  now += ms;
  for (;;) {
    const due = timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at)[0];
    if (!due) return;
    timers = timers.filter((t) => t !== due);
    due.fn();
  }
}

const released = { mic: 0, pc: 0, ws: 0, dc: 0 };
class FakeTarget {
  constructor() {
    this.handlers = {};
  }
  addEventListener(type, fn) {
    (this.handlers[type] ??= []).push(fn);
  }
  emit(type, ev) {
    (this.handlers[type] ?? []).forEach((fn) => fn(ev));
  }
}
class FakeDataChannel extends FakeTarget {
  constructor() {
    super();
    this.readyState = "open";
    this.sent = [];
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    released.dc++;
  }
}
let lastPc;
class FakePeer extends FakeTarget {
  constructor() {
    super();
    lastPc = this;
    this.connectionState = "new";
  }
  addTrack() {}
  createDataChannel() {
    return (this.dc = new FakeDataChannel());
  }
  async getStats() {
    return new Map();
  }
  close() {
    released.pc++;
  }
}
let lastWs;
class FakeWebSocket {
  constructor(url) {
    lastWs = this;
    this.url = url;
    this.readyState = 1;
    this.sent = [];
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    released.ws++;
  }
}
const micTrack = { enabled: true, stop: () => released.mic++ };
const media = {
  PeerConnection: FakePeer,
  getMicrophone: async () => ({ getAudioTracks: () => [micTrack], getTracks: () => [micTrack] }),
  playRemote: () => {},
  startAudio: async () => {},
  stopAudio: async () => {},
};

const network = load("src/voice-live/network.ts");
const { LiveCall, askForResends } = load("src/voice-live/live-call.ts", { "./media": media, "./network": network }, { WebSocket: FakeWebSocket, ...clock });

async function newCall(muted = false) {
  const closed = [];
  const events = [];
  const levels = [];
  const weak = [];
  const call = new LiveCall(
    { signalUrl: "wss://voice.test/w/mum-1/rtc", ticket: "SECRET.TICKET", iceServers: [] },
    {
      onReady: () => events.push("ready"),
      onEvent: (event) => events.push(event.type),
      onLevel: (mic, bloom) => levels.push([mic, bloom]),
      onWeakNetwork: (on) => weak.push(on),
      onClosed: (reason, resumable) => closed.push({ reason, resumable }),
    },
  );
  await call.connect(muted);
  const remote = { enabled: true };
  lastPc.emit("track", { track: remote, streams: [{}] });
  return { call, pc: lastPc, dc: lastPc.dc, ws: lastWs, remote, closed, events, levels, weak };
}
const data = (dc, ev) => dc.emit("message", { data: JSON.stringify(ev) });
const played = (dc) => dc.sent.filter((m) => m.type === "played").map((m) => `${m.turn}:${m.seq}`);

(async () => {
  {
    const line = "a=rtpmap:111 opus/48000/2\r\n";
    assert.equal(askForResends("v=0\r\n" + line + "a=x\r\n"), "v=0\r\n" + line + "a=rtcp-fb:111 nack\r\na=x\r\n");
    assert.equal(askForResends(undefined), undefined);
  }
  {
    const watch = new network.NetworkWatch();
    let at = 0, got = 0, lost = 0;
    const second = (received, missing, off) => {
      let on;
      for (let i = 1; i <= 10; i++) on = watch.update((at += 100), (lost += missing / 10), (got += received / 10), off);
      return on;
    };
    assert.equal(second(50, 0), false);
    assert.equal(second(0, 0), false, "Bloom pausing is not a weak network");
    assert.equal(second(50, 1), false, "one lost packet is not heard");
    assert.equal(second(40, 10), true, "lost audio shows the notice");
    assert.equal(second(50, 0), true, "it stays long enough to read");
    for (let i = 0; i < 4; i++) second(50, 0);
    assert.equal(second(50, 0), false, "it goes once the audio is clean");
    assert.equal(watch.update((at += 100), NaN, NaN, true), true, "a dropped connection counts without stats");

    const { call, pc, weak } = await newCall();
    let packetsLost = 0;
    pc.getStats = async () => [{ type: "inbound-rtp", kind: "audio", packetsLost, packetsReceived: 100 }];
    await call.poll();
    packetsLost = 20;
    await call.poll();
    await call.poll();
    assert.deepEqual(weak, [true], "the screen is told once");
    call.close();
  }
  {
    const { ws } = await newCall();
    assert.ok(!ws.url.includes("SECRET"), "ticket must not be in the URL");
    assert.equal(ws.sent.length, 0);
    ws.onopen();
    assert.deepEqual(ws.sent[0], { type: "auth", ticket: "SECRET.TICKET" });
  }

  {
    const { dc } = await newCall();
    data(dc, { type: "segment", turn: 1, seq: 1, text: "Hi" });
    data(dc, { type: "segment_end", turn: 1, seq: 1 });
    advance(150);
    assert.deepEqual(played(dc), [], "not before playout delay");
    advance(60);
    assert.deepEqual(played(dc), ["1:1"]);
  }

  {
    const { dc, remote } = await newCall();
    data(dc, { type: "segment_end", turn: 2, seq: 3 });
    data(dc, { type: "segment_end", turn: 3, seq: 4 });
    data(dc, { type: "stop", turn: 2 });
    assert.equal(remote.enabled, false, "stop mutes buffered audio");
    advance(500);
    assert.deepEqual(played(dc), ["3:4"], "turn 2 unheard, turn 3 acked");
    data(dc, { type: "segment", turn: 4, seq: 5, text: "Next" });
    assert.equal(remote.enabled, true, "next segment unmutes");
    data(dc, { type: "segment_end", turn: 4, seq: 5 });
    data(dc, { type: "segment_end", turn: 5, seq: 5 });
    data(dc, { type: "stop", turn: 4 });
    advance(500);
    assert.deepEqual(played(dc), ["3:4", "5:5"]);
  }

  {
    const { call, pc, dc, remote, events } = await newCall();
    data(dc, { type: "segment", turn: 3, seq: 1, text: "New reply" });
    data(dc, { type: "stop", turn: 2 });
    assert.equal(remote.enabled, true, "an older stop cannot mute a newer reply");
    assert.deepEqual(events, ["segment"], "an older stop cannot interrupt the UI");

    pc.getStats = async () => [
      { type: "inbound-rtp", kind: "audio", jitterBufferEmittedCount: 1 },
    ];
    await call.poll();
    data(dc, { type: "segment_end", turn: 3, seq: 1 });
    advance(199);
    assert.deepEqual(played(dc), [], "missing delay preserves the playback buffer");
    advance(1);
    assert.deepEqual(played(dc), ["3:1"]);
  }

  {
    const before = { ...released };
    const { dc, closed } = await newCall();
    data(dc, { type: "segment_end", turn: 1, seq: 1 });
    data(dc, { type: "ended", reason: "idle" });
    advance(500);
    assert.deepEqual(played(dc), [], "no acks after close");
    assert.equal(released.mic - before.mic, 1);
    assert.equal(released.pc - before.pc, 1);
    assert.equal(released.ws - before.ws, 1);
    assert.deepEqual(closed, [{ reason: "idle", resumable: false }]);
    const lost = await newCall();
    data(lost.dc, { type: "ended", reason: "peer_lost" });
    assert.deepEqual(lost.closed, [{ reason: "peer_lost", resumable: true }]);
  }

  {
    const api = load("src/voice-live/api.ts", { "expo-crypto": { randomUUID: () => "id" }, "../cloud-config": { apiUrl: "" } });
    const { resumeDelay } = load("src/voice-live/use-live-voice.ts", {
      react: {},
      "react-native": {},
      "./api": api,
      "./live-call": {},
    }, { setTimeout: clock.setTimeout });
    const err = (status, body = {}) => new api.LiveError("x", status, body);
    assert.equal(resumeDelay(err(409, { retryAfterMs: 3000 })), 3000);
    assert.equal(resumeDelay(err(409, { retryAfterMs: 10 })), 500, "never hammer the API");
    assert.equal(resumeDelay(err(409)), 2000);
    assert.equal(resumeDelay(err(503)), 2000);
    assert.equal(resumeDelay(new Error("network")), 2000);
    assert.equal(resumeDelay(err(410)), null);
    assert.equal(resumeDelay(err(403)), null);
  }

  {
    const requests = [];
    const sent = [];
    let events;
    let finished = 0;
    const opts = { space: "mock", language: "en-IN", getToken: async () => "mock",
      onCallFinished() { finished++; },
      onLevel() {}, onLanguage(language) { opts.language = language; } };
    const { useLiveVoice } = load("src/voice-live/use-live-voice.ts", {
      react: {
        useState: value => [value, () => {}],
        useRef: current => ({ current }),
        useEffect: effect => effect(),
        useCallback: fn => fn,
      },
      "react-native": { AppState: { addEventListener() {} } },
      "./api": { requestLiveSession: async (_, request) => {
        requests.push(request);
        return { sessionId: "mock-session" };
      } },
      "./live-call": { LiveCall: class {
        constructor(_, callbacks) { events = callbacks; }
        async connect() {}
        send(event) { sent.push(event); return true; }
      } },
    });
    const voice = useLiveVoice(opts);
    assert.ok(await voice.start("consent", "te-IN", undefined, "pooja"));
    assert.equal(requests[0].language, "te-IN");
    assert.equal(voice.switchLanguage("hi-IN"), false);
    events.onEvent({ type: "capabilities", languageSwitch: true });
    assert.equal(voice.switchLanguage("hi-IN"), true);
    assert.equal(sent[0].language, "hi-IN");
    assert.equal(requests.length, 1);
    events.onEvent({ type: "language", language: "hi-IN" });
    assert.equal(opts.language, "hi-IN");
    events.onClosed("peer_lost", true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests[1].sessionId, "mock-session");
    assert.equal(requests[1].language, "te-IN");
    assert.equal(requests[0].voice, "pooja");
    assert.equal(requests[1].voice, undefined, "a reconnect never sends a voice");
    assert.equal(finished, 0, "reconnecting must keep the voice screen open");
    for (const reason of ["caller_ended", "idle", "max_duration", "ended"]) {
      if (finished) assert.ok(await voice.start("consent", "hi-IN"));
      const before = finished;
      events.onClosed(reason, false);
      events.onClosed(reason, false);
      assert.equal(finished, before + 1, reason + " returns to Bloom AI once");
    }
  }

  const plain = (value) => JSON.parse(JSON.stringify(value));
  const booking = load("src/voice-live/booking.ts", {}, { Date, Set });
  const slot = (option, more) => ({ option, name: "Dr Asha Rao", kind: "Doctor", specialty: "Cardiology",
    date: "2026-12-29", day: "Tuesday, 29 December", times: ["09:00 AM", "02:00 PM"],
    services: ["Online Consultation", "Home Visit"], ...more });

  {
    const { parseSlots, groupSlots, longDay, bookingMessage, formatFee } = booking;
    assert.equal(parseSlots(undefined), null);
    assert.equal(parseSlots([{}, null, "x"]), null, "a list of bad entries is not \"nothing free\"");
    assert.deepEqual(plain(parseSlots([])), []);
    const kept = parseSlots([slot(1), slot(1), slot(2, { date: "2026-02-31" }), slot(3, { times: ["25:00", 9] }),
      slot(4, { services: [] }), slot(5, { kind: "Admin" }), slot("6"), slot(7, { name: " " }), slot(8, { times: ["bad", "10:00 AM"] })]);
    assert.deepEqual(plain(kept.map((o) => [o.option, o.times])), [[1, ["09:00 AM", "02:00 PM"]], [8, ["10:00 AM"]]]);
    const groups = groupSlots(parseSlots([slot(1, { date: "2026-12-31" }),
      slot(2, { name: "Meena", kind: "Nurse", specialty: "" }), slot(3)]));
    assert.deepEqual(plain(groups.map((g) => [g.name, g.specialty, g.days.map((d) => d.option)])),
      [["Dr Asha Rao", "Cardiology", [3, 1]], ["Meena", "Nurse", [2]]]);
    assert.equal(longDay("2026-12-29"), "Tuesday, 29 December");
    assert.equal(longDay("soon"), "");
    assert.equal(formatFee({ feeMinor: 50000, currency: "INR" }), "₹500");
    assert.equal(formatFee({}), "Charges confirmed by the provider");
    const text = (status) => bookingMessage(status).text;
    for (const status of ["Confirmed", "Requested"]) assert.equal(bookingMessage(status).tone, "success");
    for (const status of ["forbidden", "unavailable", "stale_offer", "unknown", "pending", "failed"])
      assert.equal(bookingMessage(status).tone, "warning", status);
    assert.match(text("forbidden"), /patient or family account/);
    assert.match(text("unavailable"), /no longer free/);
    assert.equal(text("stale_offer"), text("unavailable"));
    assert.equal(text("pending"), text("unknown"));
    assert.doesNotMatch(text("unknown"), /sent/);
    assert.match(text("failed"), /Nothing was booked/);
  }

  {
    const cells = [];
    let at = 0;
    let hangUp = Promise.resolve();
    const cell = (make) => (cells[at++] ??= make());
    const sent = [];
    let events;
    let open = true;
    const { useLiveVoice } = load("src/voice-live/use-live-voice.ts", {
      react: {
        useState: (value) => {
          const c = cell(() => {
            const made = { value };
            made.set = (next) => (made.value = typeof next === "function" ? next(made.value) : next);
            return made;
          });
          return [c.value, c.set];
        },
        useRef: (current) => cell(() => ({ current })),
        useEffect() {},
        useCallback: (fn) => fn,
      },
      "react-native": { AppState: { addEventListener() {} } },
      "./api": { requestLiveSession: async () => ({ sessionId: "s" }), endLiveSession: () => hangUp, LiveError: Error },
      "./booking": booking,
      "./live-call": { LiveCall: class {
        constructor(_, callbacks) { events = callbacks; }
        async connect() {}
        close() {}
        send(event) { if (open) sent.push(plain(event)); return open; }
      } },
    }, clock);
    const opts = { space: "s", language: "en-IN", getToken: async () => "t", onCallFinished() {}, onLevel() {}, onFallback() {} };
    const view = () => ((at = 0), useLiveVoice(opts));
    const pick = { option: 1, time: "09:00 AM", service: "Home Visit" };
    const slots = () => events.onEvent({ type: "slots", options: [slot(1)] });
    const offer = () => events.onEvent({ type: "offer", offerId: "vo_1", offer: { providerName: "Dr Asha Rao" } });

    await view().start("consent");
    assert.equal(view().slots, null, "an old server never opens the card");
    slots();
    assert.equal(view().slots.length, 1);
    events.onEvent({ type: "slots", options: "bad" });
    assert.equal(view().slots.length, 1, "bad data is ignored");

    view().pick(pick);
    view().pick({ ...pick, time: "02:00 PM" });
    assert.deepEqual(sent, [{ type: "pick", ...pick }], "a double tap sends one pick");
    advance(7999);
    assert.deepEqual(plain(view().picking), pick);
    advance(1);
    assert.equal(view().picking, null, "a pick with no offer is released");
    view().pick(pick);
    assert.equal(sent.length, 2);

    offer();
    assert.equal(view().picking, null);
    assert.equal(view().offer.id, "vo_1");
    view().answer("yes");
    view().answer("yes");
    view().answer("no");
    assert.deepEqual(sent.slice(2), [{ type: "text", text: "yes" }], "one answer until the server replies");
    assert.equal(view().answering, "yes");
    events.onEvent({ type: "offer_cleared" });
    assert.equal(view().offer, null);
    assert.equal(view().answering, null);
    assert.equal(view().slots.length, 1, "a cleared offer returns to the times");

    offer();
    view().answer("yes");
    events.onEvent({ type: "booking", status: "unavailable", operationId: "op" });
    assert.deepEqual([view().slots, view().offer, view().answering], [null, null, null]);
    assert.equal(view().booking.status, "unavailable");
    slots();
    assert.equal(view().booking.status, "unavailable", "new times keep the reason on screen");
    events.onEvent({ type: "booking", operationId: "op" });
    assert.equal(view().booking.status, "unknown");
    events.onEvent({ type: "booking", status: "Requested", operationId: "op" });
    slots();
    assert.equal(view().booking, null);

    open = false;
    view().pick(pick);
    assert.equal(view().picking, null, "a closed channel never shows a pending time");
    open = true;
    view().pick(pick);
    offer();
    view().end();
    assert.deepEqual([view().slots, view().offer, view().picking], [null, null, null], "ending clears the card");
    await view().start("consent");
    const inCall = events;
    let over;
    hangUp = new Promise((resolve) => (over = resolve));
    view().end();
    const again = view().start("consent");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(events, inCall, "a new call waits until the last one is over");
    over();
    await again;
    assert.notEqual(events, inCall);
    slots();
    events.onClosed("idle", false);
    assert.equal(view().slots, null, "a call ended by the server clears the card");
  }

  {
    const { call, pc, dc, closed, events, levels } = await newCall();
    assert.deepEqual(events, []);
    dc.emit("open");
    assert.deepEqual(events, ["ready"]);
    pc.getStats = async () => [
      { type: "media-source", kind: "audio", audioLevel: 0.13 },
      { type: "inbound-rtp", kind: "audio", audioLevel: 0.45 },
    ];
    await call.poll();
    assert.deepEqual(levels, [[0.13, 0.45]]);
    let reads = 0;
    const stats = pc.getStats;
    pc.getStats = async () => {
      reads++;
      return stats();
    };
    const pending = call.poll();
    const overlapping = call.poll();
    assert.equal(reads, 1, "slow audio stats reads never overlap");
    dc.emit("close");
    await Promise.all([pending, overlapping]);
    assert.deepEqual(closed, [{ reason: "channel_closed", resumable: true }]);
    assert.equal(levels.length, 1, "stale stats cannot drive a new call");
    dc.emit("open");
    data(dc, { type: "state", state: "speaking" });
    assert.deepEqual(events, ["ready"], "late events stay ignored");
  }

  {
    const { call, dc, events } = await newCall(true);
    assert.equal(micTrack.enabled, false);
    call.close();
    dc.emit("open");
    assert.deepEqual(events, []);
    const before = released.mic;
    const late = new LiveCall({ iceServers: [] }, { onClosed() {} });
    const getMicrophone = media.getMicrophone;
    let grant;
    const requested = new Promise((notify) => {
      media.getMicrophone = () => new Promise((resolve) => {
        grant = () => resolve(getMicrophone());
        notify();
      });
    });
    const connecting = late.connect();
    await requested;
    late.close();
    grant();
    await connecting;
    media.getMicrophone = getMicrophone;
    assert.equal(released.mic, before + 1, "late microphone is released");
  }

  console.log("Live voice tests passed: channel readiness, audio levels, cancel, mute, resume, signalling and playback.");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

(async () => {
  const ask = async (state, fail) => {
    let opened = 0;
    let stopped = 0;
    const navigator = {
      permissions: state && { query: async () => ({ state }) },
      mediaDevices: {
        getUserMedia: async () => {
          opened++;
          if (fail) throw new DOMException("no", fail);
          return { getTracks: () => [{ stop: () => stopped++ }] };
        },
      },
    };
    const { allowMicrophone } = load("src/voice-live/media.ts", {}, { navigator, DOMException });
    return [await allowMicrophone(), opened, stopped];
  };
  assert.deepEqual(await ask("granted"), [true, 0, 0], "granted skips the prompt");
  assert.deepEqual(await ask("denied"), [false, 0, 0], "blocked mic is reported without a prompt");
  assert.deepEqual(await ask("prompt"), [true, 1, 1], "a test grant releases the mic");
  assert.deepEqual(await ask(undefined, "NotAllowedError"), [false, 1, 0], "refused prompt is denied");
  assert.deepEqual(await ask(undefined, "NotFoundError"), [true, 1, 0], "other errors are left to the call");
  console.log("Microphone permission tests passed.");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
