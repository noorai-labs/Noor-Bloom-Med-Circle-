const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const file = path.join(__dirname, "../src/record-preview-cache.ts");
const module_ = { exports: {} };
new Function("module", "exports", ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(module_, module_.exports);
const { clearRecordPreviews, getRecordPreview, loadRecordPreview } = module_.exports;
(async () => {
  let calls = 0;
  let finish;
  let signal;
  const load = (given) => {
    calls++;
    signal = given;
    return new Promise((resolve) => (finish = resolve));
  };
  const first = loadRecordPreview("a", load);
  const second = loadRecordPreview("a", load);
  assert.equal(calls, 1, "a running download is shared");
  finish("one");
  assert.deepEqual(await Promise.all([first, second]), ["one", "one"]);
  assert.equal(getRecordPreview("a"), "one");

  assert.equal(await loadRecordPreview("b", async () => { throw new Error("offline"); }), "");
  assert.equal(await loadRecordPreview("b", async () => ""), "");
  assert.equal(getRecordPreview("b"), undefined, "a failure is not cached");
  assert.equal(await loadRecordPreview("b", async () => "two"), "two", "a failure is tried again");

  const stale = loadRecordPreview("c", load);
  const finishStale = finish;
  const staleSignal = signal;
  clearRecordPreviews();
  assert.equal(staleSignal.aborted, true);
  const fresh = loadRecordPreview("c", load);
  finishStale("old");
  assert.equal(await stale, "");
  for (const key of ["a", "b", "c"]) assert.equal(getRecordPreview(key), undefined, "clearing stays cleared");
  assert.equal(loadRecordPreview("c", load), fresh, "a cleared download leaves its replacement running");
  finish("new");
  assert.equal(await fresh, "new");
  console.log("Record preview tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
