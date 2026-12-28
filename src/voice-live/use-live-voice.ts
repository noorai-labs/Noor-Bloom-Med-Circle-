import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  LiveError,
  endLiveSession,
  requestLiveSession,
  stopSavingText,
} from "./api";
import { LiveCall, type LiveEvent } from "./live-call";

export type LiveStatus =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "muted"
  | "reconnecting"
  | "interrupted"
  | "unavailable"
  | "ended";

export type LiveTurn = { key: string; role: "caller" | "bloom"; text: string };
export type LiveOffer = { id: string; [field: string]: unknown };

export const LIVE_DESTINATIONS: Record<string, string> = {
  home: "/(tabs)",
  appointments: "/(tabs)/appointments",
  medicines: "/medicines",
  records: "/(tabs)/records",
  discover: "/discover",
  profile: "/(tabs)/profile",
  support: "/support",
};

export const RESUME_WINDOW_MS = 120_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function resumeDelay(e: unknown): number | null {
  if (e instanceof LiveError && e.status === 410) return null;
  if (e instanceof LiveError && e.status < 500 && e.status !== 409) return null;
  const retry = e instanceof LiveError ? Number(e.body.retryAfterMs) : NaN;
  return Number.isFinite(retry) ? Math.max(500, retry) : 2000;
}

type Options = {
  getToken?: () => Promise<string>;
  space: string;
  language: string;
  onNavigate: (route: string) => void;
  onSos: () => void;
  onLevel: (mic: number, bloom: number) => void;
  onLanguage?: (language: string) => void;
  onCallFinished: () => void;
  onFallback: (reason: string) => void;
  conversationId?: string | null;
  onConversation?: (id: string) => void;
};

export function useLiveVoice(opts: Options) {
  const [status, setStatus] = useState<LiveStatus>("idle");
  const [turns, setTurns] = useState<LiveTurn[]>([]);
  const [interim, setInterim] = useState("");
  const [offer, setOffer] = useState<LiveOffer | null>(null);
  const [booking, setBooking] = useState<{
    status: string;
    operationId: string;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [muted, setMuted] = useState(false);
  const [savingText, setSavingText] = useState(false);

  const callRef = useRef<LiveCall | null>(null);
  const canSwitchLanguage = useRef(false);
  const session = useRef<{
    id: string;
    consent: string;
    originalLanguage: string;
    droppedAt: number;
  } | null>(null);
  const generation = useRef(0);
  const mutedRef = useRef(false);
  const resumeRef = useRef<() => Promise<void>>(async () => {});
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  const onEvent = useCallback((ev: LiveEvent) => {
    const o = optsRef.current;
    switch (ev.type) {
      case "state":
        if (typeof ev.state === "string") setStatus(ev.state as LiveStatus);
        break;
      case "transcript":
        if (ev.final) {
          setInterim("");
          setTurns((t) => [
            ...t,
            { key: "c" + t.length, role: "caller", text: String(ev.text) },
          ]);
        } else setInterim(String(ev.text ?? ""));
        break;
      case "segment":
        setTurns((t) => {
          const key = "b" + ev.turn;
          const last = t[t.length - 1];
          if (last?.key === key)
            return [
              ...t.slice(0, -1),
              { ...last, text: last.text + " " + String(ev.text) },
            ];
          return [...t, { key, role: "bloom", text: String(ev.text) }];
        });
        break;
      case "stop":
        setStatus("interrupted");
        break;
      case "offer":
        setBooking(null);
        setOffer({ ...(ev.offer as object), id: String(ev.offerId) });
        break;
      case "offer_cleared":
        setOffer(null);
        break;
      case "booking":
        setOffer(null);
        setBooking({
          status: String(ev.status),
          operationId: String(ev.operationId),
        });
        break;
      case "navigate": {
        const route = LIVE_DESTINATIONS[String(ev.destination)];
        if (route) o.onNavigate(route);
        break;
      }
      case "sos":
        o.onSos();
        break;
      case "capabilities":
        canSwitchLanguage.current = ev.languageSwitch === true;
        break;
      case "language_unavailable":
        setNotice("That language is unavailable for this call.");
        o.onLanguage?.(String(ev.language));
        break;
      case "language":
        setNotice("");
        o.onLanguage?.(String(ev.language));
        break;
      case "fallback":
        o.onFallback(String(ev.reason ?? "unavailable"));
        break;
      case "resumed":
        if (ev.fresh)
          setNotice("The call reconnected, but earlier context was lost.");
        break;
    }
  }, []);

  const connect = useCallback(
    async (
      consent: string,
      language: string,
      resumeId?: string,
      textConsent?: string,
      voice?: string,
    ) => {
      const attempt = generation.current;
      const o = optsRef.current;
      if (!o.getToken)
        throw new LiveError("Sign in to use live voice.", 401, {
          fallback: "text",
        });
      const token = await o.getToken();
      if (generation.current !== attempt) return;
      const input = {
        space: o.space,
        language,
        consentVersion: consent,
        sessionId: resumeId,
        voice,
      };
      const conversationId = o.conversationId ?? undefined;
      const a = await requestLiveSession(
        token,
        textConsent
          ? {
              ...input,
              saveText: { consentVersion: textConsent, conversationId },
            }
          : input,
      ).catch((e) => {
        if (!textConsent || !(e instanceof LiveError)) throw e;
        if (e.status === 412 && e.body.reason === "text_consent")
          return requestLiveSession(token, input);
        if (conversationId && (e.status === 404 || e.status === 409))
          return requestLiveSession(token, {
            ...input,
            saveText: { consentVersion: textConsent },
          });
        throw e;
      });
      if (generation.current !== attempt) {
        void endLiveSession(token, a.sessionId).catch(() => {});
        return;
      }
      session.current = {
        id: a.sessionId,
        originalLanguage: language,
        consent,
        droppedAt: session.current?.droppedAt ?? 0,
      };
      setSavingText(!!a.conversationId);
      if (a.conversationId) o.onConversation?.(a.conversationId);
      canSwitchLanguage.current = false;
      const call = new LiveCall(a, {
        onReady: () => {
          if (callRef.current !== call) return;
          if (session.current) session.current.droppedAt = 0;
          if (mutedRef.current) call.setMuted(true);
          setStatus((state) =>
            state === "connecting" || state === "reconnecting"
              ? mutedRef.current
                ? "muted"
                : "listening"
              : state,
          );
        },
        onEvent,
        onLevel: (mic, bloom) => optsRef.current.onLevel(mic, bloom),
        onClosed: (reason, resumable) => {
          if (callRef.current !== call) return;
          callRef.current = null;
          optsRef.current.onLevel(0, 0);
          if (generation.current !== attempt) return;
          if (resumable && session.current) void resumeRef.current();
          else {
            setStatus("ended");
            if (["caller_ended", "idle", "max_duration", "ended"].includes(reason))
              optsRef.current.onCallFinished();
            if (reason === "budget" || reason === "lease_lost")
              o.onFallback(reason);
          }
        },
      });
      callRef.current = call;
      try {
        await call.connect(mutedRef.current);
      } catch (error) {
        if (callRef.current === call) callRef.current = null;
        call.close("setup_failed");
        throw error;
      }
    },
    [onEvent],
  );

  const resume = useCallback(async () => {
    const attempt = generation.current;
    const s = session.current;
    if (!s) return;
    s.droppedAt ||= Date.now();
    setStatus("reconnecting");
    while (
      attempt === generation.current &&
      Date.now() - s.droppedAt < RESUME_WINDOW_MS
    ) {
      try {
        await connect(s.consent, s.originalLanguage, s.id);
        return;
      } catch (e) {
        const delay = resumeDelay(e);
        if (delay === null) break;
        await wait(delay);
      }
    }
    if (attempt === generation.current) {
      session.current = null;
      setStatus("ended");
      setNotice("The call dropped. Tap Start to begin a new conversation.");
    }
  }, [connect]);
  useEffect(() => {
    resumeRef.current = resume;
  }, [resume]);

  const start = useCallback(
    async (
      consentVersion: string,
      language = optsRef.current.language,
      textConsent?: string,
      voice?: string,
    ) => {
      const attempt = ++generation.current;
      session.current = null;
      setTurns([]);
      setInterim("");
      setOffer(null);
      setBooking(null);
      setNotice("");
      setMuted(false);
      setSavingText(false);
      mutedRef.current = false;
      setStatus("connecting");
      try {
        await connect(consentVersion, language, undefined, textConsent, voice);
        return generation.current === attempt;
      } catch (e) {
        if (generation.current !== attempt) return false;
        setStatus("unavailable");
        const fallback =
          e instanceof LiveError ? String(e.body.fallback ?? "") : "";
        setNotice(
          e instanceof Error ? e.message : "Live voice is unavailable.",
        );
        optsRef.current.onFallback(fallback || "unavailable");
        return false;
      }
    },
    [connect],
  );

  const end = useCallback(() => {
    generation.current++;
    const id = session.current?.id;
    session.current = null;
    callRef.current?.close("user_end");
    callRef.current = null;
    setStatus((s) => (s === "idle" ? s : "ended"));
    const getToken = optsRef.current.getToken;
    if (id && getToken)
      void getToken()
        .then((t) => endLiveSession(t, id))
        .catch(() => {});
  }, []);

  const stopSaving = useCallback(async () => {
    const id = session.current?.id;
    const getToken = optsRef.current.getToken;
    if (!id || !getToken) return false;
    try {
      await stopSavingText(await getToken(), id);
      if (session.current?.id === id) setSavingText(false);
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (offer)
      callRef.current?.send({ type: "offer_shown", offerId: offer.id });
  }, [offer]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "background" && callRef.current) end();
    });
    return () => {
      sub.remove();
      if (callRef.current || session.current) end();
    };
  }, [end]);

  return {
    status,
    turns,
    interim,
    offer,
    booking,
    notice,
    muted,
    savingText,
    stopSaving,
    active: status !== "idle" && status !== "ended" && status !== "unavailable",
    start,
    end,
    mute: (on: boolean) => {
      mutedRef.current = on;
      setMuted(on);
      callRef.current?.setMuted(on);
    },
    sendText: (text: string) => callRef.current?.send({ type: "text", text }),
    switchLanguage: (language: string) =>
      canSwitchLanguage.current && callRef.current?.send({ type: "language", language }),
    interrupt: () => callRef.current?.send({ type: "interrupt" }),
  };
}
