const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const file = path.join(__dirname, "../src/chat/reveal.ts");
const module_ = { exports: {} };
new Function("module", "exports", ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module_, module_.exports);
const { nextReveal } = module_.exports;
for (const text of ["Your next visit is on 29 December.", "మీ తదుపరి అపాయింట్‌మెంట్ 29 డిసెంబర్", "one", "a\n\nb  c", "word ".repeat(400)]) {
  let shown = 0, steps = 0;
  while (shown < text.length) {
    const next = nextReveal(text, shown);
    assert(next > shown && next <= text.length);
    assert(next === text.length || /\s/.test(text[next]), "only whole words are shown");
    shown = next;
    assert(++steps < 120, "long replies must not crawl");
  }
}
console.log("Chat reveal tests passed.");
