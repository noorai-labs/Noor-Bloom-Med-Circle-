import { CloudError } from "../cloud-api";
const refusals = [401, 403, 404, 409, 410];
// A failed check is not a refusal: the server closes the room itself when access is revoked, and endsAt is the hard limit.
export function watchCallAccess(
  check: () => Promise<void>,
  endsAt: number,
  end: (message: string) => void,
) {
  let stopped = false,
    next: ReturnType<typeof setTimeout> | undefined;
  const limit = setTimeout(
    () => finish("The appointment time is over, so the call has ended."),
    endsAt - Date.now(),
  );
  function stop() {
    stopped = true;
    clearTimeout(next);
    clearTimeout(limit);
  }
  function finish(message: string) {
    if (stopped) return;
    stop();
    end(message);
  }
  async function run() {
    try {
      await check();
    } catch (error) {
      if (error instanceof CloudError && refusals.includes(error.status))
        finish(error.message);
    }
    if (!stopped) next = setTimeout(() => void run(), 15000);
  }
  void run();
  return stop;
}
