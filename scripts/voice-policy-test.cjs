// Pure policy tests for the live voice control plane: integer pricing,
// route-config validation and default limits. Run: node scripts/voice-policy-test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const file = path.join(__dirname, "../backend/voice-agent/policy.ts");
const policyExports = {};
vm.runInNewContext(
  ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  { exports: policyExports, Number, Math, JSON, Object, Error, Intl },
);
const { priceMicros, validateRouteConfig, readLimits } = policyExports;

// Minimum applied once, then rounded up to whole billing blocks.
const card = { unit_block: 15000, minimum_units: 15000, price_micros: 100, currency: "INR" };
for (const [units, cost] of [[0, 100], [15000, 100], [15001, 200], [30000, 200], [30001, 300]])
  assert.equal(priceMicros(card, units), cost, `${units} units`);
const perUnit = { unit_block: 1, minimum_units: 0, price_micros: 7, currency: "INR" };
assert.equal(priceMicros(perUnit, 0), 0);
assert.equal(priceMicros(perUnit, 123), 861);
assert.throws(() => priceMicros(perUnit, -1));
assert.throws(() => priceMicros(perUnit, 1.5));
assert.throws(() => priceMicros({ ...perUnit, price_micros: Number.MAX_SAFE_INTEGER }, 2), /overflow/i);

// Route config: unimplemented providers only when disabled; mocks only when allowed.
const policy = Object.fromEntries(
  ["asr", "llm", "tts"].map((s) => [s, { timeoutMs: 2000, maxRetries: 1, breakerFailures: 3, breakerCooldownMs: 10000 }]),
);
const route = (asr) => ({
  routes: { "en-IN": { asr, llm: [{ provider: "mock", model: "m" }], tts: [{ provider: "mock", model: "m" }] } },
  policy,
});
assert.throws(() => validateRouteConfig(route([{ provider: "azure", model: "x" }]), true), /no adapter/);
assert.doesNotThrow(() =>
  validateRouteConfig(route([{ provider: "mock", model: "m" }, { provider: "azure", model: "x", enabled: false }]), true),
);
assert.throws(() => validateRouteConfig(route([{ provider: "mock", model: "m" }]), false), /mock/);

// Defaults follow the v1.1 design when nothing is set.
const l = readLimits({});
assert.equal(l.sessionCap, 10);
assert.equal(l.ticketTtlMs, 60000);
assert.equal(l.idleTimeoutMs, 60000);
assert.equal(l.maxSessionMs, 600000);
assert.equal(l.resumeWindowMs, 120000);
assert.equal(l.sessionBudgetMicros, 0, "no budget configured means no paid work");

console.log("Voice policy tests passed: integer pricing with minimums and blocks, route-config validation, default limits.");
