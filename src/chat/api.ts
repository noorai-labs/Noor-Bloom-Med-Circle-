import { fetch } from "expo/fetch";
import { apiUrl } from "../cloud-config";

export type ChatConfig = {
  available: boolean;
  consentVersion: string;
  languages: string[];
  providers: string[];
  retentionDays: number;
};
export type Conversation = {
  id: string;
  language: string;
  title: string | null;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
};
export type ChatOffer = {
  id: string;
  providerId: string;
  providerName: string;
  kind: string;
  specialty: string;
  service: string;
  date: string;
  time: string;
  feeMinor: number | null;
  currency: string;
  expiresAt: number;
};
export type ChatAction =
  | { type: "open_screen"; screen: string }
  | { type: "sos" }
  | { type: "offer"; offer: ChatOffer };
export type LanguageSwitch = { type: "language"; from: string; to: string };
export type ChatMessage = {
  seq: number;
  requestId: string;
  role: "user" | "assistant";
  channel: "chat" | "voice";
  text: string;
  interrupted: boolean;
  actions: ChatAction[];
  createdAt: number;
  /** Happened just before this message. */
  event?: LanguageSwitch;
};
export type MessagePage = {
  conversation: Conversation;
  messages: ChatMessage[];
  hasMore: boolean;
};

export class ChatError extends Error {
  constructor(
    public status: number,
    public reason: string,
    public retryAfterMs = 0,
  ) {
    super(reason);
  }
}

const HEADERS_TIMEOUT_MS = 15_000;
const SILENCE_TIMEOUT_MS = 60_000;
export const PAGE_SIZE = 50;

export function createSseParser(
  onEvent: (event: string, data: string) => void,
) {
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "";
  let data: string[] = [];
  return (bytes: Uint8Array) => {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split(/\r\n|\n|\r(?!$)/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line === "") {
        if (data.length) onEvent(event || "message", data.join("\n"));
        event = "";
        data = [];
        continue;
      }
      const colon = line.indexOf(":");
      if (colon === 0) continue;
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") event = value;
      if (field === "data") data.push(value);
    }
  };
}

function orAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new ChatError(0, "network"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work
      .then(resolve, () => reject(new ChatError(0, "network")))
      .finally(() => signal.removeEventListener("abort", stop));
  });
}

// Sign-in tokens last 60 seconds, and fetching one can take over a second.
const TOKEN_REUSE_MS = 30_000;

export function createChatApi(getToken: () => Promise<string>, space: string) {
  let held: Promise<string> | null = null;
  let heldUntil = 0;
  function token() {
    if (held && Date.now() < heldUntil) return held;
    heldUntil = Date.now() + TOKEN_REUSE_MS;
    const next = getToken();
    held = next;
    next.catch(() => {
      if (held === next) held = null;
    });
    return next;
  }
  async function request<T>(
    method: string,
    path: string,
    body: object | undefined,
    outer: AbortSignal | undefined,
    read: (
      response: Awaited<ReturnType<typeof fetch>>,
      signal: AbortSignal,
      alive: (ms: number) => void,
    ) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    const { signal } = controller;
    const abort = () => controller.abort();
    if (outer?.aborted) abort();
    outer?.addEventListener("abort", abort, { once: true });
    let timer = setTimeout(abort, HEADERS_TIMEOUT_MS);
    const alive = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(abort, ms);
    };
    try {
      const bearer = await orAborted(signal, token());
      const response = await orAborted(
        signal,
        fetch(
          apiUrl +
            "/v1/chat" +
            path +
            (path === "/config"
              ? ""
              : (path.includes("?") ? "&" : "?") +
                "space=" +
                encodeURIComponent(space)),
          {
            method,
            signal,
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + bearer,
            },
            body: body && JSON.stringify(body),
          },
        ),
      );
      if (!response.ok) {
        if (response.status === 401) held = null;
        const failure = await orAborted(
          signal,
          response.json().catch(() => ({})),
        );
        throw new ChatError(
          response.status,
          typeof failure?.reason === "string" ? failure.reason : "failed",
          Number(failure?.retryAfterMs) || 0,
        );
      }
      return await read(response, signal, alive);
    } catch (error) {
      abort();
      throw error;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener("abort", abort);
    }
  }
  const json = <T>(method: string, path: string, body?: object) =>
    request<T>(method, path, body, undefined, (response, signal) =>
      orAborted(signal, response.json() as Promise<T>),
    );
  const one = (id: string) => "/conversations/" + encodeURIComponent(id);

  return {
    prepare: () => void token(),
    config: () => json<ChatConfig>("GET", "/config"),
    create: (requestId: string, language: string) =>
      json<{ conversation: Conversation }>("POST", "/conversations", {
        requestId,
        language,
      }),
    list: () =>
      json<{ conversations: Conversation[]; serverNow: number }>(
        "GET",
        "/conversations",
      ),
    messages: (id: string, before?: number) =>
      json<MessagePage>(
        "GET",
        one(id) +
          "/messages?limit=" +
          PAGE_SIZE +
          (before === undefined ? "" : "&before=" + before),
      ),
    confirm: (id: string, offerId: string) =>
      json<{ status: string; visitId: string; replay: boolean }>(
        "POST",
        one(id) + "/offers/" + encodeURIComponent(offerId) + "/confirm",
      ),
    remove: (id?: string) =>
      json<{ deleted: number }>("DELETE", id ? one(id) : "/conversations"),
    send: (
      id: string,
      input: {
        requestId: string;
        text: string;
        language: string;
        consentVersion: string;
      },
      on: {
        signal: AbortSignal;
        accepted: () => void;
        text: (piece: string) => void;
        action: (action: ChatAction) => void;
      },
    ) =>
      request<{ seq: number; replay: boolean }>(
        "POST",
        one(id) + "/messages",
        input,
        on.signal,
        async (response, signal, alive) => {
          on.accepted();
          const end: {
            done?: { seq: number; replay: boolean };
            failed?: ChatError;
          } = {};
          const parse = createSseParser((event, raw) => {
            if (end.done || end.failed) return;
            let data;
            try {
              data = JSON.parse(raw);
            } catch {
              return;
            }
            if (event === "text" && typeof data?.text === "string")
              on.text(data.text);
            else if (event === "action" && data?.type) on.action(data);
            else if (event === "done") end.done = data;
            else if (event === "error")
              end.failed = new ChatError(
                200,
                String(data?.code || "interrupted"),
              );
          });
          const reader = response.body?.getReader();
          try {
            while (reader && !end.done && !end.failed) {
              alive(SILENCE_TIMEOUT_MS);
              const chunk = await orAborted(signal, reader.read());
              if (chunk.done) break;
              parse(chunk.value);
            }
          } catch {
            throw new ChatError(0, "dropped");
          }
          if (end.failed) throw end.failed;
          if (!end.done) throw new ChatError(0, "dropped");
          return end.done;
        },
      ),
  };
}
export type ChatApi = ReturnType<typeof createChatApi>;
