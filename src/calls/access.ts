import { CloudError } from "../cloud-api";
import { callExitCodes, type CallExit, type CallExitCode } from "../call-types";
const refusals = [403, 404, 409, 410];
/** Every check uses a new sign-in token, so this many refused in a row means the sign-in is really gone. */
const SIGN_IN_TRIES = 3;
const kinds: Record<string, CallExit["kind"]> = {
  ended: "ended",
  completed: "ended",
  expired: "expired",
};
const signInRefused = (error: unknown) =>
  error instanceof CloudError && error.status === 401;
/** The server's own reason for refusing, or undefined when the check merely failed. A 401 may only be a token that got old on its way. */
export function refusal(error: unknown): CallExit | undefined {
  if (!(error instanceof CloudError) || !refusals.includes(error.status))
    return undefined;
  const { reason } = error as { reason?: string };
  return {
    kind: kinds[reason ?? ""] ?? "revoked",
    message: error.message,
    code: callExitCodes.includes(reason as CallExitCode)
      ? (reason as CallExitCode)
      : "refused",
  };
}
// A failed check is not a refusal: the server closes the room itself when access is revoked, and endsAt is the hard limit.
export function watchCallAccess(
  check: () => Promise<void>,
  endsAt: number,
  end: (exit: CallExit) => void,
) {
  let stopped = false,
    signInFailures = 0,
    next: ReturnType<typeof setTimeout> | undefined;
  const limit = setTimeout(
    () =>
      finish({
        kind: "expired",
        message: "The appointment time is over, so the call has ended.",
        code: "time",
      }),
    // A longer delay than this overflows and would fire at once.
    Math.min(endsAt - Date.now(), 2 ** 31 - 1),
  );
  function stop() {
    stopped = true;
    clearTimeout(next);
    clearTimeout(limit);
  }
  function finish(exit: CallExit) {
    if (stopped) return;
    stop();
    end(exit);
  }
  async function run() {
    try {
      await check();
      signInFailures = 0;
    } catch (error) {
      const refused = refusal(error);
      if (refused) finish(refused);
      signInFailures = signInRefused(error) ? signInFailures + 1 : 0;
      if (signInFailures >= SIGN_IN_TRIES)
        finish({
          kind: "revoked",
          message: (error as Error).message,
          code: "signin",
        });
    }
    if (!stopped)
      next = setTimeout(() => void run(), signInFailures ? 2000 : 15000);
  }
  void run();
  return stop;
}
