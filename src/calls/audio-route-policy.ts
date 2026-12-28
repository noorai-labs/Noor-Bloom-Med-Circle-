import type { AudioOutput, AudioRoute, AudioRouteState } from "./audio-route";

/** What the platform reports. `reset` means the system dropped our choice of route. */
export type RouteSnapshot = AudioRouteState & {
  reset?: boolean;
  interrupted?: boolean;
};
export type RouteDriver = {
  /** The output to use when the person has not chosen one. `newest` is the headset plugged in last. */
  pick(outputs: AudioOutput[], newest: string | null): string | null;
  apply(id: string): Promise<RouteSnapshot>;
  read(): Promise<RouteSnapshot>;
  stop(): Promise<void>;
};

const CONFIRM_MS = 3000;
const RETRY_MS = 1000;
const RETRIES = 3;

const isHeadset = (output: AudioOutput) =>
  output.kind === "wired" || output.kind === "bluetooth";

/** Speaker, Bluetooth or a wired headset, rather than the earpiece or whatever the system uses. */
export const isSwitchedOutput = (output?: AudioOutput) =>
  output?.kind === "speaker" || (!!output && isHeadset(output));

export function defaultOutput(
  outputs: AudioOutput[],
  newest: string | null,
  video: boolean,
): string | null {
  const kind = (wanted: AudioOutput["kind"]) =>
    outputs.find((output) => output.kind === wanted);
  const output =
    outputs.find((item) => item.id === newest) ??
    kind("wired") ??
    kind("bluetooth") ??
    // CarPlay, AirPlay: the system moved the call there, so leave it.
    kind("default") ??
    (video ? kind("speaker") : kind("earpiece")) ??
    kind("speaker") ??
    outputs[0];
  return output?.id ?? null;
}

export function createAudioRoute(
  driver: RouteDriver,
  first: RouteSnapshot,
): { route: AudioRoute; update(next: RouteSnapshot): void } {
  const listeners = new Set<(state: AudioRouteState) => void>();
  let state: AudioRouteState = {
    outputs: [],
    activeId: null,
    canSelect: false,
  };
  let chosen: string | null = null;
  let newest: string | null = null;
  let interrupted = false;
  let stopped: Promise<void> | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let pending: { id: string; settle(error?: Error): void } | null = null;

  const has = (id: string | null) =>
    state.outputs.some((output) => output.id === id);

  function enforce(attempt = 1) {
    clearTimeout(retry);
    const wanted = chosen ?? driver.pick(state.outputs, newest);
    if (stopped || interrupted || !state.canSelect) return;
    if (!wanted || wanted === state.activeId) return;
    // The platform can refuse while the call audio is still starting.
    void driver.apply(wanted).then(update, () => {});
    if (attempt < RETRIES)
      retry = setTimeout(() => enforce(attempt + 1), RETRY_MS);
  }

  function update(next: RouteSnapshot) {
    if (stopped) return;
    const before = state;
    const resumed = interrupted && !next.interrupted;
    interrupted = !!next.interrupted;
    const added = next.outputs.filter(
      (output) => !before.outputs.some((old) => old.id === output.id),
    );
    const changed =
      added.length > 0 || before.outputs.length !== next.outputs.length;
    const activeId = next.outputs.some((output) => output.id === next.activeId)
      ? next.activeId
      : null;
    if (
      JSON.stringify([next.outputs, activeId, next.canSelect]) !==
      JSON.stringify([before.outputs, before.activeId, before.canSelect])
    ) {
      state = { outputs: next.outputs, activeId, canSelect: next.canSelect };
    }
    // Headsets that were already connected when the call began are not "new".
    const plugged = before.outputs.length ? added.find(isHeadset) : undefined;
    newest = plugged?.id ?? (has(newest) ? newest : null);
    if (!has(chosen)) chosen = null;
    if (pending && !has(pending.id))
      pending.settle(new Error("That audio device was disconnected."));
    else if (pending?.id === activeId) pending.settle();
    // Connecting a headset is the newer choice, so it replaces an earlier one.
    if (plugged) {
      pending?.settle(new Error("A headset was connected."));
      chosen = null;
    }
    if (state !== before) listeners.forEach((listener) => listener(state));
    // A route that moves on its own (Control Center, a failed headset) is shown, not fought.
    const ready = state.canSelect && !before.canSelect;
    if (changed || ready || resumed || next.reset) enforce();
  }

  async function select(id: string) {
    if (stopped) throw new Error("The call has ended.");
    if (!state.canSelect || !has(id))
      throw new Error("That audio output is not available.");
    pending?.settle(new Error("Another audio output was chosen."));
    clearTimeout(retry);
    const fallback = chosen ?? state.activeId;
    const previous = chosen;
    const headset = newest;
    chosen = id;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        void driver
          .read()
          .then(update, () => {})
          .then(() =>
            attempt.settle(new Error("The audio output did not change.")),
          );
      }, CONFIRM_MS);
      const attempt = {
        id,
        settle(error?: Error) {
          if (pending !== attempt) return;
          pending = null;
          clearTimeout(timer);
          if (!error) return resolve();
          if (chosen === id) chosen = has(previous) ? previous : null;
          reject(error);
        },
      };
      pending = attempt;
      driver
        .apply(id)
        .then(update, (error: unknown) =>
          attempt.settle(
            error instanceof Error ? error : new Error(String(error)),
          ),
        );
    }).catch((error: unknown) => {
      // Cancel the request, or a slow headset could take over long after we reported failure.
      const back = newest === headset ? fallback : newest;
      if (!stopped && !pending && back && has(back))
        void driver.apply(back).then(update, () => {});
      throw error;
    });
  }

  update(first);
  return {
    update,
    route: {
      state: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      select,
      stop() {
        if (!stopped) {
          clearTimeout(retry);
          listeners.clear();
          // Assigned before settling, so nothing below can apply a route again.
          stopped = driver.stop();
          pending?.settle(new Error("The call has ended."));
        }
        return stopped;
      },
    },
  };
}
