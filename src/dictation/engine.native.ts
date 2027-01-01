import { requireOptionalNativeModule, type NativeModule } from "expo";
import {
  DictationError,
  type DictationProblem,
  type Engine,
} from "./dictation";
import { VAD, type PackFile } from "./packs";

declare class DictationModule extends NativeModule<{
  onProgress: (event: { done: number }) => void;
  onSpeech: (event: { json: string }) => void;
  onProblem: (event: { reason: DictationProblem }) => void;
  onLevel: (event: { level: number }) => void;
}> {
  readonly available: boolean;
  missing(files: PackFile[]): Promise<string[]>;
  download(file: PackFile): Promise<void>;
  cancelDownload(): void;
  start(model: PackFile, vad: PackFile, language: string): Promise<void>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
}
// `available` is false when the build has no speech engine.
const native = requireOptionalNativeModule<DictationModule>("Dictation");

const PROBLEMS = ["network", "storage", "mic", "device", "failed"] as const;
const named = (e: unknown): never => {
  const code = (e as { code?: string } | null)?.code;
  throw new DictationError(PROBLEMS.find((p) => p === code) ?? "failed");
};

let subscriptions: { remove(): void }[] = [];
function unsubscribe() {
  subscriptions.forEach((s) => s.remove());
  subscriptions = [];
}

export const engine: Engine = {
  available: async () => !!native?.available,
  async missing(files) {
    const names = await native!.missing(files).catch(named);
    return files.filter((f) => names.includes(f.name));
  },
  async download(files, onProgress, signal) {
    let before = 0;
    const listener = native!.addListener("onProgress", ({ done }) =>
      onProgress(before + done),
    );
    signal.addEventListener("abort", () => native!.cancelDownload());
    try {
      for (const file of files) {
        if (signal.aborted) return;
        await native!.download(file).catch(named);
        before += file.bytes;
      }
    } finally {
      listener.remove();
    }
  },
  async start(model, language, onEvents, onError, onLevel) {
    unsubscribe();
    subscriptions = [
      native!.addListener("onSpeech", ({ json }) => onEvents(JSON.parse(json))),
      native!.addListener("onProblem", ({ reason }) => onError(reason)),
      native!.addListener("onLevel", ({ level }) => onLevel(level)),
    ];
    await native!.start(model, VAD, language).catch(named);
  },
  async stop() {
    await native!.stop().catch(named);
    unsubscribe();
  },
  async cancel() {
    unsubscribe();
    await native?.cancel();
  },
};
