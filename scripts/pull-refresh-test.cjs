const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const { outputText } = ts.transpileModule(fs.readFileSync("src/pull-refresh.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
function screen(load) {
  const log = [], exports = {}, cleanups = [];
  vm.runInNewContext(outputText, {
    exports,
    Promise,
    setTimeout: (done) => setImmediate(done),
    require: () => ({
      useState: (value) => [value, (next) => log.push(next ? "on" : "off")],
      useRef: (current) => ({ current }),
      useEffect: (run) => cleanups.push(run()),
    }),
  });
  const { pull } = exports.usePullRefresh(load, () => log.push("failed"));
  return { log, pull, leave: () => cleanups.forEach((run) => run()) };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

(async () => {
  for (const [name, load, expected] of [
    ["success", async () => true, "on,off"],
    ["nothing to say", async () => undefined, "on,off"],
    ["every load worked", async () => [true, undefined], "on,off"],
    ["offline", async () => false, "on,off,failed"],
    ["one load failed", async () => [true, false], "on,off,failed"],
    ["rejected", async () => { throw new Error("x"); }, "on,off,failed"],
    ["threw at once", () => { throw new Error("x"); }, "on,off,failed"],
    ["no load", undefined, ""],
  ]) {
    const s = screen(load);
    await s.pull();
    assert.equal(s.log.join(), expected, name);
  }

  let calls = 0, finish;
  const twice = screen(() => (calls++, new Promise((resolve) => (finish = resolve))));
  const first = twice.pull();
  await twice.pull();
  await tick();
  assert.equal(calls, 1, "a second pull while loading is ignored");
  assert.equal(twice.log.join(), "on", "the spinner stays until the load ends");
  finish(true);
  await first;
  assert.equal(twice.log.join(), "on,off");
  const again = twice.pull();
  assert.equal(calls, 2, "it can be pulled again afterwards");
  finish(true);
  await again;

  const left = screen(() => new Promise((resolve) => (finish = resolve)));
  const leaving = left.pull();
  left.leave();
  finish(false);
  await leaving;
  assert.equal(left.log.join(), "on", "nothing is set or said after leaving");
  console.log("Pull to refresh tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
