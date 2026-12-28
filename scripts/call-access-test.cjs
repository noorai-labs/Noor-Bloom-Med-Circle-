const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
class CloudError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
const file = path.join(__dirname, "../src/calls/access.ts");
const exports_ = {};
new Function("exports", "require", ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports_, () => ({ CloudError }));
const { watchCallAccess } = exports_;
const { mock } = require("node:test");
const settle = () => new Promise((resolve) => setImmediate(resolve));
(async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  async function run(failure, seconds, endsIn = 3600) {
    const ends = [];
    let checks = 0;
    const stop = watchCallAccess(async () => {
      checks++;
      if (failure) throw failure;
    }, Date.now() + endsIn * 1000, (message) => ends.push(message));
    await settle();
    for (let i = 0; i < seconds / 15; i++) {
      mock.timers.tick(15000);
      await settle();
    }
    return { ends, checks, stop };
  }
  for (const failure of [
    new Error("Aborted"), new TypeError("Network request failed"),
    new CloudError("Unable to complete the cloud request.", 500),
    new CloudError("Unavailable", 503), new CloudError("Busy", 429),
  ]) {
    const kept = await run(failure, 600);
    assert.deepEqual(kept.ends, [], failure.message + " must not end the call");
    assert.equal(kept.checks, 41, "checks continue every 15 seconds");
    kept.stop();
  }
  for (const status of [401, 403, 404, 409, 410]) {
    const refused = await run(new CloudError("Reason " + status, status), 60);
    assert.deepEqual(refused.ends, ["Reason " + status], "a refusal ends the call once with the server's reason");
    assert.equal(refused.checks, 1);
  }
  for (const failure of [null, new Error("offline")]) {
    const over = await run(failure, 120, 60);
    assert.equal(over.ends.length, 1, "the appointment end is a hard limit");
    assert.match(over.ends[0], /time is over/);
  }
  const left = await run(null, 0, 60);
  left.stop();
  mock.timers.tick(120000);
  await settle();
  assert.deepEqual([left.ends, left.checks], [[], 1], "leaving stops the checks");
  console.log("Call access tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
