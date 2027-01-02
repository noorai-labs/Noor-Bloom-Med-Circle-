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

const card = { unit_block: 15000, minimum_units: 15000, price_micros: 100, currency: "INR" };
for (const [units, cost] of [[0, 100], [15000, 100], [15001, 200], [30000, 200], [30001, 300]])
  assert.equal(priceMicros(card, units), cost, `${units} units`);
const perUnit = { unit_block: 1, minimum_units: 0, price_micros: 7, currency: "INR" };
assert.equal(priceMicros(perUnit, 0), 0);
assert.equal(priceMicros(perUnit, 123), 861);
assert.throws(() => priceMicros(perUnit, -1));
assert.throws(() => priceMicros(perUnit, 1.5));
assert.throws(() => priceMicros({ ...perUnit, price_micros: Number.MAX_SAFE_INTEGER }, 2), /overflow/i);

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

const sarvam = route([{ provider: "sarvam", model: "saaras:v3" }]);
sarvam.routes["en-IN"].llm = [{ provider: "gemini_flash", model: "gemini-3.1-flash-lite" }];
sarvam.routes["en-IN"].tts = [{ provider: "sarvam", model: "bulbul:v4-flash", voice: "simran_en_customer" }];
assert.doesNotThrow(() => validateRouteConfig(sarvam, false));
for (const model of ["bulbul:v3", "bulbul:v4"]) {
  const { llm, tts } = sarvam.routes["en-IN"];
  const unsupported = { ...tts[0], model };
  const config = { policy, routes: { "en-IN": { llm, tts: [unsupported, ...tts] } } };
  assert.throws(() => validateRouteConfig(config, false), /requires model bulbul:v4-flash/);
  unsupported.enabled = false;
  assert.doesNotThrow(() => validateRouteConfig(config, false));
}
for (const voice of ["shubh", "Simran_en_customer"]) {
  const { llm, tts } = sarvam.routes["en-IN"];
  const config = { policy, routes: { "en-IN": { llm, tts: [{ ...tts[0], voice }] } } };
  assert.throws(() => validateRouteConfig(config, false), /Bulbul v4 Flash persona ID/);
}
assert.throws(() => validateRouteConfig(route([]), true));
assert.throws(() => validateRouteConfig(route(null), true));
assert.equal(policyExports.primaryProviders(validateRouteConfig(
  route([{ provider: "deepgram", model: "nova-3" }]), true), "en-IN").asr, "deepgram");
const stages = { llm: sarvam.routes["en-IN"].llm, tts: sarvam.routes["en-IN"].tts };
const speechRoutes = {
  policy, routes: { "en-IN": stages, "te-IN": stages },
  asrRoutes: {
    default: [{ provider: "sarvam", model: "saaras:v4" }, { provider: "deepgram", model: "nova-3" }],
    "te-IN": [{ provider: "deepgram", model: "nova-3" }],
  },
};
const normalized = validateRouteConfig(speechRoutes, false);
assert.equal(normalized.routes["en-IN"].asr.map(e => e.provider).join(), "sarvam,deepgram");
assert.equal(normalized.routes["te-IN"].asr[0].provider, "deepgram");
assert.deepEqual(normalized.routes["en-IN"].tts, normalized.routes["te-IN"].tts);
assert.deepEqual(normalized.routes["en-IN"].llm, normalized.routes["te-IN"].llm);
assert.deepEqual(validateRouteConfig(normalized, false), normalized);
assert.throws(() => validateRouteConfig({ ...speechRoutes, asrRoutes: { "fr-FR": [] } }, false));
assert.throws(() => validateRouteConfig({ ...sarvam, asrRoutes: speechRoutes.asrRoutes }, false));
const defaultTts = { provider: "sarvam", model: "bulbul:v4-flash", voice: "aditya_hi_conversational" };
const voices = { "en-IN": "flux-priya-en", "hi-IN": "flux-shreya-hi", "kn-IN": "flux-manjunath-kn", "ta-IN": "flux-kavya-ta", "te-IN": "flux-sravani-te" };
const example = fs.readFileSync(path.join(__dirname, "../voice/docs/provider-config.md"), "utf8").split("```json")[1].split("```")[0];
const published = validateRouteConfig(JSON.parse(example).config, false);
for (const lang of policyExports.LAUNCH_LANGUAGES) {
  const defaults = validateRouteConfig({ policy, routes: { [lang]: { llm: stages.llm } } }, false);
  assert.deepEqual(Array.from(published.routes[lang].tts, ({ provider, model, voice }) => ({ provider, model, voice })), [defaultTts]);
  assert.equal(defaults.routes[lang].tts.length, 1);
  assert.deepEqual(defaults.routes[lang].tts[0], published.routes[lang].tts[0]);
  assert.equal(policyExports.primaryProviders(defaults, lang).asr, "sarvam");
  assert.equal(defaults.routes[lang].asr[0].model, "saaras:v4");
  assert.equal(published.routes[lang].asr.map(entry => entry.provider).join(), "sarvam,deepgram");
  assert.doesNotThrow(() => validateRouteConfig(
    { policy, routes: { [lang]: { llm: stages.llm, tts: [{ ...defaultTts, voice: "simran_en_conversation" }] } } }, false));
  const entry = { provider: "deepgram", model: "flux", voice: voices[lang] };
  const config = { policy, routes: { [lang]: { llm: stages.llm, tts: [entry] } } };
  const providers = policyExports.primaryProviders(validateRouteConfig(config, false), lang);
  assert.equal(providers.asr, "sarvam");
  assert.equal(providers.tts, "deepgram");
  entry.voice = voices[lang === "te-IN" ? "hi-IN" : "te-IN"];
  assert.throws(() => validateRouteConfig(config, false), /matching/);
}
{
  const { findVoice, voiceOptions, withVoice } = policyExports;
  for (const lang of policyExports.LAUNCH_LANGUAGES) {
    const { options, defaultId } = voiceOptions(published, lang);
    assert.ok(options.length >= 3 && options.length <= 5, lang);
    assert.ok(defaultId, `${lang} lists today's default`);
    assert.equal(new Set(options.map((v) => v.id)).size, options.length);
    for (const v of options) {
      const [first, ...rest] = withVoice(published, lang, v).routes[lang].tts;
      assert.equal(first.voice, v.voice);
      assert.equal(first.provider, published.routes[lang].tts[0].provider, "the provider never changes");
      assert.deepEqual([...rest], published.routes[lang].tts.filter((e) => e.voice !== v.voice), "old routes stay as fallbacks");
      assert.doesNotThrow(() => validateRouteConfig({ policy, routes: { [lang]: { llm: stages.llm, tts: [first, ...rest] } } }, false));
    }
  }
  for (const id of ["nope", "nila", "nila_ta_customer", "", null, 7, {}, "__proto__"])
    assert.equal(findVoice(published, "en-IN", id), null, String(id));
  assert.equal(findVoice(published, "fr-FR", "simran"), null);
  const custom = validateRouteConfig({ policy, routes: { "hi-IN": { llm: stages.llm, tts: [{ provider: "sarvam", model: "bulbul:v4-flash", voice: "ritu_hi_sales" }] } } }, false);
  assert.equal(voiceOptions(custom, "hi-IN").defaultId, null, "a published voice can be off the list");
  assert.ok(voiceOptions(custom, "hi-IN").options.every((v) => v.provider === "sarvam"), "voices follow the published provider");
  const samples = fs.readFileSync(path.join(__dirname, "../src/chat/voice-samples.ts"), "utf8");
  for (const lang of ["en-IN", "hi-IN", "te-IN", "kn-IN", "ta-IN"])
    for (const id of ["default", ...voiceOptions({ routes: { [lang]: custom.routes["hi-IN"] } }, lang).options.map((v) => v.id)]) {
      assert.match(samples.split("SAMPLE_LEVELS")[1].split(`"${lang}"`)[1].split("}")[0], new RegExp(`\\b${id}:\\s*"\\d{20,}"`), `${lang} ${id} has mouth levels`);
      assert.ok(samples.includes(`assets/voices/${lang}/${id}.m4a`), `${lang} ${id} has a sample`);
      assert.ok(fs.existsSync(path.join(__dirname, `../assets/voices/${lang}/${id}.m4a`)), `${lang} ${id} sample file`);
    }
}
// Another language keeps the voice that was listened to, or takes one that sounds similar.
{
  const exports_ = {};
  new Function("exports", "require", ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src/chat/voice-choice.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports_, () => ({}));
  const voicesOf = (lang) => policyExports.voiceOptions({ routes: { [lang]: { tts: [{ provider: "sarvam", model: "bulbul:v4-flash", enabled: true }] } } }, lang).options;
  const named = (lang, id) => voicesOf(lang).find((v) => v.id === id);
  const pick = (lang, saved, heard) => exports_.voiceFor(voicesOf(lang), saved, heard)?.id;
  const langs = ["en-IN", "hi-IN", "te-IN", "kn-IN", "ta-IN"];
  const nila = named("ta-IN", "nila");
  assert.equal(pick("en-IN", undefined, named("ta-IN", "simran")), "simran");
  assert.equal(pick("en-IN", undefined, nila), "simran", "Nila is only in Tamil");
  assert.equal(pick("ta-IN", undefined, nila), "nila", "and comes back with Tamil");
  assert.equal(pick("en-IN", "dev", nila), "dev", "a saved voice goes before a similar one");
  assert.equal(pick("ta-IN", "nila"), "nila");
  assert.equal(pick("en-IN", undefined, { id: "", label: "Bloom" }), undefined, "the default stays the default");
  for (const from of langs)
    for (const voice of voicesOf(from))
      for (const to of langs) assert.ok(pick(to, undefined, voice), `${voice.id} has a match in ${to}`);
}
const l = readLimits({});
assert.equal(l.sessionCap, 10);
assert.equal(l.ticketTtlMs, 60000);
assert.equal(l.idleTimeoutMs, 60000);
assert.equal(l.maxSessionMs, 600000);
assert.equal(l.resumeWindowMs, 120000);
assert.equal(l.sessionBudgetMicros, 0, "no budget configured means no paid work");

console.log("Voice policy tests passed: integer pricing with minimums and blocks, route-config validation, default limits.");
