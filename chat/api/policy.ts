import { LAUNCH_LANGUAGES } from "../../backend/voice-agent/policy";

export const CHAT_LANGUAGES: readonly string[] = LAUNCH_LANGUAGES;
export const CHAT_TIME_ZONE = "Asia/Kolkata";
export const MAX_MESSAGE_CHARS = 1_000;
export const MAX_REPLY_CHARS = 8_000;
export const MAX_TURNS = 20;
export const MAX_TURN_CHARS = 8_000;
export const REPLY_TTL_MS = 120_000;
export const CONNECT_TIMEOUT_MS = 20_000;
export const LATE_VOICE_MS = 60_000;
export const MINUTE_MS = 60_000;
export const MESSAGES_PER_MINUTE = 20;

const list = (raw: string) => raw.split(",").map((v) => v.trim()).filter(Boolean);

export function chatSettings(env: Record<string, unknown>) {
  const s = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : "");
  const days = Number(s("CHAT_RETENTION_DAYS"));
  const retentionDays = Number.isInteger(days) && days > 0 ? days : 30;
  const workerUrl = s("CHAT_WORKER_URL");
  const secrets = list(s("CHAT_WORKER_SECRETS")).filter((v) => v.length >= 32);
  const passSecret = s("CHAT_PASS_SECRET");
  return {
    workerUrl,
    secrets,
    passSecret,
    available: URL.canParse(workerUrl) && secrets.length > 0 && passSecret.length >= 32,
    consentVersion: s("CHAT_CONSENT_VERSION") || "chat-v1",
    textConsentVersion: s("VOICE_TEXT_CONSENT_VERSION") || "voice-text-v1",
    retentionDays,
    retentionMs: retentionDays * 86_400_000,
    providers: list(s("CHAT_PROVIDER_NAMES") || "Sarvam,Google Gemini"),
  };
}
