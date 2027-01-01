const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { Response } = require("miniflare");
const { CHAT_SECRET, jwt, makeMf, parseEvents, setup } = require("./chat-api-test.cjs");

const people = Number(process.argv[2] || 40);
const space = "personal_pat_1";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
const forward = async (request) => {
  const headers = Object.fromEntries([...request.headers].filter(([name]) => name === "content-type" || name.startsWith("x-chat-")));
  const res = await fetch(request.url, { method: request.method, headers, body: await request.text() });
  return new Response(res.body, { status: res.status, headers: { "Content-Type": res.headers.get("Content-Type") } });
};
const percentile = (values, p) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))];

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bloom-chat-"));
  const binary = path.join(dir, process.platform === "win32" ? "worker.exe" : "worker");
  execFileSync("go", ["build", "-o", binary, "./cmd/worker"], { cwd: path.join(__dirname, "../chat/worker"), stdio: "inherit" });
  const port = await freePort();
  const workerUrl = `http://127.0.0.1:${port}`;
  const mf = makeMf({ CHAT_WORKER_URL: workerUrl, CHAT_WORKER_SECRETS: CHAT_SECRET }, forward);
  let worker;
  let logs = "";
  try {
    const control = (await mf.ready).origin;
    const db = await setup(mf);
    // The load is many people, but the test signs in as one, so the limit per person is off here.
    await db.prepare("CREATE TRIGGER no_limit AFTER INSERT ON voice_rate_limits BEGIN DELETE FROM voice_rate_limits; END").run();
    worker = spawn(binary, [], {
      env: {
        ...process.env,
        CHAT_LISTEN_ADDR: `127.0.0.1:${port}`,
        CHAT_CONTROL_URL: control,
        CHAT_WORKER_SECRETS: CHAT_SECRET,
        CHAT_ALLOW_MOCK: "true",
        CHAT_MODELS: "mock:mock",
        CHAT_MAX_REPLIES: String(people),
      },
    });
    worker.stdout.on("data", (d) => (logs += d));
    worker.stderr.on("data", (d) => (logs += d));
    for (let i = 0; !(await fetch(workerUrl + "/readyz").then((r) => r.ok, () => false)); i++) {
      assert.ok(i < 100, "the chat worker did not start: " + logs);
      await wait(100);
    }

    const call = (p, method = "GET", body, signal) =>
      fetch(`${control}${p}?space=${space}`, {
        method,
        signal,
        headers: { Authorization: `Bearer ${jwt("pat_1")}`, "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
      });
    const open = async (key) => {
      const res = await call("/v1/chat/conversations", "POST", { requestId: `open-${key}-0000`, language: "en-IN" });
      assert.equal(res.status, 201);
      return (await res.json()).conversation.id;
    };
    const send = (id, requestId, text, signal) =>
      call(`/v1/chat/conversations/${id}/messages`, "POST", { requestId, text, language: "en-IN", consentVersion: "chat-v1" }, signal);
    const chat = async (id, requestId, text) => {
      const started = Date.now();
      const res = await send(id, requestId, text);
      if (res.status !== 200) return { status: res.status, data: await res.json() };
      let raw = "";
      let first = 0;
      const decoder = new TextDecoder();
      for await (const chunk of res.body) {
        raw += decoder.decode(chunk, { stream: true });
        if (!first && raw.includes("event: text")) first = Date.now() - started;
      }
      const events = parseEvents(raw.replace(/^:.*\n\n/gm, ""));
      return { status: 200, events, first, total: Date.now() - started, text: events.filter((e) => e.event === "text").map((e) => e.data.text).join("") };
    };
    const history = async (id) => (await (await call(`/v1/chat/conversations/${id}/messages`)).json()).messages;

    const id = await open("main");
    const hello = await chat(id, "hello-0001", "Hello SYNTHETICMARKER");
    assert.equal(hello.events?.at(-1).event, "done", JSON.stringify(hello) + logs);
    assert.ok(hello.first < hello.total - 100, "text arrives before the reply is complete");
    assert.equal((await history(id))[1].text, hello.text, "the saved reply is what was streamed");

    const again = await chat(id, "hello-0001", "Hello SYNTHETICMARKER");
    assert.deepEqual([again.text, again.events.at(-1).data.replay], [hello.text, true]);

    assert.match((await chat(id, "meds-00001", "Which medicine is due?")).text, /checked the app/);

    const visit = await chat(id, "visit-0001", "Find me a visit");
    const offer = visit.events.find((e) => e.event === "action")?.data.offer;
    assert.equal(offer?.providerName, "Dr. Synthetic", JSON.stringify(visit) + logs);
    const confirm = () => call(`/v1/chat/conversations/${id}/offers/${offer.id}/confirm`, "POST", {});
    const booked = await confirm();
    const first = await booked.json();
    assert.equal(booked.status, 200, JSON.stringify(first));
    const repeat = await (await confirm()).json();
    assert.deepEqual([repeat.visitId, repeat.replay], [first.visitId, true]);

    const urgent = await chat(id, "urgent-001", "I have chest pain");
    assert.ok(urgent.events.some((e) => e.event === "action" && e.data.type === "sos"));
    assert.ok(urgent.first < 1000, "emergency help does not wait for a model");

    const dropped = await open("dropped");
    const controller = new AbortController();
    const partial = await send(dropped, "dropped-001", "Hello", controller.signal);
    await partial.body.getReader().read();
    controller.abort();
    for (let i = 0; (await history(dropped)).length < 2; i++) {
      assert.ok(i < 50, "a reply is saved after the app disconnects");
      await wait(100);
    }
    assert.equal((await chat(dropped, "dropped-001", "Hello")).events.at(-1).data.replay, true);

    const ids = await Promise.all(Array.from({ length: people }, (_, i) => open("load" + i)));
    const started = Date.now();
    const results = (
      await Promise.all(
        ids.map(async (cid, i) => {
          const out = [];
          for (let round = 0; round < 3; round++) out.push(await chat(cid, `load-${i}-${round}-000`, round === 1 ? "Which medicine is due?" : "Hello"));
          return out;
        }),
      )
    ).flat();
    const good = results.filter((r) => r.status === 200 && r.events.at(-1)?.event === "done");
    const stats = (key) => `${percentile(good.map((r) => r[key]), 0.5)} / ${percentile(good.map((r) => r[key]), 0.95)} ms`;
    console.log(`${people} people, ${results.length} messages in ${Date.now() - started} ms: ${good.length} answered. First text p50/p95 ${stats("first")}. Total p50/p95 ${stats("total")}.`);
    assert.equal(good.length, results.length, JSON.stringify(results.filter((r) => !good.includes(r)).slice(0, 3)) + logs.slice(-2000));
    for (const cid of ids) {
      const messages = await history(cid);
      assert.deepEqual(messages.map((m) => [m.seq, m.role]), [1, 2, 3, 4, 5, 6].map((seq) => [seq, seq % 2 ? "user" : "assistant"]));
    }
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM conversations WHERE reply_expires_ms>0").first()).n, 0, "no reply lock is left behind");
    assert.ok(!logs.includes("SYNTHETICMARKER") && !logs.includes("Synthetic Tablet"), "worker logs hold no conversation text");
    console.log("Chat end-to-end tests passed.");
  } finally {
    if (worker) {
      worker.kill();
      if (worker.exitCode === null) await new Promise((resolve) => worker.once("exit", resolve));
    }
    await mf.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
