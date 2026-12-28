import type { ClinicState } from "../clinic";
import type { VoiceLanguage } from "../voice-types";
import {
  evaluatePatientKnowledge,
  type AdvancedVoiceResponse,
} from "../voice-context-engine";
import {
  ChatError,
  type ChatAction,
  type ChatApi,
  type ChatConfig,
  type ChatMessage,
  type Conversation,
  type LanguageSwitch,
  type MessagePage,
} from "./api";

export const MAX_MESSAGE = 1000;
const CONTINUE_MS = 30 * 60_000;
const OFFLINE_RETRY_MS = 30_000;
const BUSY_LIMIT_MS = 130_000;
const MAX_DROPS = 3;
const DEVICE_DELAY_MS = 320;
const CALL_SYNC_DELAYS = [0, 3_000, 10_000];

export type ChatItem = {
  key: string;
  mine: boolean;
  text: string;
  requestId?: string;
  seq?: number;
  at?: number;
  voice?: boolean;
  interrupted?: boolean;
  actions?: ChatAction[];
  state?: "streaming" | "stopped" | "failed";
  problem?: string;
  device?: Pick<AdvancedVoiceResponse, "targetRoute" | "followUps">;
  offline?: boolean;
  emergency?: boolean;
  fresh?: boolean;
  event?: LanguageSwitch;
};
export type OfferState = {
  state: "sending" | "done" | "failed";
  detail: string;
};
export type ChatState = {
  items: ChatItem[];
  phase: "idle" | "thinking" | "replying";
  busy: boolean;
  conversationId: string | null;
  /** Language of the latest message. */
  language: string | null;
  config: ChatConfig | null;
  asking: boolean;
  declined: boolean;
  hasMore: boolean;
  loadingOlder: boolean;
  offers: Record<string, OfferState>;
};
type Context = { language: VoiceLanguage; clinic: ClinicState };
type Job = Context & {
  requestId: string;
  text: string;
  accepted: boolean;
  moved: boolean;
};
type Options = {
  api: ChatApi | null;
  readConsent: (version: string) => Promise<boolean>;
  saveConsent: (version: string) => Promise<void>;
  newId: () => string;
};

export const shouldContinue = (
  latest: Conversation | undefined,
  serverNow: number,
) =>
  !!latest &&
  serverNow - latest.lastActiveAt <= CONTINUE_MS &&
  latest.expiresAt > serverNow;

const EMPTY: ChatState = {
  items: [],
  phase: "idle",
  busy: false,
  conversationId: null,
  language: null,
  config: null,
  asking: false,
  declined: false,
  hasMore: false,
  loadingOlder: false,
  offers: {},
};

const fromServer = (m: ChatMessage): ChatItem => ({
  key: "s" + m.seq,
  mine: m.role === "user",
  text: m.text,
  requestId: m.requestId,
  seq: m.seq,
  at: m.createdAt,
  voice: m.channel === "voice",
  interrupted: m.interrupted,
  actions: m.actions,
  event: m.event,
});
const languageSwitch = (
  from: string | null | undefined,
  to: string | null,
): LanguageSwitch | undefined =>
  from && to && from !== to ? { type: "language", from, to } : undefined;
const same = (item: ChatItem, m: ChatMessage) =>
  item.requestId === m.requestId && item.mine === (m.role === "user");

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export function createChat({ api, readConsent, saveConsent, newId }: Options) {
  let state = EMPTY;
  let alive = false;
  let epoch = 0;
  let active: AbortController | null = null;
  let waiting: Job | null = null;
  let last: Job | null = null;
  let consented = false;
  let createId = newId();
  let offlineUntil = 0;
  let clockOffset = 0;
  let touched = Date.now();
  let opening: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();

  function set(patch: Partial<ChatState>) {
    if (!alive) return;
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }
  const now = () => Date.now() + clockOffset;
  const push = (item: Omit<ChatItem, "key">) =>
    set({ items: [...state.items, { key: newId(), at: now(), ...item }] });

  function setReply(job: Job, patch: Partial<ChatItem>) {
    const known = state.items.some(
      (item) => !item.mine && item.requestId === job.requestId,
    );
    if (!known)
      push({
        mine: false,
        text: "",
        requestId: job.requestId,
        fresh: true,
        ...patch,
      });
    else
      set({
        items: state.items.map((item) =>
          !item.mine && item.requestId === job.requestId
            ? { ...item, ...patch }
            : item,
        ),
      });
  }
  const replyText = (job: Job) =>
    state.items.find((item) => !item.mine && item.requestId === job.requestId)
      ?.text ?? "";

  function merge(messages: ChatMessage[]) {
    const items = state.items.map((item) => {
      const saved = messages.find((m) => same(item, m));
      if (!saved || item.device) return item;
      return item.state && item.state !== "streaming"
        ? { ...fromServer(saved), key: item.key }
        : { ...item, seq: saved.seq };
    });
    for (const m of messages) {
      if (items.some((item) => same(item, m))) continue;
      const next = items.findIndex((item) => (item.seq ?? 0) > m.seq);
      items.splice(next < 0 ? items.length : next, 0, fromServer(m));
    }
    set({ items });
  }

  function show({ conversation, messages, hasMore }: MessagePage, id: string) {
    const local = state.items.map((item, i) =>
      i === 0 && messages.length
        ? {
            ...item,
            event: languageSwitch(conversation.language, state.language),
          }
        : item,
    );
    set({
      items: [...messages.map(fromServer), ...local],
      conversationId: id,
      language: state.language ?? conversation.language,
      hasMore,
    });
    const end = messages[messages.length - 1];
    if (local.length || end?.role !== "user" || end.channel !== "chat") return;
    last = {
      requestId: end.requestId,
      text: end.text,
      accepted: true,
      moved: false,
    } as Job;
    setReply(last, { state: "failed", problem: "dropped", fresh: false });
  }

  async function loadConfig() {
    try {
      const config = await api!.config();
      set({ config });
      offlineUntil = config.available ? 0 : Date.now() + OFFLINE_RETRY_MS;
    } catch {
      offlineUntil = Date.now() + OFFLINE_RETRY_MS;
    }
  }

  async function open() {
    if (!api) return;
    const turn = ++epoch;
    const listing = api.list().catch(() => null);
    await loadConfig();
    if (!state.config || turn !== epoch) return;
    try {
      const listed = await listing;
      if (!listed) return;
      const { conversations, serverNow } = listed;
      clockOffset = serverNow - Date.now();
      const latest = conversations[0];
      if (turn !== epoch || !shouldContinue(latest, serverNow)) return;
      const page = await api.messages(latest.id);
      if (turn === epoch) show(page, latest.id);
    } catch {}
  }

  function begin(job: Job) {
    last = job;
    active = new AbortController();
    set({ phase: "thinking", busy: true });
    return active;
  }
  function finish(phase: ChatState["phase"] = "idle") {
    active = null;
    set({ phase, busy: false });
  }

  function abort() {
    active?.abort();
    active = null;
    waiting = null;
  }

  function reset() {
    epoch++;
    abort();
    last = null;
    createId = newId();
    touched = Date.now();
    opening = Promise.resolve();
    set({ ...EMPTY, config: state.config, declined: state.declined });
  }

  async function answerOnDevice(job: Job, offline: boolean) {
    const mine = begin(job);
    const history = state.items.flatMap((item, i) => {
      const next = state.items[i + 1];
      return item.mine && next && !next.mine
        ? [{ user: item.text, bloom: next.text }]
        : [];
    });
    const reply = evaluatePatientKnowledge(
      job.text,
      job.language,
      job.clinic,
      history,
    );
    await sleep(DEVICE_DELAY_MS, mine.signal);
    if (active !== mine) return;
    setReply(job, {
      text: reply.spokenResponse,
      device: {
        targetRoute: reply.targetRoute,
        followUps: reply.followUps,
      },
      offline,
      state: undefined,
      problem: undefined,
    });
    last = null;
    finish("replying");
    await sleep(DEVICE_DELAY_MS);
    if (!active && state.phase === "replying") set({ phase: "idle" });
  }

  function ask(job: Job) {
    finish();
    waiting = job;
    set({ asking: true });
  }

  async function run(job: Job) {
    if (!api) return answerOnDevice(job, false);
    const mine = begin(job);
    const { signal } = mine;
    await opening;
    if (active !== mine) return;
    if ((!state.config || offlineUntil) && Date.now() >= offlineUntil) {
      await loadConfig();
      if (active !== mine) return;
    }
    const config = state.config;
    if (offlineUntil || !config || !config.languages.includes(job.language))
      return answerOnDevice(job, true);
    if (!consented) consented = await readConsent(config.consentVersion);
    if (active !== mine) return;
    if (!consented) return ask(job);

    const busyUntil = Date.now() + BUSY_LIMIT_MS;
    let drops = 0;
    for (;;) {
      let text = "";
      let actions: ChatAction[] = [];
      try {
        if (!state.conversationId) {
          const { conversation } = await api.create(createId, job.language);
          if (active !== mine) return;
          set({ conversationId: conversation.id });
        }
        const end = await api.send(
          state.conversationId!,
          {
            requestId: job.requestId,
            text: job.text,
            language: job.language,
            consentVersion: config.consentVersion,
          },
          {
            signal,
            accepted: () => {
              job.accepted = true;
            },
            text: (piece) => {
              if (active !== mine) return;
              text += piece;
              setReply(job, { text, state: "streaming", problem: undefined });
              if (state.phase !== "replying") set({ phase: "replying" });
            },
            action: (action) => {
              if (active !== mine) return;
              actions = [...actions, action];
              if (action.type === "sos") setReply(job, { text, actions });
            },
          },
        );
        if (active !== mine) return;
        setReply(job, {
          text,
          actions,
          seq: end.seq,
          state: undefined,
          problem: undefined,
        });
        last = null;
        touched = Date.now();
        finish();
        return;
      } catch (error) {
        if (active !== mine) return;
        const e =
          error instanceof ChatError ? error : new ChatError(0, "network");
        const shown = replyText(job) !== "";
        const unreachable = e.reason === "dropped" || e.reason === "network";
        if (e.status === 409 && e.reason === "busy" && Date.now() < busyUntil) {
          set({ phase: "thinking" });
          await sleep(
            Math.min(5_000, Math.max(500, e.retryAfterMs || 1_500)),
            signal,
          );
          if (active !== mine) return;
          continue;
        }
        if (unreachable && job.accepted && drops++ < MAX_DROPS) {
          set({ phase: "thinking" });
          await sleep(1_000 * drops, signal);
          if (active !== mine) return;
          continue;
        }
        if (e.status === 412) {
          consented = false;
          await loadConfig();
          if (active === mine) ask(job);
          return;
        }
        if (e.status === 404 && !job.moved) {
          job.moved = true;
          job.accepted = false;
          job.requestId = newId();
          createId = newId();
          set({
            conversationId: null,
            hasMore: false,
            items: [
              {
                key: newId(),
                mine: true,
                text: job.text,
                requestId: job.requestId,
              },
            ],
          });
          continue;
        }
        if (
          !shown &&
          (e.status === 503 ||
            e.reason === "unavailable" ||
            (unreachable && !job.accepted))
        ) {
          offlineUntil = Date.now() + OFFLINE_RETRY_MS;
          return answerOnDevice(job, true);
        }
        setReply(job, {
          state: "failed",
          problem: e.status === 403 ? "stopped" : e.reason,
        });
        finish();
        return;
      }
    }
  }

  const answer = (job: Job) =>
    void (state.declined ? answerOnDevice(job, false) : run(job));

  return {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      if (alive) return;
      alive = true;
      opening = open();
    },
    dispose() {
      epoch++;
      abort();
      alive = false;
      state = EMPTY;
    },
    refresh() {
      if (!api || !alive || active || waiting) return;
      if (Date.now() - touched > CONTINUE_MS) {
        reset();
        opening = open();
      } else if (offlineUntil)
        opening = state.items.length ? loadConfig() : open();
    },
    prepare() {
      if (alive && !active) api?.prepare();
    },
    send(value: string, context: Context, emergencyText: string) {
      const text = value.trim();
      if (!text || active || waiting) return false;
      const job: Job = {
        ...context,
        text,
        requestId: newId(),
        accepted: false,
        moved: false,
      };
      touched = Date.now();
      const addQuestion = () => {
        push({
          mine: true,
          text,
          requestId: job.requestId,
          fresh: true,
          event: state.items.length
            ? languageSwitch(state.language, job.language)
            : undefined,
        });
        set({ language: job.language });
      };
      if (
        api &&
        evaluatePatientKnowledge(text, context.language, context.clinic)
          .isEmergencyAlert
      ) {
        addQuestion();
        setReply(job, { text: emergencyText, emergency: true, device: {} });
        last = null;
        return true;
      }
      if (api && text.length > MAX_MESSAGE) return false;
      addQuestion();
      answer(job);
      return true;
    },
    stop() {
      if (!active || !last) return;
      const job = last;
      abort();
      setReply(job, { state: "stopped", problem: undefined });
      finish();
    },
    retry(context: Context) {
      if (!last || active || waiting) return;
      touched = Date.now();
      const { requestId } = last;
      set({
        items: state.items.map((item, i) =>
          i > 0 && item.mine && item.requestId === requestId
            ? {
                ...item,
                event: languageSwitch(
                  item.event?.from ?? state.language,
                  context.language,
                ),
              }
            : item,
        ),
        language: context.language,
      });
      answer(Object.assign(last, context));
    },
    async accept() {
      const job = waiting;
      const version = state.config?.consentVersion;
      const turn = epoch;
      waiting = null;
      consented = true;
      set({ asking: false, declined: false });
      if (version) await saveConsent(version);
      if (job && turn === epoch && !active) void run(job);
    },
    decline() {
      const job = waiting;
      waiting = null;
      set({ asking: false, declined: true });
      if (job) void answerOnDevice(job, false);
    },
    askAgain() {
      if (!active) set({ asking: true });
    },
    newChat: reset,
    list: async () => (await api!.list()).conversations,
    async openConversation(id: string) {
      if (id === state.conversationId && state.items.length) return true;
      const turn = ++epoch;
      const page = await api!.messages(id);
      if (turn !== epoch) return false;
      reset();
      show(page, id);
      return true;
    },
    async loadOlder() {
      const id = state.conversationId;
      const first = state.items.find((item) => item.seq !== undefined)?.seq;
      if (!id || first === undefined || state.loadingOlder) return;
      const turn = epoch;
      set({ loadingOlder: true });
      try {
        const page = await api!.messages(id, first);
        if (turn !== epoch) return;
        merge(page.messages);
        set({ hasMore: page.hasMore });
      } catch {
      } finally {
        set({ loadingOlder: false });
      }
    },
    async remove(id?: string) {
      if (!id || id === state.conversationId) reset();
      await api!.remove(id);
    },
    async confirm(offerId: string) {
      const id = state.conversationId;
      if (!id || state.offers[offerId]?.state === "sending") return false;
      const mark = (offer: OfferState) =>
        set({ offers: { ...state.offers, [offerId]: offer } });
      mark({ state: "sending", detail: "" });
      try {
        const { status } = await api!.confirm(id, offerId);
        mark({ state: "done", detail: status });
        return alive;
      } catch (e) {
        mark({
          state: "failed",
          detail: e instanceof ChatError ? e.reason : "network",
        });
        return false;
      }
    },
    linkCall(id: string) {
      if (state.conversationId === id) return;
      if (state.conversationId) reset();
      else epoch++;
      set({ conversationId: id });
    },
    async syncCall(id: string) {
      const turn = ++epoch;
      touched = Date.now();
      for (const delay of CALL_SYNC_DELAYS) {
        await sleep(delay);
        if (turn !== epoch || state.conversationId !== id) return;
        try {
          const page = await api!.messages(id);
          if (turn !== epoch) return;
          if (!state.items.length) set({ hasMore: page.hasMore });
          set({ language: state.language ?? page.conversation.language });
          merge(page.messages);
        } catch {}
      }
    },
    now,
  };
}
export type Chat = ReturnType<typeof createChat>;
