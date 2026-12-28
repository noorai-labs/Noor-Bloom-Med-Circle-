import { CloudError } from "../cloud-api";
import type { CallExit } from "../call-types";
const refusals = [401, 403, 404, 409, 410];
const kinds: Record<string, CallExit["kind"]> = {
  ended: "ended",
  completed: "ended",
  expired: "expired",
};
/** The server's own reason for refusing, or undefined when the check merely failed. */
export function refusal(error: unknown): CallExit | undefined {
  if (!(error instanceof CloudError) || !refusals.includes(error.status))
    return undefined;
  const { reason } = error as { reason?: string };
  return { kind: kinds[reason ?? ""] ?? "revoked", message: error.message };
}
// A failed check is not a refusal: the server closes the room itself when access is revoked, and endsAt is the hard limit.
export function watchCallAccess(
  check: () => Promise<void>,
  endsAt: number,
  end: (message: string, kind: CallExit["kind"]) => void,
) {
  let stopped = false,
    next: ReturnType<typeof setTimeout> | undefined;
  const limit = setTimeout(
    () =>
      finish("The appointment time is over, so the call has ended.", "expired"),
    // A longer delay than this overflows and would fire at once.
    Math.min(endsAt - Date.now(), 2 ** 31 - 1),
  );
  function stop() {
    stopped = true;
    clearTimeout(next);
    clearTimeout(limit);
  }
  function finish(message: string, kind: CallExit["kind"]) {
    if (stopped) return;
    stop();
    end(message, kind);
  }
  async function run() {
    try {
      await check();
    } catch (error) {
      const refused = refusal(error);
      if (refused) finish(refused.message, refused.kind);
    }
    if (!stopped) next = setTimeout(() => void run(), 15000);
  }
  void run();
  return stop;
}
