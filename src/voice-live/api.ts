import { randomUUID } from "expo-crypto";
import { apiUrl } from "../cloud-config";

export type VoiceChoice = {
  id: string;
  label: string;
  gender?: "female" | "male";
};
export type LiveConfig = {
  live: boolean;
  routeVersion: number | null;
  languages: string[];
  consentVersion: string;
  textConsentVersion?: string;
  processors: Record<string, { asr: string[]; llm: string[]; tts: string[] }>;
  voices?: Record<string, { defaultId: string | null; options: VoiceChoice[] }>;
  callActive?: boolean;
  maxSessionSeconds: number;
  idleTimeoutSeconds: number;
};

export type LiveAssignment = {
  sessionId: string;
  generation: number;
  workerId: string;
  signalUrl: string;
  ticket: string;
  ticketExpiresAt: number;
  deadlineAt: number;
  language: string;
  idleTimeoutSeconds: number;
  conversationId?: string | null;
  iceServers: RTCIceServer[];
};

export class LiveError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function call<T>(token: string, path: string, body?: object): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(apiUrl + path, {
      method: body ? "POST" : "GET",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (!res.ok)
      throw new LiveError(
        typeof data.error === "string"
          ? data.error
          : "Live voice request failed.",
        res.status,
        data,
      );
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export const getLiveConfig = (token: string) =>
  call<LiveConfig>(token, "/v1/voice/config");

export function requestLiveSession(
  token: string,
  input: {
    space: string;
    language: string;
    consentVersion: string;
    sessionId?: string;
    voice?: string;
    saveText?: { consentVersion: string; conversationId?: string };
  },
) {
  return call<LiveAssignment>(token, "/v1/voice/session", {
    ...input,
    requestId: randomUUID(),
  });
}

export const endLiveSession = (token: string, sessionId: string) =>
  call<{ ended: boolean }>(token, "/v1/voice/session/end", { sessionId });

export const stopSavingText = (token: string, sessionId: string) =>
  call<{ saving: boolean }>(token, "/v1/voice/session/save-text", {
    sessionId,
    save: false,
  });
