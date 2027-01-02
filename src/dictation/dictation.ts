import {
  ALL_MODELS,
  languageOf,
  VAD,
  type DictationLanguage,
  type PackFile,
} from "./packs";

export type DictationProblem =
  "network" | "storage" | "mic" | "device" | "failed";
export class DictationError extends Error {
  constructor(readonly reason: DictationProblem) {
    super("Dictation: " + reason);
  }
}

type Word = { text: string; join?: boolean };
export type SpeechEvent =
  | { type: "commit"; words: Word[] }
  | { type: "partial"; open: Word[]; tail: Word[] }
  | { type: "eou" };

export type Engine = {
  available(): Promise<boolean>;
  /** The files that still have to be downloaded. */
  missing(files: PackFile[]): Promise<PackFile[]>;
  /** Resumes a partial download, and keeps a file only if its hash matches. */
  download(
    files: PackFile[],
    onProgress: (done: number) => void,
    signal: AbortSignal,
  ): Promise<void>;
  start(
    model: PackFile,
    language: DictationLanguage,
    onEvents: (events: SpeechEvent[]) => void,
    onError: (reason: DictationProblem) => void,
    onLevel: (rms: number) => void,
  ): Promise<void>;
  /** Releases the microphone, then resolves after the last words. */
  stop(): Promise<void>;
  /** Releases the microphone and the loaded model. Drops words still in work. */
  cancel(): Promise<void>;
};

export type DictationState =
  | { phase: "idle" | "starting" | "listening" | "finishing" | "ready" }
  | { phase: "downloading"; done: number; total: number }
  | { phase: "error"; reason: DictationProblem };

type Fetching = {
  model: string;
  control: AbortController;
  done: number;
  total: number;
  finished: Promise<void>;
};

/** Turns speech events into the whole text of the message box. */
export function transcript(typed: string) {
  const final: Word[] = [];
  let open: Word[] = [];
  const lead = typed && !/\s$/.test(typed) ? typed + " " : typed;
  return (events: SpeechEvent[]) => {
    for (const e of events) {
      if (e.type === "commit") {
        final.push(...e.words);
        open = [];
      } else if (e.type === "partial") open = [...e.open, ...e.tail];
    }
    const spoken = [...final, ...open]
      .map((w, i) => (i && !w.join ? " " : "") + w.text)
      .join("");
    return spoken ? lead + spoken : typed;
  };
}

export type Dictation = ReturnType<typeof createDictation>;

export function createDictation(
  engine: Engine,
  allowMicrophone: () => Promise<boolean>,
  onLevel: (rms: number) => void = () => {},
) {
  let state: DictationState = { phase: "idle" };
  const listeners = new Set<() => void>();
  // Every start and cancel gets a number. Work from an older one is ignored.
  let run = 0;
  let fetching: Fetching | null = null;
  // Only the newest background round goes on.
  let round = 0;
  let opening: Promise<void> = Promise.resolve();
  let releasing: Promise<void> = Promise.resolve();
  let asking = false;
  let active = true;
  let wake = () => {};

  function set(next: DictationState) {
    state = next;
    listeners.forEach((l) => l());
  }
  function fail(id: number, error: unknown) {
    if (id !== run) return;
    void cancel();
    set({
      phase: "error",
      reason: error instanceof DictationError ? error.reason : "failed",
    });
  }

  function cancel() {
    run++;
    wake();
    onLevel(0);
    if (state.phase !== "idle") set({ phase: "idle" });
    // A microphone that is still opening is released as soon as it has opened.
    const opened = opening.catch(() => {});
    releasing = releasing
      .then(() => opened)
      .then(() => engine.cancel())
      .catch(() => {});
    return releasing;
  }

  async function start(
    language: DictationLanguage,
    typed: string,
    onText: (text: string) => void,
  ) {
    const id = ++run;
    set({ phase: "starting" });
    try {
      await releasing;
      if (!(await engine.available())) throw new DictationError("device");
      const { model } = languageOf(language);
      const missing = await engine.missing([VAD, model]);
      if (id !== run) return;
      if (missing.length) {
        // The language in use goes before the others.
        round++;
        const job = fetchPack(model, missing);
        set({ phase: "downloading", done: job.done, total: job.total });
        await job.finished;
        void prepare(language);
        // It may have taken a while, so the microphone waits for another tap.
        if (id === run) set({ phase: "ready" });
        return;
      }
      asking = true;
      const allowed = await allowMicrophone().finally(() => (asking = false));
      if (!allowed) throw new DictationError("mic");
      // The permission dialog can count as leaving the app.
      if (id === run && !active)
        await new Promise<void>((resolve) => (wake = resolve));
      if (id !== run) return;
      const hear = transcript(typed);
      opening = engine.start(
        model,
        language,
        (events) => {
          if (id === run) onText(hear(events));
        },
        (reason) => fail(id, new DictationError(reason)),
        (rms) => id === run && state.phase !== "finishing" && onLevel(rms),
      );
      await opening;
      if (id === run) set({ phase: "listening" });
    } catch (e) {
      fail(id, e);
    }
  }

  async function stop() {
    const id = run;
    set({ phase: "finishing" });
    onLevel(0);
    try {
      await engine.stop();
      if (id === run) set({ phase: "idle" });
    } catch (e) {
      fail(id, e);
    }
  }

  // One download at a time. It goes on in the background until it is done or another language is wanted.
  function fetchPack(model: PackFile, files: PackFile[]) {
    if (fetching?.model === model.name) return fetching;
    const before = fetching;
    before?.control.abort();
    const control = new AbortController();
    const job: Fetching = {
      model: model.name,
      control,
      done: 0,
      total: files.reduce((n, f) => n + f.bytes, 0),
      finished: (before?.finished ?? Promise.resolve())
        .catch(() => {})
        .then(() => {
          if (control.signal.aborted) throw new DictationError("failed");
          return engine.download(
            files,
            (done) => {
              job.done = done;
              if (fetching === job && state.phase === "downloading")
                set({ phase: "downloading", done, total: job.total });
            },
            control.signal,
          );
        })
        .finally(() => {
          if (fetching === job) fetching = null;
        }),
    };
    return (fetching = job);
  }

  /** Gets the files of every language without showing anything, this one first, so that changing it needs no wait. */
  async function prepare(language: DictationLanguage) {
    const id = ++round;
    try {
      await releasing;
      if (!(await engine.available())) return;
      for (const model of new Set([
        languageOf(language).model,
        ...ALL_MODELS,
      ])) {
        const files = await engine.missing([VAD, model]);
        if (id !== round) return;
        if (files.length) await fetchPack(model, files).finished;
      }
    } catch {}
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start,
    stop,
    prepare,
    cancel,
    /** Leaving the app stops the microphone. A download goes on. */
    setActive(next: boolean) {
      active = next;
      if (next) wake();
      else if (usesMic(state) && !asking) void cancel();
    },
  };
}

export const usesMic = ({ phase }: DictationState) =>
  phase === "starting" || phase === "listening" || phase === "finishing";
