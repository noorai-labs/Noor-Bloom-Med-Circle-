// React state for a hands-free Bloom call, including resume after a dropped network.
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { LiveError, endLiveSession, requestLiveSession } from "./api";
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

// Allowlist: the worker sends a destination key, never a raw route.
export const LIVE_DESTINATIONS: Record<string, string> = {
  home: "/(tabs)",
  appointments: "/(tabs)/appointments",
  medicines: "/medicines",
  records: "/(tabs)/records",
  discover: "/discover",
  profile: "/(tabs)/profile",
  support: "/support",
};

const RESUME_WINDOW_MS = 120_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How long to wait before retrying a resume, or null to give up.
 * 409: the old worker still holds the lease, wait. 410 and other 4xx: stop. */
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
  /** The caller asked Bloom to switch language mid-call. */
  onLanguage?: (language: string) => void;
  /** Live voice cannot continue: switch to text. */
  onFallback: (reason: string) => void;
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
  const [level, setLevel] = useState({ mic: 0, bloom: 0 });
  const [notice, setNotice] = useState("");
  const [muted, setMuted] = useState(false);

  const callRef = useRef<LiveCall | null>(null);
  const session = useRef<{
    id: string;
    consent: string;
    droppedAt: number;
  } | null>(null);
  const userEnded = useRef(false);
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
      case "language":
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
    async (consent: string, resumeId?: string) => {
      const o = optsRef.current;
      if (!o.getToken)
        throw new LiveError("Sign in to use live voice.", 401, {
          fallback: "text",
        });
      const a = await requestLiveSession(await o.getToken(), {
        space: o.space,
        language: o.language,
        consentVersion: consent,
        sessionId: resumeId,
      });
      if (userEnded.current) return;
      session.current = { id: a.sessionId, consent, droppedAt: 0 };
      const call = new LiveCall(a, {
        onEvent,
        onLevel: (mic, bloom) => setLevel({ mic, bloom }),
        onClosed: (reason, resumable) => {
          if (callRef.current !== call) return;
          callRef.current = null;
          if (userEnded.current) return;
          if (resumable && session.current) void resumeRef.current();
          else {
            setStatus("ended");
            if (reason === "budget" || reason === "lease_lost")
              o.onFallback(reason);
          }
        },
      });
      callRef.current = call;
      await call.connect();
    },
    [onEvent],
  );

  // Resume the same session on any worker within the window. 409: still owned, wait.
  // 410: cannot resume, offer a fresh conversation.
  const resume = useCallback(async () => {
    const s = session.current;
    if (!s) return;
    s.droppedAt ||= Date.now();
    setStatus("reconnecting");
    while (!userEnded.current && Date.now() - s.droppedAt < RESUME_WINDOW_MS) {
      try {
        await connect(s.consent, s.id);
        return;
      } catch (e) {
        const delay = resumeDelay(e);
        if (delay === null) break;
        await wait(delay);
      }
    }
    if (!userEnded.current) {
      session.current = null;
      setStatus("ended");
      setNotice("The call dropped. Tap Start to begin a new conversation.");
    }
  }, [connect]);
  useEffect(() => {
    resumeRef.current = resume;
  }, [resume]);

  const start = useCallback(
    async (consentVersion: string) => {
      userEnded.current = false;
      session.current = null;
      setTurns([]);
      setInterim("");
      setOffer(null);
      setBooking(null);
      setNotice("");
      setMuted(false);
      setStatus("connecting");
      try {
        await connect(consentVersion);
        return true;
      } catch (e) {
        callRef.current?.close("setup_failed");
        callRef.current = null;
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
    userEnded.current = true;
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

  // Tell the worker the offer card is visible, after it has rendered.
  useEffect(() => {
    if (offer)
      callRef.current?.send({ type: "offer_shown", offerId: offer.id });
  }, [offer]);

  // Backgrounding stops media and ends the call; unmount does too.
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
    level,
    notice,
    muted,
    active: status !== "idle" && status !== "ended" && status !== "unavailable",
    start,
    end,
    mute: (on: boolean) => {
      setMuted(on);
      callRef.current?.setMuted(on);
    },
    sendText: (text: string) => callRef.current?.send({ type: "text", text }),
    interrupt: () => callRef.current?.send({ type: "interrupt" }),
  };
}
