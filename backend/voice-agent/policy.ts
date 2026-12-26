
export const STAGES = ["asr", "llm", "tts"] as const;
export type Stage = (typeof STAGES)[number];
export const LAUNCH_LANGUAGES = ["en-IN", "hi-IN", "te-IN", "kn-IN", "ta-IN"] as const;

export const IMPLEMENTED: Record<Stage, readonly string[]> = {
  asr: ["sarvam", "deepgram", "mock"],
  llm: ["gemini_flash", "sarvam", "mock"],
  tts: ["cartesia", "sarvam", "deepgram", "mock"],
};
export const KNOWN: Record<Stage, readonly string[]> = {
  asr: [...IMPLEMENTED.asr, "azure"],
  llm: [...IMPLEMENTED.llm, "openai"],
  tts: [...IMPLEMENTED.tts, "elevenlabs"],
};

export type RouteEntry = {
  provider: string;
  model: string;
  voice?: string;
  enabled?: boolean;
  maxConcurrent?: number;
};
export type StagePolicy = {
  timeoutMs: number;
  maxRetries: number;
  breakerFailures: number;
  breakerCooldownMs: number;
};
export type RouteConfig = {
  routes: Record<string, Record<Stage, RouteEntry[]>>;
  policy: Record<Stage, StagePolicy>;
};

const ID = /^[a-z0-9][a-z0-9_.:-]{0,79}$/i;
const BULBUL_FLASH_PERSONA = /^[a-z0-9]+_[a-z]+_[a-z0-9]+(?:_[a-z0-9]+)*$/;
const DEFAULT_TTS: Record<(typeof LAUNCH_LANGUAGES)[number], RouteEntry> = {
  "en-IN": { provider: "sarvam", model: "bulbul:v4-flash", voice: "simran_en_customer" },
  "hi-IN": { provider: "deepgram", model: "flux", voice: "flux-shreya-hi" },
  "te-IN": { provider: "sarvam", model: "bulbul:v4-flash", voice: "kavitha_te_conversation" },
  "kn-IN": { provider: "sarvam", model: "bulbul:v4-flash", voice: "chaitra_kn_conversation" },
  "ta-IN": { provider: "sarvam", model: "bulbul:v4-flash", voice: "simran_en_conversation" },
};
const int = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

export function validateRouteConfig(input: unknown, allowMock: boolean): RouteConfig {
  const fail = (m: string): never => {
    throw new Error(m);
  };
  if (!input || typeof input !== "object") fail("Config must be an object.");
  const raw = input as { routes?: unknown; policy?: unknown; asrRoutes?: Record<string, unknown> };
  if (!raw.routes || typeof raw.routes !== "object") fail("routes is required.");
  if (!raw.policy || typeof raw.policy !== "object") fail("policy is required.");
  const asrRoutes = raw.asrRoutes;
  if (asrRoutes !== undefined) {
    if (!asrRoutes || typeof asrRoutes !== "object" || Array.isArray(asrRoutes))
      fail("asrRoutes must map languages to provider lists.");
    for (const [key, list] of Object.entries(asrRoutes)) {
      if (key !== "default" && !Object.hasOwn(raw.routes as object, key))
        fail(`Missing language route for ${key}.`);
      if (!Array.isArray(list) || !list.length) fail(`Invalid ASR list for ${key}.`);
    }
  }
  const routes: RouteConfig["routes"] = {};
  for (const [lang, stages] of Object.entries(raw.routes as object)) {
    if (!(LAUNCH_LANGUAGES as readonly string[]).includes(lang))
      fail(`${lang} is not an approved launch language.`);
    routes[lang] = {} as Record<Stage, RouteEntry[]>;
    for (const stage of STAGES) {
      const configured = (stages as Record<string, unknown>)?.[stage];
      if (stage === "asr" && configured !== undefined && asrRoutes !== undefined)
        fail("Use either asrRoutes or inline ASR lists, not both.");
      let list = configured;
      if (stage === "asr" && list === undefined)
        list = asrRoutes?.[lang] ?? asrRoutes?.default ?? [{ provider: "sarvam", model: "saaras:v3" }];
      if (stage === "tts" && list === undefined)
        list = [DEFAULT_TTS[lang as keyof typeof DEFAULT_TTS]];
      if (!Array.isArray(list) || !list.length || list.length > 5)
        fail(`${lang}.${stage} needs 1 to 5 providers.`);
      routes[lang][stage] = (list as unknown[]).map((e, i) => {
        const entry = e as RouteEntry;
        const where = `${lang}.${stage}[${i}]`;
        if (!entry || !KNOWN[stage].includes(entry.provider)) fail(`${where}: unknown provider.`);
        if (typeof entry.model !== "string" || !ID.test(entry.model)) fail(`${where}: model is required.`);
        if (entry.voice !== undefined && (typeof entry.voice !== "string" || !ID.test(entry.voice)))
          fail(`${where}: invalid voice.`);
        if (entry.maxConcurrent !== undefined && !int(entry.maxConcurrent, 1, 10_000))
          fail(`${where}: maxConcurrent must be 1-10000.`);
        const enabled = entry.enabled !== false;
        if (enabled && !IMPLEMENTED[stage].includes(entry.provider))
          fail(`${where}: ${entry.provider} has no adapter yet. Set enabled:false.`);
        if (enabled && entry.provider === "mock" && !allowMock)
          fail(`${where}: mock providers are disabled in this environment.`);
        if (stage === "tts" && enabled && entry.provider !== "mock" && !entry.voice)
          fail(`${where}: an approved voice is required.`);
        if (stage === "tts" && enabled && entry.provider === "sarvam") {
          if (entry.model !== "bulbul:v4-flash") fail(`${where}: Sarvam TTS requires model bulbul:v4-flash.`);
          if (!BULBUL_FLASH_PERSONA.test(entry.voice ?? ""))
            fail(`${where}: use a lowercase Bulbul v4 Flash persona ID from the Sarvam voice catalog.`);
        }
        if (stage === "tts" && enabled && entry.provider === "deepgram" &&
            (entry.model !== "flux" || !/^flux-[a-z0-9]+-[a-z]{2}$/.test(entry.voice ?? "") ||
             !entry.voice?.endsWith("-" + lang.slice(0, 2))))
          fail(`${where}: use a Deepgram Flux voice matching ${lang}.`);
        return { provider: entry.provider, model: entry.model, voice: entry.voice, enabled, maxConcurrent: entry.maxConcurrent };
      });
      if (!routes[lang][stage].some((e) => e.enabled)) fail(`${lang}.${stage} has no enabled provider.`);
    }
  }
  if (!Object.keys(routes).length) fail("At least one language route is required.");
  const policy = {} as RouteConfig["policy"];
  for (const stage of STAGES) {
    const p = (raw.policy as Record<string, StagePolicy>)[stage];
    if (
      !p ||
      !int(p.timeoutMs, 100, 60_000) ||
      !int(p.maxRetries, 0, 5) ||
      !int(p.breakerFailures, 1, 100) ||
      !int(p.breakerCooldownMs, 1_000, 600_000)
    )
      fail(`policy.${stage} needs timeoutMs, maxRetries (0-5), breakerFailures and breakerCooldownMs.`);
    policy[stage] = { timeoutMs: p.timeoutMs, maxRetries: p.maxRetries, breakerFailures: p.breakerFailures, breakerCooldownMs: p.breakerCooldownMs };
  }
  return { routes, policy };
}

export function primaryProviders(config: RouteConfig, language: string) {
  const r = config.routes[language];
  if (!r) return null;
  const pick = (s: Stage) => r[s].find((e) => e.enabled)!.provider;
  return { asr: pick("asr"), llm: pick("llm"), tts: pick("tts") };
}

export type VoiceLimits = {
  sessionCap: number;
  providerCaps: Record<string, number>;
  heartbeatStaleMs: number;
  ticketTtlMs: number;
  leaseTtlMs: number;
  idleTimeoutMs: number;
  maxSessionMs: number;
  resumeWindowMs: number;
  offerTtlMs: number;
  sessionBudgetMicros: number;
  dailyBudgetMicros: number;
  currency: string;
  consentVersion: string;
  timeZone: string;
  turnTtlSec: number;
  reconcileAfterMs: number;
};

const num = (raw: string | undefined, fallback: number, min = 0) => {
  const n = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

export function readLimits(env: Record<string, unknown>): VoiceLimits {
  const s = (k: string) => (typeof env[k] === "string" ? (env[k] as string) : undefined);
  let providerCaps: Record<string, number> = {};
  try {
    const parsed = JSON.parse(s("VOICE_PROVIDER_CAPS") || "{}");
    for (const [k, v] of Object.entries(parsed)) if (int(v, 0, 1_000_000)) providerCaps[k] = v as number;
  } catch {
    providerCaps = {};
  }
  return {
    sessionCap: num(s("VOICE_SESSION_CAP"), 10),
    providerCaps,
    heartbeatStaleMs: num(s("VOICE_HEARTBEAT_STALE_MS"), 15_000, 1_000),
    ticketTtlMs: num(s("VOICE_TICKET_TTL_MS"), 60_000, 5_000),
    leaseTtlMs: num(s("VOICE_LEASE_TTL_MS"), 20_000, 5_000),
    idleTimeoutMs: num(s("VOICE_IDLE_TIMEOUT_SECONDS"), 60, 5) * 1000,
    maxSessionMs: num(s("VOICE_SESSION_MAX_SECONDS"), 600, 30) * 1000,
    resumeWindowMs: num(s("VOICE_RESUME_WINDOW_SECONDS"), 120, 10) * 1000,
    offerTtlMs: num(s("VOICE_OFFER_TTL_SECONDS"), 300, 30) * 1000,
    sessionBudgetMicros: num(s("VOICE_SESSION_BUDGET_MICROS"), 0),
    dailyBudgetMicros: num(s("VOICE_DAILY_BUDGET_MICROS"), 0),
    currency: /^[A-Z]{3}$/.test(s("VOICE_CURRENCY") || "") ? s("VOICE_CURRENCY")! : "INR",
    consentVersion: s("VOICE_CONSENT_VERSION") || "voice-live-v1",
    timeZone: s("VOICE_TIME_ZONE") || "Asia/Kolkata",
    turnTtlSec: num(s("VOICE_TURN_TTL_SECONDS"), 900, 60),
    reconcileAfterMs: num(s("VOICE_RECONCILE_AFTER_SECONDS"), 3600, 60) * 1000,
  };
}

export type RateCard = {
  unit_block: number;
  price_micros: number;
  minimum_units: number;
  currency: string;
};

export function priceMicros(card: RateCard, units: number) {
  if (!Number.isSafeInteger(units) || units < 0) throw new Error("Units must be a non-negative integer.");
  const billable = Math.max(units, card.minimum_units);
  const blocks = Math.ceil(billable / card.unit_block);
  const total = blocks * card.price_micros;
  if (!Number.isSafeInteger(total)) throw new Error("Cost overflow.");
  return total;
}

export const RATE_STAGES = ["asr", "llm_input", "llm_output", "tts"] as const;
export type RateStage = (typeof RATE_STAGES)[number];

export function dayKey(ms: number, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

