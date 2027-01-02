/* global __dirname */
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { gzipSync } = require("node:zlib");
const ts = require("typescript");

const root = path.join(__dirname, "..");
function load(file, modules = {}) {
  const exports_ = {};
  new Function("exports", "require", ts.transpileModule(fs.readFileSync(path.join(root, "src/dictation", file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports_, (id) => modules[id]);
  return exports_;
}
const packs = load("packs.ts");
const { createDictation, DictationError, transcript } = load("dictation.ts", { "./packs": packs });
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

// A promise that never settles would otherwise end the script early with success.
process.exitCode = 1;
(async () => {
  // One pack per language, always pinned.
  const packOf = (code) => packs.languageOf(code).model.name;
  assert.equal(packs.DICTATION_LANGUAGES.length, 13);
  assert.equal(packOf("en"), "en-ru-uk.tzf");
  for (const code of ["hi", "mr", "ur"]) assert.equal(packOf(code), "hi-mr-ur.tzf");
  assert.equal(packOf("bn"), "bn.tzf");
  for (const code of ["ta", "te", "kn", "ml"]) assert.equal(packOf(code), "ta-te-kn-ml.tzf");
  for (const code of ["gu", "pa", "or", "as"]) assert.equal(packOf(code), "gu-bn-pa-si-or-as.tzf");
  for (const { model } of packs.DICTATION_LANGUAGES) {
    assert.match(model.url, /\/resolve\/[0-9a-f]{40}\/models\/.+\.gz$/);
    assert.match(model.sha256, /^[0-9a-f]{64}$/);
  }
  for (const chat of ["en-IN", "hi-IN", "te-IN", "kn-IN", "ta-IN"]) assert.ok(packs.languageOf(packs.chatDictation(chat)));
  assert.equal(sha(fs.readFileSync(path.join(root, "public/tinyasr/tinyasr.wasm"))), "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7", "the official build, unchanged");

  // Dictated words go after typed text. Words that are not final are replaced, not repeated.
  const word = (text, join) => ({ text, join });
  const hear = transcript("Hello");
  assert.equal(hear([{ type: "partial", open: [word("my")], tail: [word("hed")] }]), "Hello my hed");
  assert.equal(hear([{ type: "partial", open: [word("my")], tail: [word("head")] }]), "Hello my head");
  assert.equal(hear([{ type: "commit", words: [word("My"), word("head"), word(".", true)] }, { type: "eou" }]), "Hello My head.");
  assert.equal(hear([{ type: "partial", open: [], tail: [word("It")] }]), "Hello My head. It");
  assert.equal(transcript("Line\n")([{ type: "commit", words: [word("دوا")] }]), "Line\nدوا");
  assert.equal(transcript("Typed ")([]), "Typed ");

  // The controller, with a fake engine that records who holds the microphone.
  function setup({ installed = true, allow = async () => true } = {}) {
    const log = [];
    const e = { log, mic: false, installed, available: true, have: new Set() };
    const d = createDictation(
      {
        available: async () => e.available,
        missing: async (files) => (e.installed ? [] : files.filter((f) => !e.have.has(f.name))),
        download: (files, progress, signal) =>
          new Promise((resolve, reject) => {
            Object.assign(e, { files: files.map((f) => f.name), save: () => (files.forEach((f) => e.have.add(f.name)), resolve()), progress, signal, finish: () => ((e.installed = true), resolve()), breakOff: reject });
          }),
        async start(model, language, onEvents, onError) {
          log.push("start " + model.name + " " + language);
          Object.assign(e, { onEvents, onError });
          await e.gate;
          e.mic = true;
        },
        async stop() {
          e.mic = false;
          e.onEvents([{ type: "commit", words: [word("end")] }]);
        },
        async cancel() {
          e.mic = false;
          log.push("cancel");
        },
      },
      allow,
    );
    return { e, d };
  }
  const say = (text) => [{ type: "commit", words: [word(text)] }];
  let box = "";
  const write = (text) => (box = text);

  {
    const { e, d } = setup();
    await d.start("ur", "Typed", write);
    assert.equal(d.get().phase, "listening");
    assert.deepEqual(e.log, ["start hi-mr-ur.tzf ur"]);
    e.onEvents(say("one"));
    await d.stop();
    assert.equal(box, "Typed one end", "the last words arrive before stop is done");
    assert.equal(d.get().phase, "idle");
  }
  {
    // A voice call opens: it may use the microphone once cancel() resolves.
    const { e, d } = setup();
    await d.start("en", "", write);
    e.onEvents(say("kept"));
    assert.ok(e.mic);
    await d.cancel();
    assert.equal(e.mic, false);
    e.onEvents(say("late"));
    assert.equal(box, "kept", "late words are dropped");
  }
  {
    // The same while the microphone is still opening.
    const { e, d } = setup();
    let open;
    e.gate = new Promise((resolve) => (open = resolve));
    const starting = d.start("en", "", write);
    await settle();
    let free = false;
    const cancelled = d.cancel().then(() => (free = true));
    await settle();
    assert.equal(free, false, "the call waits for a microphone that is still opening");
    open();
    await Promise.all([starting, cancelled]);
    assert.equal(e.mic, false);
    assert.equal(d.get().phase, "idle");
  }
  {
    // Leaving the app stops listening, but the permission dialog does not count as leaving.
    let answer;
    const { e, d } = setup({ allow: () => new Promise((resolve) => (answer = resolve)) });
    const starting = d.start("en", "", write);
    await settle();
    d.setActive(false);
    answer(true);
    await settle();
    assert.equal(e.mic, false, "not before the app is back");
    d.setActive(true);
    await starting;
    assert.equal(d.get().phase, "listening");
    d.setActive(false);
    await settle();
    assert.equal(e.mic, false);
    assert.equal(d.get().phase, "idle");
  }
  {
    // The files arrive in the background. Nothing shows and the microphone stays off.
    const total = 1936861 + 31845582;
    const { e, d } = setup({ installed: false });
    void d.prepare("hi");
    await settle();
    e.progress(3);
    assert.equal(d.get().phase, "idle");
    await d.cancel();
    assert.equal(e.signal.aborted, false, "sending a message or opening a call keeps the download");

    // A tap before it is done shows the same download.
    const { signal } = e;
    void d.start("hi", "", write);
    await settle();
    assert.equal(e.signal, signal, "no second download");
    assert.deepEqual(d.get(), { phase: "downloading", done: 3, total });
    e.progress(5);
    assert.equal(d.get().done, 5);
    d.setActive(false);
    d.setActive(true);
    assert.equal(d.get().phase, "downloading", "a download survives a look at another app");
    e.breakOff(new DictationError("network"));
    await settle();
    assert.deepEqual(d.get(), { phase: "error", reason: "network" });
    void d.start("hi", "", write);
    await settle();
    e.finish();
    await settle();
    assert.equal(d.get().phase, "ready");
    assert.equal(e.mic, false, "the microphone waits for another tap");
  }
  {
    // Another language replaces a download that is not needed any more.
    const { e, d } = setup({ installed: false });
    void d.prepare("hi");
    await settle();
    const { signal, breakOff } = e;
    void d.prepare("en");
    await settle();
    assert.ok(signal.aborted);
    breakOff(new DictationError("failed"));
    await settle();
    assert.notEqual(e.signal, signal);
    assert.equal(e.signal.aborted, false);
    // Quiet when it fails: the microphone reports it on the next tap.
    e.breakOff(new DictationError("network"));
    await settle();
    assert.equal(d.get().phase, "idle");
  }
  {
    // Every language is fetched once, the one in use first, so that changing it needs no wait.
    const { e, d } = setup({ installed: false });
    void d.prepare("hi");
    await settle();
    assert.deepEqual(e.files, ["silero_vad.onnx", "hi-mr-ur.tzf"]);
    e.save();
    await settle();
    assert.deepEqual(e.files, ["en-ru-uk.tzf"]);

    // A language that has not arrived yet goes to the front, and the others follow it.
    const { signal, breakOff } = e;
    void d.start("bn", "", write);
    void d.prepare("bn");
    await settle();
    assert.ok(signal.aborted);
    breakOff(new DictationError("network"));
    await settle();
    assert.deepEqual(e.files, ["bn.tzf"]);
    assert.equal(d.get().phase, "downloading");
    e.save();
    await settle();
    assert.equal(d.get().phase, "ready");
    for (const next of ["en-ru-uk.tzf", "ta-te-kn-ml.tzf", "gu-bn-pa-si-or-as.tzf"]) {
      assert.deepEqual(e.files, [next]);
      e.save();
      await settle();
    }
    for (const { code } of packs.DICTATION_LANGUAGES) {
      await d.start(code, "", write);
      assert.equal(d.get().phase, "listening", code + " starts at once");
      await d.cancel();
    }
  }
  {
    const blocked = setup({ allow: async () => false });
    await blocked.d.start("en", "", write);
    assert.equal(blocked.d.get().reason, "mic");
    const old = setup();
    old.e.available = false;
    await old.d.start("en", "", write);
    assert.equal(old.d.get().reason, "device");
    const pulled = setup();
    await pulled.d.start("en", "", write);
    pulled.e.onError("mic");
    await settle();
    assert.equal(pulled.d.get().reason, "mic");
    assert.equal(pulled.e.mic, false);
  }

  // The web worker's downloads, with files in memory and a fake server.
  const disk = new Map();
  const handle = (name) => ({
    getFile: async () => ({ size: disk.get(name).length, arrayBuffer: async () => Uint8Array.from(disk.get(name)).buffer }),
    createSyncAccessHandle: async () => ({
      getSize: () => disk.get(name).length,
      truncate: (n) => disk.set(name, disk.get(name).subarray(0, n)),
      write: (bytes, { at }) => disk.set(name, Buffer.concat([disk.get(name).subarray(0, at), bytes])),
      read: (into, { at }) => into.set(disk.get(name).subarray(at, at + into.length)),
      flush() {},
      close() {},
    }),
    move: async (to) => {
      disk.set(to, disk.get(name));
      disk.delete(name);
    },
  });
  const dir = {
    async getFileHandle(name, { create } = {}) {
      if (!disk.has(name)) {
        if (!create) throw new Error("NotFoundError");
        disk.set(name, Buffer.alloc(0));
      }
      return handle(name);
    },
    removeEntry: async (name) => void disk.delete(name),
  };
  const content = gzipSync(Buffer.from("model ".repeat(500)));
  const file = { name: "m.tzf", url: "https://models/m.gz", bytes: content.length, sha256: sha(content) };
  const server = { ranges: [], serve: content, cut: Infinity };
  const posted = [];
  const worker = vm.createContext({
    navigator: { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => dir }) } },
    AbortController,
    fetch: async (url, { headers, signal }) => {
      server.signal = signal;
      if (server.hang) return new Response(new ReadableStream({ start(c) { c.enqueue(content.subarray(0, 10)); signal.addEventListener("abort", () => c.error(signal.reason)); } }));
      server.ranges.push(headers.Range);
      if (server.offline) throw new TypeError("offline");
      const from = headers.Range ? Number(headers.Range.match(/\d+/)[0]) : 0;
      return new Response(server.serve.subarray(from, server.cut), { status: from ? 206 : 200 });
    },
    postMessage: (m) => posted.push(m),
    crypto: globalThis.crypto, Uint8Array, Array, Object, Error, Map, TextDecoder, TextEncoder, Response, Blob, DecompressionStream,
  });
  vm.runInContext(fs.readFileSync(path.join(root, "public/tinyasr/worker.js"), "utf8"), worker);
  const ask = async (type, payload) => {
    posted.length = 0;
    await worker.onmessage({ data: { id: 1, type, ...payload } });
    return posted.at(-1);
  };
  const files = [file];

  assert.equal((await ask("missing", { files })).value.length, 1);
  server.cut = 20;
  assert.equal((await ask("download", { files })).reason, "network");
  assert.equal(disk.get("m.tzf.part").length, 20, "what arrived is kept");
  server.offline = true;
  assert.equal((await ask("download", { files })).reason, "network");
  Object.assign(server, { offline: false, cut: Infinity, ranges: [] });
  assert.equal((await ask("download", { files })).reason, undefined);
  assert.deepEqual(server.ranges, ["bytes=20-"], "the download resumes");
  assert.equal(posted[0].progress, content.length);
  assert.deepEqual([...disk.keys()], ["m.tzf"]);
  assert.equal((await ask("missing", { files })).value.length, 0);

  // Another language is wanted: the download stops, and keeps what it has.
  disk.clear();
  server.hang = true;
  const stopped = worker.onmessage({ data: { id: 7, type: "download", files } });
  await settle();
  await worker.onmessage({ data: { id: 8, type: "cancelDownload" } });
  await stopped;
  assert.equal(posted.find((m) => m.id === 7).reason, "network");
  assert.equal(disk.get("m.tzf.part").length, 10);
  server.hang = false;

  // A changed file is never used or kept: neither a new download nor a saved one.
  const altered = Buffer.from(content);
  altered[30] ^= 1;
  disk.clear();
  server.serve = altered;
  assert.equal((await ask("download", { files })).reason, "failed");
  assert.equal(disk.size, 0);
  disk.set("m.tzf", altered);
  assert.equal((await ask("start", { model: file, vad: file, language: "en" })).reason, "failed");
  assert.equal(disk.size, 0);

  process.exitCode = 0;
  console.log("dictation tests passed");
})();
