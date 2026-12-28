import type { CallState, CallStatus } from "./call-state";
import type { CallCredentials } from "./call-types";
/** The joins made from this screen or tab, by visit. */
export type JoinIds = Map<string, number | undefined>;
type Send = <T>(visitId: string, operation: string, body?: object) => Promise<T>;

const reasons = new Map<string, string>();
const renewals = new Map<string, Promise<unknown>>();

export function callClient(send: Send, joinIds: JoinIds) {
  async function enter(visitId: string) {
    const joined = await send<CallCredentials & { joinId?: number }>(visitId, "join", {});
    joinIds.set(visitId, joined.joinId);
    return joined;
  }
  return {
    join: async (visitId: string) => {
      const joined = await enter(visitId);
      reasons.delete(visitId);
      return {
        ...joined,
        renew: () => {
          const next = enter(visitId);
          renewals.set(visitId, next.catch(() => {}));
          return next;
        },
        closing: (reason: string) => void reasons.set(visitId, reason),
      };
    },
    state: (visitId: string) => send<CallState>(visitId, "state"),
    status: (visitId: string) => send<CallStatus>(visitId, "status"),
    /** Names the join it ends, so it cannot remove a newer one or another tab's. */
    leave: async (visitId: string) => {
      const reason = reasons.get(visitId);
      reasons.delete(visitId);
      // A renewed join that lands after the leave would keep this person in the call.
      await renewals.get(visitId);
      renewals.delete(visitId);
      if (joinIds.has(visitId)) await send(visitId, "leave", { joinId: joinIds.get(visitId), reason });
    },
    end: async (visitId: string) => {
      await send(visitId, "end", {});
    },
  };
}
