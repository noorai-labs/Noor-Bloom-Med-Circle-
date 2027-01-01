import { getMicrophone } from "../voice-live/media";
import { DictationError, type Engine, type SpeechEvent } from "./dictation";
import { VAD } from "./packs";

type Ask = <T>(type: string, payload?: object) => Promise<T>;

/** One worker thread. It starts with the first question and can start again after close(). */
function workerThread(onMessage: (data: any) => void) {
  let worker: Worker | null = null;
  let lastId = 0;
  const waiting = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >();
  function close() {
    worker?.terminate();
    worker = null;
    const requests = [...waiting.values()];
    waiting.clear();
    requests.forEach((r) => r.reject(new DictationError("failed")));
  }
  const ask: Ask = (type, payload = {}) => {
    if (!worker) {
      worker = new Worker("/tinyasr/worker.js");
      worker.onmessage = ({ data }) => {
        if (data.id === undefined) return onMessage(data);
        const request = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.reason) request?.reject(new DictationError(data.reason));
        else request?.resolve(data.value);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        close();
      };
    }
    return new Promise((resolve, reject) => {
      waiting.set(++lastId, { resolve, reject });
      worker!.postMessage({ id: lastId, type, ...payload });
    });
  };
  return { ask, close };
}

// Audio goes from the microphone to the speech worker and nowhere else.
let mic: { stream: MediaStream; context: AudioContext } | null = null;
let onProgress = (_done: number) => {};
let onEvents = (_events: SpeechEvent[]) => {};
// Apart, so that downloads go on while speech starts and stops.
const files = workerThread(({ progress }) => onProgress(progress));
const speech = workerThread(({ events }) => onEvents(events));

function closeMic() {
  mic?.stream.getTracks().forEach((t) => t.stop());
  void mic?.context.close();
  mic = null;
}

export const engine: Engine = {
  available: async () =>
    window.isSecureContext &&
    !!navigator.mediaDevices?.getUserMedia &&
    !!navigator.storage?.getDirectory &&
    typeof AudioWorkletNode !== "undefined" &&
    typeof DecompressionStream !== "undefined" &&
    files.ask<boolean>("supported"),
  missing: (wanted) => files.ask("missing", { files: wanted }),
  async download(wanted, progress, signal) {
    onProgress = progress;
    signal.addEventListener("abort", () => void files.ask("cancelDownload"));
    await files.ask("download", { files: wanted });
  },
  async start(model, language, events, onError, onLevel) {
    onEvents = events;
    await speech.ask("supported");
    await speech.ask("start", { model, vad: VAD, language });
    try {
      const stream = await getMicrophone();
      const context = new AudioContext();
      mic = { stream, context };
      stream.getAudioTracks()[0].onended = () => onError("mic");
      await context.audioWorklet.addModule("/tinyasr/mic.js");
      const node = new AudioWorkletNode(context, "bloom-mic");
      node.port.onmessage = ({ data }) => {
        if (mic?.context !== context) return;
        const pcm: Float32Array = data;
        onLevel(Math.sqrt(pcm.reduce((sum, x) => sum + x * x, 0) / pcm.length));
        speech.ask("audio", { pcm }).catch(() => onError("failed"));
      };
      context.createMediaStreamSource(stream).connect(node);
      await context.resume();
    } catch {
      closeMic();
      throw new DictationError("mic");
    }
  },
  async stop() {
    closeMic();
    await speech.ask("stop");
  },
  async cancel() {
    closeMic();
    onEvents = () => {};
    speech.close();
  },
};
