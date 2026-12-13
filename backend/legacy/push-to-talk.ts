// LEGACY - not routed. Push-to-talk speech endpoints (/v1/voice/stt-token,
// /v1/voice/tts, /v1/voice/status), retired on 13 Dec 2026. Live voice runs
// through backend/voice-agent and the Go worker; text is the only fallback.
import { HttpError } from "../http-error";
/**
 * Authenticated Backend Speech Provider Adapter for BLOOM MED
 * Keeps Deepgram & Cartesia API keys strictly on the Cloudflare Worker server.
 * - POST /v1/voice/stt-token : Mints short-lived (60s) Deepgram WebSocket access token
 * - POST /v1/voice/tts       : Proxies Cartesia Sonic TTS and streams audio/mpeg bytes
 * - GET  /v1/voice/status    : Reports whether server speech providers are configured
 */

import { type VoiceLanguage } from "../../src/voice-types";

export type VoiceEnv = {
  DB: D1Database;
  DEEPGRAM_API_KEY?: string;
  CARTESIA_API_KEY?: string;
  VOICE_UPSTREAM_TIMEOUT_MS?: string;
  VOICE_STT_LIMIT_PER_MIN?: string;
  VOICE_TTS_LIMIT_PER_MIN?: string;
};

export class VoiceError extends HttpError {}

const DEFAULT_UPSTREAM_TIMEOUT_MS = 8000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_STT_LIMIT_PER_MIN = 10;
const DEFAULT_TTS_LIMIT_PER_MIN = 20;

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

// Fixed one-minute windows counted in D1, so the limit holds across Worker instances.
async function consumeUserVoiceQuota(
  env: VoiceEnv,
  user: string,
  endpoint: "stt-token" | "tts",
  limit: number,
): Promise<void> {
  const window = Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS);
  const bucket = `${endpoint}:${user}`;
  // Drop this user's older windows in the same batch, so each user keeps about one row
  // (production has no cron to clean up).
  const [, counted] = await env.DB.batch<{ count: number }>([
    env.DB.prepare(
      "DELETE FROM voice_rate_limits WHERE bucket=? AND window<?",
    ).bind(bucket, window),
    env.DB.prepare(
      "INSERT INTO voice_rate_limits(bucket,window,count) VALUES (?,?,1) ON CONFLICT(bucket,window) DO UPDATE SET count=count+1 RETURNING count",
    ).bind(bucket, window),
  ]);
  if ((counted.results[0]?.count ?? 1) > limit)
    throw new VoiceError(
      429,
      "Too many voice requests. Please wait a moment or continue using text controls.",
    );
}

async function fetchUpstreamWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  providerLabel: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (
      controller.signal.aborted ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      throw new VoiceError(
        504,
        `${providerLabel} timed out. Please try again or use text controls.`,
      );
    }
    throw new VoiceError(
      502,
      `Unable to reach ${providerLabel}. Please try again or use text controls.`,
    );
  } finally {
    clearTimeout(timer);
  }
}

// Native Indian female voices (Cartesia): Esha (Hindi, also Indian English), Divya (Telugu),
// Chaitra (Kannada). Cartesia has no native Tamil female voice listed, so Tamil uses Esha.
const CARTESIA_VOICES: Record<VoiceLanguage, string> = {
  "en-IN": "72656902-fb4b-4c31-af52-c3b68e2cae26",
  "hi-IN": "72656902-fb4b-4c31-af52-c3b68e2cae26",
  "kn-IN": "414a9c07-766e-4eab-87b2-805d424516e8",
  "ta-IN": "72656902-fb4b-4c31-af52-c3b68e2cae26",
  "te-IN": "292708e4-1200-4214-a3b7-f522a88c7284",
};
const CARTESIA_VERSION = "2024-06-10";
const CARTESIA_MODEL_ID = "sonic-3";
const SCREEN_PROMPT: Record<VoiceLanguage, string> = {
  "en-IN": "Please follow the instructions on screen.",
  "hi-IN": "कृपया स्क्रीन पर दिए गए निर्देशों का पालन करें।",
  "kn-IN": "ದಯವಿಟ್ಟು ಪರದೆಯ ಮೇಲಿನ ಸೂಚನೆಗಳನ್ನು ಅನುಸರಿಸಿ.",
  "ta-IN": "திரையில் உள்ள வழிமுறைகளைப் பின்பற்றவும்.",
  "te-IN": "దయచేసి తెరపై ఉన్న సూచనలను అనుసరించండి.",
};

const CARTESIA_LANG_MAP: Record<VoiceLanguage, string> = {
  "en-IN": "en",
  "hi-IN": "hi",
  "kn-IN": "kn",
  "ta-IN": "ta",
  "te-IN": "te",
};

function isSupportedLanguage(value: unknown): value is VoiceLanguage {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(CARTESIA_LANG_MAP, value)
  );
}

export async function voiceRoute(
  request: Request,
  env: VoiceEnv,
  user: string,
): Promise<Response> {
  if (!user) {
    throw new VoiceError(401, "Sign in to use the cloud voice assistant.");
  }

  const url = new URL(request.url);

  if (url.pathname === "/v1/voice/status") {
    if (request.method !== "GET") {
      throw new VoiceError(405, "Method not allowed.");
    }
    return Response.json({
      sttAvailable: Boolean(env.DEEPGRAM_API_KEY),
      ttsAvailable: Boolean(env.CARTESIA_API_KEY),
    });
  }

  if (url.pathname === "/v1/voice/stt-token") {
    if (request.method !== "POST") {
      throw new VoiceError(405, "Method not allowed.");
    }
    if (!env.DEEPGRAM_API_KEY) {
      throw new VoiceError(
        503,
        "Speech recognition is not configured on the server yet.",
      );
    }

    const sttLimit = parsePositiveInt(
      env.VOICE_STT_LIMIT_PER_MIN,
      DEFAULT_STT_LIMIT_PER_MIN,
    );
    await consumeUserVoiceQuota(env, user, "stt-token", sttLimit);

    const timeoutMs = parsePositiveInt(
      env.VOICE_UPSTREAM_TIMEOUT_MS,
      DEFAULT_UPSTREAM_TIMEOUT_MS,
    );
    const upstream = await fetchUpstreamWithTimeout(
      "https://api.deepgram.com/v1/auth/grant",
      {
        method: "POST",
        headers: {
          Authorization: `Token ${env.DEEPGRAM_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl_seconds: 60 }),
      },
      timeoutMs,
      "Speech recognition service",
    );

    if (upstream.status === 429) {
      throw new VoiceError(
        429,
        "Speech recognition service is busy. Please wait a moment or use text controls.",
      );
    }
    if (!upstream.ok) {
      throw new VoiceError(
        502,
        "Unable to issue a temporary speech session token.",
      );
    }

    const payload = (await upstream.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!payload.access_token) {
      throw new VoiceError(
        502,
        "Speech provider returned an incomplete session token.",
      );
    }

    return Response.json(
      {
        accessToken: payload.access_token,
        expiresIn: payload.expires_in ?? 60,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (url.pathname === "/v1/voice/tts") {
    if (request.method !== "POST") {
      throw new VoiceError(405, "Method not allowed.");
    }
    if (!env.CARTESIA_API_KEY) {
      throw new VoiceError(
        503,
        "Voice playback is not configured on the server yet.",
      );
    }

    let body: { language?: unknown };
    try {
      body = await request.json();
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          Object.keys(body).some((key) => key !== "language")) {
        throw new Error("Unsupported speech synthesis input");
      }
    } catch {
      throw new VoiceError(400, "Speech synthesis accepts only a language.");
    }

    const ttsLimit = parsePositiveInt(
      env.VOICE_TTS_LIMIT_PER_MIN,
      DEFAULT_TTS_LIMIT_PER_MIN,
    );
    await consumeUserVoiceQuota(env, user, "tts", ttsLimit);

    const language: VoiceLanguage = isSupportedLanguage(body.language)
      ? body.language
      : "en-IN";
    const cartesiaLang = CARTESIA_LANG_MAP[language];

    const timeoutMs = parsePositiveInt(
      env.VOICE_UPSTREAM_TIMEOUT_MS,
      DEFAULT_UPSTREAM_TIMEOUT_MS,
    );
    const upstream = await fetchUpstreamWithTimeout(
      "https://api.cartesia.ai/tts/bytes",
      {
        method: "POST",
        headers: {
          "X-API-Key": env.CARTESIA_API_KEY,
          "Cartesia-Version": CARTESIA_VERSION,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model_id: CARTESIA_MODEL_ID,
          transcript: SCREEN_PROMPT[language],
          voice: {
            mode: "id",
            id: CARTESIA_VOICES[language],
          },
          output_format: {
            container: "mp3",
            sample_rate: 44100,
            encoding: "mp3",
          },
          language: cartesiaLang,
        }),
      },
      timeoutMs,
      "Voice playback service",
    );

    if (upstream.status === 429) {
      throw new VoiceError(
        429,
        "Voice playback service is busy. Please wait a moment and view the answer on screen.",
      );
    }
    if (!upstream.ok) {
      throw new VoiceError(
        502,
        `Speech synthesis provider failed (${upstream.status}).`,
      );
    }

    const audioBytes = await upstream.arrayBuffer();
    return new Response(audioBytes, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  throw new VoiceError(404, "Voice endpoint not found.");
}
