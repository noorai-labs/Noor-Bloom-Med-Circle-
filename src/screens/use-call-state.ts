import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { visitStart, type Visit } from "../clinic";
import type { CallState } from "../call-state";
import { CloudError } from "../cloud-api";
import { findProvider, toDisplayProvider } from "../provider-display";
import { useClinic, type CloudControls } from "../store";
import { useCareClock } from "../use-care-clock";
import {
  clockOffset,
  consultationStatus,
  isOnline,
  nextCheck,
} from "./consultation-status";

// The last answers from the server, so lists agree with the visit page without asking again.
const known = new Map<string, CallState>();
let offset = 0;
export function rememberCall(visitId: string, call: CallState) {
  known.set(visitId, call);
}
function knownCall(visit: Visit) {
  const call = known.get(visit.id);
  return call?.startsAt === visitStart(visit) ? call : undefined;
}
/** Video or audio only, as last chosen for each visit. */
export const joinChoice = new Map<string, boolean>();

let leaving: Promise<unknown> = Promise.resolve();
export function leaveCall(calls: CloudControls["calls"], visitId: string) {
  // The room is already closed, and the server drops people who are gone, so a failure needs no message.
  leaving = calls.leave(visitId).catch(() => {});
}
/** A leave that arrives after a quick rejoin would remove the new call. */
export const leaveSettled = () => leaving;

/** The shared status of visits in lists. It never asks the server. */
export function useVisitStatus() {
  const { state } = useClinic();
  const now = useCareClock().getTime() + offset;
  return (visit: Visit) =>
    consultationStatus(visit, now, knownCall(visit), state.joinWindow);
}

type Result = {
  key: string;
  at: number;
  call?: CallState;
  failed: boolean;
  /** Set when the server says this person may not see the call. */
  refused?: string;
};
/** Asks the server for the call's state while the screen is in front. */
export function useCallState(visit: Visit | undefined, on = true) {
  const { cloud, state } = useClinic();
  const client = useRef(cloud);
  useEffect(() => {
    client.current = cloud;
  }, [cloud]);
  const clock = useCareClock();
  const role = state.session?.role;
  const [result, setResult] = useState<Result>();
  const [ticket, setTicket] = useState(0);
  const asker = useRef<() => Promise<boolean | undefined>>(undefined);
  const refreshed = useRef("");
  const id = visit?.id ?? "",
    startsAt = visit ? visitStart(visit) : 0,
    status = visit?.status;
  const key = `${cloud?.spaceId} ${id} ${startsAt}`;
  const active =
    !!cloud &&
    !!visit &&
    isOnline(visit) &&
    (role === "Patient" || role === "Doctor") &&
    (status === "Confirmed" || status === "In Progress");
  const polling = active && on;
  useFocusEffect(
    useCallback(() => {
      if (!polling) return;
      let stopped = false,
        asking: Promise<boolean | undefined> | undefined,
        failures = 0,
        call: CallState | undefined,
        timer: ReturnType<typeof setTimeout>;
      async function ask() {
        clearTimeout(timer);
        if (stopped || AppState.currentState === "background") return;
        asking ??= request().finally(() => {
          asking = undefined;
        });
        return asking;
      }
      async function request() {
        let answered = true;
        const sentAt = Date.now();
        try {
          const answer = await client.current!.calls.state(id);
          if (stopped) return;
          call = answer;
          failures = 0;
          offset = clockOffset(answer.serverNow, sentAt, Date.now());
          rememberCall(id, answer);
          setResult({ key, at: Date.now() + offset, call, failed: false });
          // The visit itself changed on the server, so bring the rest of the app up to date once.
          const change = `${key} ${answer.startsAt} ${answer.visitStatus}`;
          if (
            (answer.startsAt !== startsAt || answer.visitStatus !== status) &&
            refreshed.current !== change
          ) {
            refreshed.current = change;
            void client.current!.refresh().catch(() => {});
          }
        } catch (error) {
          if (stopped) return;
          answered = false;
          failures++;
          const refused =
            error instanceof CloudError && [401, 403].includes(error.status)
              ? error.message
              : undefined;
          if (refused) call = undefined;
          setResult((last) => ({
            key,
            at: Date.now() + offset,
            call:
              refused || last?.key !== key ? undefined : (call ?? last.call),
            failed: true,
            refused,
          }));
        }
        timer = setTimeout(
          () => void ask(),
          nextCheck(Date.now() + offset, call, failures),
        );
        return answered;
      }
      asker.current = ask;
      void ask();
      const listener = AppState.addEventListener("change", (value) => {
        if (value === "active") void ask();
        else clearTimeout(timer);
      });
      return () => {
        stopped = true;
        clearTimeout(timer);
        listener.remove();
      };
      // A new ticket asks again at once.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [polling, id, key, startsAt, status, ticket]),
  );
  const current = result?.key === key ? result : undefined;
  return {
    call: current?.call,
    failed: !!current?.failed,
    refused: current?.refused,
    /** The server's clock, as of the last answer or minute. */
    now: Math.max(clock.getTime() + offset, current?.at ?? 0),
    offset,
    active,
    refresh: useCallback(() => setTicket((value) => value + 1), []),
    /** Asks now and settles with the answer: false when it failed, nothing when there is no call to ask about. */
    reload: useCallback(async () => asker.current?.(), []),
  };
}

/** Who the visit is with. Doctors' names come from the directory, which may not be loaded yet. */
export function usePeerName(visit: Visit | undefined) {
  const { state, cloud } = useClinic();
  const [, redraw] = useState(0);
  const doctor = state.session?.role === "Doctor";
  const providerId = visit?.providerId ?? "";
  const details = useRef(cloud?.providerDetails);
  useEffect(() => {
    details.current = cloud?.providerDetails;
  }, [cloud]);
  useEffect(() => {
    if (doctor || !providerId || !details.current || findProvider(providerId))
      return;
    let stopped = false;
    void details.current(providerId).then(
      (provider) => {
        toDisplayProvider(provider);
        if (!stopped) redraw((value) => value + 1);
      },
      () => {},
    );
    return () => {
      stopped = true;
    };
  }, [doctor, providerId]);
  if (doctor) return state.profile.name || "Your patient";
  return (
    findProvider(providerId)?.name ||
    visit?.providerName?.trim() ||
    "Your doctor"
  );
}
