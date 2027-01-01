const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, imports = {}, globals = {}) {
  const exports = {};
  const src = fs.readFileSync(require.resolve("../" + file), "utf8");
  vm.runInNewContext(
    ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, require: (n) => imports[n] ?? {}, Promise, Error, JSON, Number, String, Map, Set, Math, Object, Array, ...globals },
  );
  return exports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));

let clock = 1_800_000_000_000;
const time = {
  Date: { now: () => clock },
  setTimeout: (fn, ms) => (ms >= 15_000 ? null : setImmediate(fn)),
  clearTimeout: (id) => id && clearImmediate(id),
};
const MIN = 60_000;
const settle = async (until) => {
  for (let i = 0; i < 400; i++) {
    if (until?.()) return;
    await new Promise(setImmediate);
  }
  if (until) assert.fail("timed out waiting for: " + until);
};

let server;
const api = load(
  "src/chat/api.ts",
  { "expo/fetch": { fetch: (url, init) => server(url, init) }, "../cloud-config": { apiUrl: "https://api.test" } },
  { TextDecoder, AbortController, encodeURIComponent, ...time },
);
const { createSseParser, createChatApi, ChatError } = api;
const { createChat, shouldContinue } = load(
  "src/chat/session.ts",
  {
    "./api": api,
    "../voice-context-engine": {
      evaluatePatientKnowledge: (text) =>
        text.includes("chest pain")
          ? { isEmergencyAlert: true, spokenResponse: "emergency" }
          : { spokenResponse: "device: " + text, followUps: ["More"] },
    },
  },
  { AbortController, ...time },
);

const encoder = new TextEncoder();
const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const stream = (...chunks) => ({
  ok: true,
  status: 200,
  body: {
    getReader: () => ({
      read: async () => {
        const next = chunks.shift();
        if (next === undefined) return { done: true };
        if (next === "hang") return new Promise(() => {});
        if (next === "drop") throw new Error("socket closed");
        return { done: false, value: typeof next === "string" ? encoder.encode(next) : next };
      },
    }),
  },
});
const ok = (text, seq = 2, replay = false) => stream(frame("text", { text }), frame("done", { seq, replay }));

function backend(options = {}) {
  const b = {
    sent: [],
    calls: [],
    replies: [],
    conversations: [],
    messages: {},
    config: { available: true, consentVersion: "chat-v1", languages: ["en-IN", "ta-IN"], providers: ["Sarvam"], retentionDays: 30 },
    ...options,
  };
  let made = 0;
  b.fetch = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    const call = init.method + " " + pathname.replace("/v1/chat", "");
    b.calls.push(call);
    b.auth = init.headers.Authorization;
    if (b.down) throw new Error("no network");
    if (call === "GET /config") return json(200, b.config);
    assert.equal(searchParams.get("space"), "cs_1", "every call names the care space");
    if (call === "GET /conversations") return json(200, { conversations: b.conversations, serverNow: b.serverNow ?? clock });
    if (call === "POST /conversations") return json(201, { conversation: { id: "cc_new" + ++made } });
    if (init.method === "DELETE") return json(200, { deleted: 1 });
    if (call.endsWith("/confirm")) return b.confirm();
    if (init.method === "GET") {
      const id = pathname.split("/")[4];
      const before = Number(searchParams.get("before") ?? Infinity);
      return b.history ? b.history(id, before) : json(200, { conversation: { id }, messages: (b.messages[id] ?? []).filter((m) => m.seq < before), hasMore: false });
    }
    b.sent.push({ path: pathname, ...JSON.parse(init.body) });
    const next = b.replies.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return b;
}
const context = { language: "en-IN", clinic: {} };
let ids = 0;
function open(b, { consent = true, remote = true } = {}) {
  server = b.fetch;
  const saved = [];
  const chat = createChat({
    api: remote ? createChatApi(async () => "jwt", "cs_1") : null,
    readConsent: async () => consent,
    saveConsent: async (version) => void saved.push(version),
    newId: () => "id-" + ++ids + "-padding",
  });
  chat.start();
  return { chat, saved, idle: () => settle(() => chat.get().phase === "idle" && !chat.get().busy) };
}
const say = (chat, text) => chat.send(text, context, "Call 112");
const thread = (chat) => plain(chat.get().items).map((i) => (i.mine ? "me: " : "bloom: ") + i.text);
const message = (seq, role, text, extra = {}) => ({ seq, requestId: "req-" + Math.ceil(seq / 2), role, channel: "chat", text, interrupted: false, actions: [], createdAt: clock, ...extra });

(async () => {
  {
    let made = 0;
    const replies = [200, 200, 200, 401, 200, 200];
    server = async (_, init) => ({ ...json(replies.shift(), {}), used: used.push(init.headers.Authorization) });
    const used = [];
    const client = createChatApi(async () => {
      if (made++ === 0) throw new Error("offline");
      return "t" + made;
    }, "cs_1");
    await assert.rejects(client.config());
    client.prepare();
    await client.config();
    await client.config();
    clock += 31_000;
    await client.config();
    await assert.rejects(client.config());
    await client.config();
    assert.deepEqual(used, ["Bearer t2", "Bearer t2", "Bearer t3", "Bearer t3", "Bearer t4"], "a token is reused briefly, renewed when old, and dropped when refused");
  }
  {
    const text = "अगली मुलाकात కొత్త సమయం ನಾಳೆ நாளை 🩺";
    const wire = encoder.encode(": keep-alive\n\n" + frame("text", { text }) + frame("action", { type: "sos" }).replace(/\n/g, "\r\n") + frame("done", { seq: 4, replay: false }));
    const expected = [["text", { text }], ["action", { type: "sos" }], ["done", { seq: 4, replay: false }]];
    for (let size = 1; size <= wire.length; size++) {
      const seen = [];
      const parse = createSseParser((event, data) => seen.push([event, JSON.parse(data)]));
      for (let at = 0; at < wire.length; at += size) parse(wire.slice(at, at + size));
      assert.deepEqual(seen, expected, "split every " + size + " bytes");
    }
    const partial = [];
    createSseParser((event) => partial.push(event))(encoder.encode('event: done\ndata: {"seq":1}\n'));
    assert.deepEqual(partial, [], "an unfinished event is never delivered");
  }

  {
    const client = createChatApi(async () => "jwt", "cs_1");
    const send = (response) => {
      server = async () => response;
      return client.send("cc_1", { requestId: "r" }, { signal: new AbortController().signal, accepted() {}, text() {}, action() {} });
    };
    const fails = (response, status, reason) =>
      assert.rejects(send(response), (e) => e instanceof ChatError && e.status === status && e.reason === reason);
    await fails(json(412, { reason: "consent" }), 412, "consent");
    await fails(json(409, { reason: "call_active" }), 409, "call_active");
    await fails(json(503, { reason: "busy", fallback: "device" }), 503, "busy");
    await fails({ ok: false, status: 500, json: async () => { throw new Error("html"); } }, 500, "failed");
    await fails(stream(frame("text", { text: "a" })), 0, "dropped");
    await fails(stream(frame("text", { text: "a" }), "drop"), 0, "dropped");
    await fails(stream(frame("error", { code: "stopped", retryable: false })), 200, "stopped");
    server = async () => { throw new Error("offline"); };
    await assert.rejects(client.config(), (e) => e.status === 0 && e.reason === "network");
    const stopped = new AbortController();
    server = async () => stream("hang");
    const pending = client.send("cc_1", {}, { signal: stopped.signal, accepted: () => stopped.abort(), text() {}, action() {} });
    await assert.rejects(pending, ChatError, "abort ends a hanging read");
  }

  {
    const latest = { id: "cc_1", lastActiveAt: 0, expiresAt: 90 * MIN };
    assert.equal(shouldContinue(latest, 30 * MIN), true);
    assert.equal(shouldContinue(latest, 30 * MIN + 1), false);
    assert.equal(shouldContinue({ ...latest, expiresAt: MIN }, 2 * MIN), false);
    assert.equal(shouldContinue(undefined, 0), false);

    const serverNow = clock + 500 * MIN;
    const recent = { id: "cc_1", lastActiveAt: serverNow - 5 * MIN, expiresAt: serverNow + 1e9 };
    const b = backend({ serverNow, conversations: [recent], messages: { cc_1: [message(1, "user", "hi"), message(2, "assistant", "hello")] }, replies: [ok("again", 4)] });
    const { chat, idle } = open(b);
    await settle(() => chat.get().items.length === 2);
    assert.equal(chat.now(), serverNow, "the server clock decides, not the phone clock");
    say(chat, "next");
    await idle();
    assert.deepEqual(thread(chat), ["me: hi", "bloom: hello", "me: next", "bloom: again"]);
    assert.ok(b.sent[0].path.includes("cc_1"));
    assert.ok(!b.calls.includes("POST /conversations"));
    clock += 31 * MIN;
    b.serverNow = clock + 500 * MIN;
    chat.refresh();
    await settle();
    assert.deepEqual(thread(chat), [], "a stale thread is closed on return");
  }

  {
    const b = backend({ conversations: [{ id: "cc_old", lastActiveAt: clock - 31 * MIN, expiresAt: clock + 1e9 }], replies: [ok("Hello"), ok("Again", 4)] });
    const { chat, idle } = open(b);
    await settle();
    assert.ok(!b.calls.includes("POST /conversations"), "a conversation starts only when needed");
    assert.equal(say(chat, " hi "), true);
    assert.equal(say(chat, "two at once"), false);
    await idle();
    say(chat, "more");
    await idle();
    assert.equal(b.calls.filter((c) => c === "POST /conversations").length, 1);
    assert.deepEqual(b.sent.map((s) => s.text), ["hi", "more"]);
    assert.equal(b.auth, "Bearer jwt");
    assert.equal(chat.send("x".repeat(1001), context, ""), false);
  }

  {
    const b = backend({ replies: [stream(frame("text", { text: "Your next" }), "drop"), json(409, { reason: "busy", retryAfterMs: 900 }), ok("Your next visit is Monday.", 2, true)] });
    const { chat, idle } = open(b);
    say(chat, "visit?");
    await idle();
    assert.deepEqual(thread(chat), ["me: visit?", "bloom: Your next visit is Monday."], "a replay replaces the partial text");
    assert.equal(b.sent.length, 3);
    assert.equal(new Set(b.sent.map((s) => s.requestId)).size, 1, "recovery reuses the request");
  }

  {
    const cut = () => stream(frame("text", { text: "Half" }), frame("error", { code: "interrupted", retryable: true }));
    const b = backend({ replies: [cut(), ok("Whole")] });
    const { chat, idle } = open(b);
    say(chat, "q");
    await idle();
    assert.equal(chat.get().items[1].state, "failed");
    assert.equal(b.sent.length, 1, "a failed model reply waits for Retry");
    chat.retry(context);
    await idle();
    assert.deepEqual(thread(chat), ["me: q", "bloom: Whole"]);
    assert.equal(chat.get().items[1].state, undefined);
    assert.equal(b.sent[0].requestId, b.sent[1].requestId);
  }

  {
    const b = backend({ replies: [json(429, { reason: "busy", retryAfterMs: 30_000 }), ok("Here")] });
    const { chat, idle } = open(b);
    say(chat, "one too many");
    await idle();
    assert.equal(b.sent.length, 1, "the limit is never retried by itself");
    assert.deepEqual(plain(chat.get().items.map((i) => [i.text, i.state, i.problem])), [["one too many", null, null], ["", "failed", "busy"]].map((r) => r.map((v) => v ?? null)));
    chat.retry(context);
    await idle();
    assert.deepEqual(thread(chat), ["me: one too many", "bloom: Here"]);
    assert.equal(b.sent[0].requestId, b.sent[1].requestId);
  }

  {
    const b = backend({ replies: [stream(frame("text", { text: "Long" }), "hang"), ok("Done")] });
    const { chat, idle } = open(b);
    say(chat, "q");
    await settle(() => chat.get().phase === "replying");
    chat.stop();
    assert.equal(chat.get().busy, false);
    assert.equal(chat.get().items[1].state, "stopped");
    chat.retry(context);
    await idle();
    assert.deepEqual(thread(chat), ["me: q", "bloom: Done"]);
  }

  for (const failure of [json(503, { reason: "unavailable", fallback: "device" }), stream(frame("error", { code: "unavailable", retryable: true })), new Error("no network")]) {
    const b = backend({ replies: [failure, ok("Online")] });
    const { chat, idle } = open(b);
    say(chat, "plan");
    await idle();
    assert.deepEqual(thread(chat), ["me: plan", "bloom: device: plan"], "exactly one answer is shown");
    assert.equal(chat.get().items[1].offline, true);
    say(chat, "again");
    await idle();
    assert.equal(b.sent.length, 1, "no hammering while offline");
    clock += MIN;
    say(chat, "back");
    await idle();
    assert.equal(thread(chat).at(-1), "bloom: Online");
  }

  {
    const b = backend({ replies: [stream(frame("error", { code: "stopped", retryable: false }))] });
    const { chat, idle } = open(b);
    say(chat, "q");
    await idle();
    assert.equal(chat.get().items[1].problem, "stopped");
  }

  {
    const b = backend({ replies: [json(404, {}), ok("Fresh")] });
    b.conversations = [{ id: "cc_gone", lastActiveAt: clock, expiresAt: clock + 1e9 }];
    b.messages.cc_gone = [message(1, "user", "old"), message(2, "assistant", "old answer")];
    const { chat, idle } = open(b);
    await settle(() => chat.get().items.length === 2);
    say(chat, "q");
    await idle();
    assert.deepEqual(thread(chat), ["me: q", "bloom: Fresh"], "a deleted conversation is replaced once");
    assert.notEqual(b.sent[0].requestId, b.sent[1].requestId);
  }

  {
    const b = backend({ replies: [ok("Hi")] });
    b.down = true;
    const { chat } = open(b, { consent: false });
    say(chat, "I have chest pain");
    assert.deepEqual(thread(chat), ["me: I have chest pain", "bloom: Call 112"], "emergencies answer in the same tick");
    await settle();
    assert.equal(b.sent.length, 0);
    assert.equal(chat.get().asking, false);
  }

  {
    const b = backend({ replies: [ok("Hi"), json(412, { reason: "consent" }), ok("New terms")] });
    const { chat, saved, idle } = open(b, { consent: false });
    say(chat, "hello");
    await settle(() => chat.get().asking);
    assert.equal(b.sent.length, 0, "nothing is sent before consent");
    await chat.accept();
    await idle();
    assert.deepEqual(saved, ["chat-v1"]);
    assert.equal(b.sent[0].consentVersion, "chat-v1");
    b.config = { ...b.config, consentVersion: "chat-v2" };
    say(chat, "more");
    await settle(() => chat.get().asking);
    await chat.accept();
    await idle();
    assert.deepEqual(saved, ["chat-v1", "chat-v2"]);
    assert.equal(b.sent[2].consentVersion, "chat-v2");
    assert.equal(b.sent[1].requestId, b.sent[2].requestId);
  }

  {
    const b = backend();
    const { chat, saved, idle } = open(b, { consent: false });
    say(chat, "hello");
    await settle(() => chat.get().asking);
    chat.decline();
    await idle();
    say(chat, "more");
    await idle();
    assert.equal(b.sent.length, 0);
    assert.deepEqual(saved, []);
    assert.deepEqual(thread(chat), ["me: hello", "bloom: device: hello", "me: more", "bloom: device: more"]);
    assert.ok(!chat.get().items[1].offline, "declining is not reported as offline");
  }

  {
    const store = new Map();
    const storage = { getItem: async (k) => store.get(k) ?? null, setItem: async (k, v) => void store.set(k, v) };
    const fresh = () => load("src/chat/consent.ts", { "@react-native-async-storage/async-storage": { default: storage, __esModule: true } });
    const first = fresh();
    assert.equal(await first.readChoice("chat", "user_a", "v1"), null);
    await first.saveChoice("chat", "user_a", "v1", "yes");
    await first.saveChoice("voice-text", "user_a", "v1", "no");
    const later = fresh();
    assert.equal(await later.readChoice("chat", "user_a", "v1"), "yes");
    assert.equal(await later.readChoice("voice-text", "user_a", "v1"), "no");
    assert.equal(await later.readChoice("chat", "user_b", "v1"), null, "another account is asked again");
    assert.equal(await later.readChoice("chat", "user_a", "v2"), null, "a new version is asked again");
    storage.setItem = async () => { throw new Error("full"); };
    await later.saveChoice("voice-text", "user_b", "v1", "no");
    assert.equal(await later.readChoice("voice-text", "user_b", "v1"), "no", "a storage failure cannot block a call");
  }

  {
    let release;
    const b = backend({ conversations: [{ id: "cc_1", lastActiveAt: clock, expiresAt: clock + 1e9 }] });
    b.history = () => new Promise((resolve) => (release = () => resolve(json(200, { conversation: { id: "cc_1" }, messages: [message(1, "user", "private")], hasMore: false }))));
    const { chat } = open(b);
    await settle(() => release);
    chat.dispose();
    release();
    await settle();
    assert.deepEqual(plain(chat.get().items), [], "a closed account never receives late history");

    release = undefined;
    const again = open(b).chat;
    await settle(() => release);
    again.newChat();
    release();
    await settle();
    assert.deepEqual(plain(again.get().items), [], "New chat wins over a late load");
  }

  {
    const b = backend({ replies: [stream(frame("text", { text: "secret" }), "hang")] });
    const { chat } = open(b);
    say(chat, "q");
    await settle(() => chat.get().phase === "replying");
    const { items, conversationId } = chat.get();
    const calls = b.calls.length;
    chat.start();
    assert.equal(await chat.openConversation(conversationId), true);
    assert.equal(chat.get().items, items, "a second screen, or reopening the open chat, keeps the streaming reply");
    assert.equal(b.calls.length, calls, "and asks the server nothing");
    chat.newChat();
    await settle();
    assert.deepEqual(plain(chat.get().items), []);
    assert.equal(chat.get().busy, false);
  }

  {
    const b = backend({ replies: [stream(frame("text", { text: "Call 112." }) + frame("action", { type: "sos" }), "hang")] });
    const { chat } = open(b);
    say(chat, "unwell");
    await settle(() => chat.get().items[1]?.actions?.length);
    assert.equal(chat.get().items[1].actions[0].type, "sos", "SOS shows before the reply is finished");
    chat.newChat();
  }

  {
    const b = backend({ replies: [stream(frame("action", { type: "offer", offer: { id: "co_1" } }), frame("done", { seq: 2, replay: false }))] });
    const { chat, idle } = open(b);
    say(chat, "book");
    await idle();
    assert.equal(chat.get().items[1].actions[0].offer.id, "co_1");
    let finish;
    b.confirm = () => new Promise((resolve) => (finish = resolve));
    const first = chat.confirm("co_1");
    assert.equal(await chat.confirm("co_1"), false, "a second tap does nothing");
    await settle(() => finish);
    finish(json(409, { reason: "expired" }));
    assert.equal(await first, false);
    assert.deepEqual(plain(chat.get().offers.co_1), { state: "failed", detail: "expired" });
    b.confirm = async () => json(200, { status: "Requested", visitId: "v", replay: false });
    assert.equal(await chat.confirm("co_1"), true);
    assert.deepEqual(plain(chat.get().offers.co_1), { state: "done", detail: "Requested" });
  }

  {
    const b = backend({ replies: [ok("Typed answer", 2)] });
    const { chat, idle } = open(b);
    say(chat, "typed");
    await idle();
    const id = chat.get().conversationId;
    const typed = { requestId: b.sent[0].requestId };
    b.messages[id] = [
      message(1, "user", "typed", typed),
      message(2, "assistant", "Typed answer", typed),
      message(3, "user", "spoken", { channel: "voice", requestId: "call-1" }),
      message(4, "assistant", "Heard you", { channel: "voice", requestId: "call-2", interrupted: true }),
    ];
    chat.linkCall(id);
    await chat.syncCall(id);
    assert.deepEqual(thread(chat), ["me: typed", "bloom: Typed answer", "me: spoken", "bloom: Heard you"], "voice turns join once, in order");
    assert.equal(chat.get().items[2].voice, true);
  }

  {
    const say = (chat, text, language) => chat.send(text, { ...context, language }, "Call 112");
    const switches = (chat) => plain(chat.get().items).map((i) => (i.event ? i.event.from + ">" + i.event.to : ""));
    const half = stream(frame("text", { text: "Half" }), frame("error", { code: "interrupted", retryable: true }));
    const b = backend({ replies: [ok("1"), ok("2", 4), ok("3", 6), half, ok("4", 8)] });
    const { chat, idle } = open(b);
    for (const [text, language] of [["a", "en-IN"], ["b", "en-IN"], ["c", "ta-IN"], ["d", "en-IN"]]) {
      say(chat, text, language);
      await idle();
    }
    assert.deepEqual(switches(chat), ["", "", "", "", "en-IN>ta-IN", "", "ta-IN>en-IN", ""]);
    chat.retry({ ...context, language: "ta-IN" });
    await idle();
    assert.deepEqual(switches(chat).slice(-2), ["", ""], "a retry in the old language is no switch");
    chat.newChat();
    assert.equal(chat.get().language, null);

    const event = { type: "language", from: "en-IN", to: "ta-IN" };
    const page = { conversation: { id: "cc_1", language: "ta-IN" }, messages: [message(1, "user", "x"), message(2, "assistant", "y"), message(3, "user", "z", { event }), message(4, "assistant", "w")], hasMore: false };
    const saved = backend({ conversations: [{ id: "cc_1", lastActiveAt: clock, expiresAt: clock + 1e9 }], replies: [ok("5", 6)] });
    saved.history = async () => json(200, page);
    const early = open(saved);
    say(early.chat, "typed while loading", "en-IN");
    await early.idle();
    assert.deepEqual(switches(early.chat), ["", "", "en-IN>ta-IN", "", "ta-IN>en-IN", ""], "history and a message sent while it loads both show their switch");

    const device = open(backend(), { remote: false });
    say(device.chat, "a", "en-IN");
    await device.idle();
    say(device.chat, "b", "ta-IN");
    await device.idle();
    assert.deepEqual(switches(device.chat), ["", "", "en-IN>ta-IN", ""], "it works without a backend");
  }

  {
    const all = Array.from({ length: 6 }, (_, i) => message(i + 1, i % 2 ? "assistant" : "user", "m" + (i + 1)));
    const b = backend({ conversations: [{ id: "cc_1", lastActiveAt: clock, expiresAt: clock + 1e9 }] });
    b.history = async (id, before) => {
      const page = all.filter((m) => m.seq < before).slice(-2);
      return json(200, { conversation: { id }, messages: page, hasMore: page[0].seq > 1 });
    };
    const { chat } = open(b);
    await settle(() => chat.get().hasMore);
    await chat.loadOlder();
    await chat.loadOlder();
    assert.deepEqual(thread(chat).map((t) => t.split(": ")[1]), ["m1", "m2", "m3", "m4", "m5", "m6"]);
    assert.equal(chat.get().hasMore, false);
    await chat.remove("cc_1");
    assert.deepEqual(plain(chat.get().items), []);
    assert.ok(b.calls.includes("DELETE /conversations/cc_1"));
  }

  {
    const { chat, idle } = open(backend(), { remote: false });
    say(chat, "I have chest pain");
    await idle();
    assert.deepEqual(thread(chat), ["me: I have chest pain", "bloom: emergency"], "demo mode is unchanged");
    assert.ok(!chat.get().items[1].offline);
  }

  {
    const requests = [];
    const responses = [];
    const linked = [];
    const voiceApi = {
      LiveError: class extends Error {
        constructor(message, status, body = {}) {
          super(message);
          Object.assign(this, { status, body });
        }
      },
      requestLiveSession: async (_, input) => {
        requests.push(plain(input));
        const next = responses.shift();
        if (next instanceof Error) throw next;
        return { sessionId: "vs_1", ...next };
      },
    };
    const { useLiveVoice: createVoice } = load("src/voice-live/use-live-voice.ts", {
      react: { useState: (v) => [v, () => {}], useRef: (current) => ({ current }), useEffect: (fn) => fn(), useCallback: (fn) => fn },
      "react-native": { AppState: { addEventListener() {} } },
      "./api": voiceApi,
      "./live-call": { LiveCall: class { async connect() {} } },
    });
    const start = async (textConsent, ...answers) => {
      requests.length = 0;
      responses.push(...answers);
      const voice = createVoice({ space: "cs_1", language: "en-IN", conversationId: "cc_1", getToken: async () => "jwt", onLevel() {}, onFallback() {}, onConversation: (id) => linked.push(id) });
      assert.equal(await voice.start("voice-v1", "en-IN", textConsent), true);
    };
    await start(undefined, { conversationId: null });
    assert.equal(requests[0].saveText, undefined, "refusing still starts the call and sends no choice");
    assert.deepEqual(linked, []);
    await start("text-v1", { conversationId: "cc_1" });
    assert.deepEqual(requests[0].saveText, { consentVersion: "text-v1", conversationId: "cc_1" });
    assert.deepEqual(linked, ["cc_1"]);
    await start("text-v1", new voiceApi.LiveError("old", 412, { reason: "text_consent" }), {});
    assert.equal(requests[1].saveText, undefined, "an outdated text choice never blocks a call");
    await start("text-v1", new voiceApi.LiveError("gone", 404), { conversationId: "cc_2" });
    assert.deepEqual(requests[1].saveText, { consentVersion: "text-v1" });

    requests.length = 0;
    responses.push(new voiceApi.LiveError("open", 409, { reason: "other_call", fallback: "text" }));
    const reasons = [];
    const second = createVoice({ space: "cs_1", language: "en-IN", conversationId: "cc_1", getToken: async () => "jwt", onLevel() {}, onFallback: (reason) => reasons.push(reason) });
    assert.equal(await second.start("voice-v1", "en-IN", "text-v1"), false);
    assert.deepEqual([requests.length, reasons], [1, ["other_call"]], "a second call is refused once, with its reason, and never retried");
  }

  console.log("Chat client tests passed: stream parsing, recovery, errors, open rules, consent, stale results, offers and voice sharing.");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
