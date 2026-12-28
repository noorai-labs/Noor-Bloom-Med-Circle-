import type { CallState, CallStatus } from "./call-state";
import type { CallCredentials } from "./call-types";
/** The joins made from this screen or tab, by visit. */
export type JoinIds = Map<string, number | undefined>;
type Send = <T>(visitId: string, operation: string, body?: object) => Promise<T>;

export function callClient(send: Send, joinIds: JoinIds) {
  return {
    join: async (visitId: string) => {
      const joined = await send<CallCredentials & { joinId?: number }>(visitId, "join", {});
      joinIds.set(visitId, joined.joinId);
      return joined;
    },
    state: (visitId: string) => send<CallState>(visitId, "state"),
    status: (visitId: string) => send<CallStatus>(visitId, "status"),
    /** Names the join it ends, so it cannot remove a newer one or another tab's. */
    leave: async (visitId: string) => {
      if (joinIds.has(visitId)) await send(visitId, "leave", { joinId: joinIds.get(visitId) });
    },
    end: async (visitId: string) => {
      await send(visitId, "end", {});
    },
  };
}
