
import { AppState } from "react-native";
import { resolveVoiceIntent } from "../../voice-adapter";
import {
  VoiceIntentResolution,
  VoiceLanguage,
  VoiceRecognitionResult,
} from "../../voice-types";

export function isBrowserVoiceRecordingSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined"
  );
}

export function isBrowserAudioPlaybackSupported(): boolean {
  return typeof window !== "undefined" && typeof Audio !== "undefined";
}

const DEEPGRAM_LANG_MAP: Record<VoiceLanguage, string> = {
  "en-IN": "en",
  "hi-IN": "hi",
  "kn-IN": "kn",
  "ta-IN": "ta",
  "te-IN": "te",
};

export interface VoiceBackendClient {
  status: () => Promise<{ sttAvailable: boolean; ttsAvailable: boolean }>;
  sttToken: () => Promise<{ accessToken: string; expiresIn: number }>;
  synthesizeTts: (
    language: VoiceLanguage,
    signal?: AbortSignal,
  ) => Promise<ArrayBuffer>;
}

export interface DeepgramStreamingCallbacks {
  onInterimTranscript?: (text: string) => void;
  onFinalTranscript?: (text: string) => void;
  onError?: (err: string) => void;
  onBargeIn?: () => void;
  onSpeechStarted?: () => void;
  onVolumeChange?: (volume: number) => void;
}

export class DeepgramCartesiaAdapter {
  private backendClient: VoiceBackendClient | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activePlaybackTimeout: ReturnType<typeof setTimeout> | null = null;
  private activePlaybackCleanup: ((synthesized: boolean) => void) | null = null;
  private activeAbortController: AbortController | null = null;
  private speechGeneration = 0;

  private nativeMic: import("expo-audio").AudioStream | null = null;
  private cancelConnection: (() => void) | null = null;
  private liveWs: WebSocket | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private audioCtx: AudioContext | null = null;
  private vadInterval: ReturnType<typeof setInterval> | null = null;
  private activeStream: MediaStream | null = null;
  private liveSessionId = 0;
  private isSpeaking = false;

  setBackendClient(client?: VoiceBackendClient | null): void {
    this.backendClient = client ?? null;
  }

  isConfigured(): boolean {
    return Boolean(this.backendClient);
  }

  async checkAvailability(): Promise<{
    sttAvailable: boolean;
    ttsAvailable: boolean;
  }> {
    if (!this.backendClient) {
      return { sttAvailable: false, ttsAvailable: false };
    }
    try {
      return await this.backendClient.status();
    } catch {
      return { sttAvailable: false, ttsAvailable: false };
    }
  }

  async transcribeTestAudio(
    testPhrase: string,
    language: VoiceLanguage = "en-IN",
  ): Promise<VoiceRecognitionResult> {
    await new Promise((resolve) => setTimeout(resolve, 200));
    return {
      transcript: testPhrase,
      confidence: 0.98,
      detectedLanguage: language,
      durationMs: 800,
    };
  }

  resolveIntent(
    transcript: string,
    language: VoiceLanguage = "en-IN",
  ): VoiceIntentResolution {
    return resolveVoiceIntent(transcript, language);
  }

  async speakScreenPrompt(
    language: VoiceLanguage = "en-IN",
    onPlaybackStart?: () => void,
  ): Promise<{ synthesized: boolean; durationMs: number }> {
    this.stopSpeaking();

    if (!this.backendClient || !isBrowserAudioPlaybackSupported()) {
      return { synthesized: false, durationMs: 0 };
    }

    const gen = ++this.speechGeneration;
    const controller = new AbortController();
    this.activeAbortController = controller;

    try {
      const audioBytes = await this.backendClient.synthesizeTts(
        language,
        controller.signal,
      );

      if (gen !== this.speechGeneration || controller.signal.aborted) {
        return { synthesized: false, durationMs: 0 };
      }

      const blob = new Blob([audioBytes], { type: "audio/mpeg" });
      const audioUrl = URL.createObjectURL(blob);

      return await new Promise((resolve) => {
        if (gen !== this.speechGeneration || controller.signal.aborted) {
          URL.revokeObjectURL(audioUrl);
          resolve({ synthesized: false, durationMs: 0 });
          return;
        }

        const audio = new Audio(audioUrl);
        this.activeAudio = audio;
        this.isSpeaking = true;

        let finished = false;
        let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

        const done = (synthesized: boolean) => {
          if (finished) return;
          finished = true;

          if (this.activePlaybackCleanup === done) {
            this.activePlaybackCleanup = null;
          }

          if (fallbackTimer) {
            clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          if (this.activePlaybackTimeout === fallbackTimer) {
            this.activePlaybackTimeout = null;
          }
          if (this.activeAudio === audio) {
            this.isSpeaking = false;
            this.activeAudio = null;
          }

          URL.revokeObjectURL(audioUrl);
          resolve({
            synthesized,
            durationMs: synthesized ? 1500 : 0,
          });
        };

        this.activePlaybackCleanup = done;

        audio.onended = () => done(true);
        audio.onerror = () => done(false);

        const maxDuration = 8000;
        fallbackTimer = setTimeout(() => done(true), maxDuration);
        this.activePlaybackTimeout = fallbackTimer;

        audio
          .play()
          .then(() => {
            if (gen === this.speechGeneration && !finished) {
              onPlaybackStart?.();
            }
          })
          .catch(() => done(false));
      });
    } catch {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
      return { synthesized: false, durationMs: 0 };
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
    }
  }

  stopSpeaking(): void {
    this.speechGeneration++;
    this.isSpeaking = false;

    if (this.activeAudio) {
      const audio = this.activeAudio;
      this.activeAudio = null;
      try {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.currentTime = 0;
      } catch {
      }
    }

    if (this.activePlaybackCleanup) {
      const cleanup = this.activePlaybackCleanup;
      this.activePlaybackCleanup = null;
      cleanup(false);
    }

    if (this.activeAbortController) {
      try {
        this.activeAbortController.abort();
      } catch {
      }
      this.activeAbortController = null;
    }

    if (this.activePlaybackTimeout) {
      clearTimeout(this.activePlaybackTimeout);
      this.activePlaybackTimeout = null;
    }
  }

  hasNativeMic() {
    return this.nativeMic !== null;
  }

  async startNativeSession(
    language: VoiceLanguage,
    callbacks: DeepgramStreamingCallbacks,
  ): Promise<boolean> {
    this.stopLiveWebSocketSession();
    const sessionId = this.liveSessionId;
    const current = () => sessionId === this.liveSessionId;
    const fail = (message: string) => {
      if (current()) {
        this.stopLiveWebSocketSession();
        callbacks.onError?.(message);
      }
      return false;
    };
    const client = this.backendClient;
    if (!client)
      return fail("Sign in to use Bloom Voice or type your question.");
    let audio: typeof import("expo-audio");
    try {
      audio = await import("expo-audio");
      if (!current()) return false;
      if (!audio.AudioModule?.AudioStream) throw new Error();
    } catch {
      return fail("Update your MedBloom app to enable the microphone.");
    }

    try {
      const { sttAvailable } = await client.status();
      if (!current()) return false;
      if (!sttAvailable)
        return fail(
          "Speech recognition is not configured on the server yet. You can still type.",
        );
    } catch {
      return fail(
        "Could not reach Bloom Voice. Check your connection and retry.",
      );
    }

    try {
      const permission = await audio.requestRecordingPermissionsAsync();
      if (!current()) return false;
      if (!permission.granted)
        return fail(
          permission.canAskAgain
            ? "Allow microphone access to speak, or use text instead."
            : "Microphone access is off. Enable it in device settings or use text.",
        );
    } catch {
      return fail(
        "Could not request microphone access. Check device settings.",
      );
    }

    let accessToken: string;
    try {
      ({ accessToken } = await client.sttToken());
      if (!current()) return false;
      if (!accessToken)
        return fail("Voice authorization failed. Please retry.");
    } catch {
      return fail(
        "Could not start a speech session. Please try again shortly.",
      );
    }

    try {
      if (AppState.currentState !== "active")
        return fail("Bring MedBloom to the foreground and tap Retry.");
      const mic = new audio.AudioModule.AudioStream({
        sampleRate: 16000,
        channels: 1,
        encoding: "int16",
      });
      this.nativeMic = mic;
      let lastMeter = 0;
      mic.addListener("audioStreamStatus", ({ isStreaming }) => {
        if (!isStreaming && current())
          fail("Microphone interrupted. Tap Retry to reconnect.");
      });
      mic.addListener("audioStreamBuffer", ({ data }) => {
        const ws = this.liveWs;
        if (!current() || ws?.readyState !== WebSocket.OPEN || !data.byteLength)
          return;
        try {
          ws.send(data);
          const now = Date.now();
          if (now - lastMeter < 100) return;
          lastMeter = now;
          const samples = new Int16Array(data);
          let peak = 0;
          for (let i = 0; i < samples.length; i += 4)
            peak = Math.max(peak, Math.abs(samples[i]));
          callbacks.onVolumeChange?.(Math.min(100, Math.round(peak / 160)));
        } catch {
          fail("Audio streaming failed. Tap Retry to reconnect.");
        }
      });
      await mic.start();
      if (!current()) return false;
      if (!mic.isStreaming || !mic.sampleRate || !mic.channels)
        return fail("Could not start microphone.");
      return await this.connectSpeech(
        sessionId,
        language,
        accessToken,
        callbacks,
        null,
        "&encoding=linear16&sample_rate=" +
          mic.sampleRate +
          "&channels=" +
          mic.channels,
      );
    } catch {
      return fail("Microphone unavailable. Close other audio apps and retry.");
    }
  }

  async startLiveWebSocketSession(
    language: VoiceLanguage = "en-IN",
    callbacks?: DeepgramStreamingCallbacks,
  ): Promise<boolean> {
    if (!isBrowserVoiceRecordingSupported()) {
      callbacks?.onError?.(
        "Voice microphone streaming is only available in a supported Web browser. Use text chat below on mobile or unsupported browsers.",
      );
      return false;
    }

    if (!this.backendClient) {
      callbacks?.onError?.(
        "Voice service requires cloud backend configuration. Switch to cloud mode and sign in to continue.",
      );
      return false;
    }

    this.stopLiveWebSocketSession();
    const sessionId = ++this.liveSessionId;

    let stream: MediaStream | null = null;
    let accessToken = "";

    try {
      const [tokenOutcome, streamOutcome] = await Promise.allSettled([
        this.backendClient.sttToken(),
        navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        }),
      ]);

      if (streamOutcome.status === "fulfilled") {
        stream = streamOutcome.value;
      }

      if (tokenOutcome.status === "rejected") {
        if (stream) {
          stream.getTracks().forEach((track) => track.stop());
          stream = null;
        }
        throw tokenOutcome.reason;
      }

      if (streamOutcome.status === "rejected") {
        throw streamOutcome.reason;
      }

      accessToken = tokenOutcome.value.accessToken;

      if (sessionId !== this.liveSessionId) {
        if (stream) {
          stream.getTracks().forEach((track) => track.stop());
          stream = null;
        }
        return false;
      }
    } catch (err: any) {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
        stream = null;
      }
      if (sessionId === this.liveSessionId) {
        const message =
          err?.name === "NotAllowedError" ||
          err?.name === "PermissionDeniedError"
            ? "Microphone access denied. Please allow mic permissions in your browser."
            : err?.message || "Could not access microphone or speech token.";
        callbacks?.onError?.(message);
      }
      return false;
    }

    if (!stream) {
      return false;
    }

    this.activeStream = stream;

    try {
      const AudioCtxClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtxClass) {
        const ctx = new AudioCtxClass();
        this.audioCtx = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        let sustainedBargeInFrames = 0;

        this.vadInterval = setInterval(() => {
          if (sessionId !== this.liveSessionId) return;
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length;
          callbacks?.onVolumeChange?.(avg);

          if (this.isSpeaking) {
            if (avg > 26) {
              sustainedBargeInFrames++;
              if (sustainedBargeInFrames >= 3) {
                sustainedBargeInFrames = 0;
                this.stopSpeaking();
                callbacks?.onBargeIn?.();
              }
            } else {
              sustainedBargeInFrames = 0;
            }
          } else {
            sustainedBargeInFrames = 0;
          }
        }, 80);
      }
    } catch {
    }

    return this.connectSpeech(
      sessionId,
      language,
      accessToken,
      callbacks,
      stream,
    );
  }

  private connectSpeech(
    sessionId: number,
    language: VoiceLanguage,
    accessToken: string,
    callbacks: DeepgramStreamingCallbacks | undefined,
    stream: MediaStream | null,
    format = "",
  ): Promise<boolean> {
    const langCode = DEEPGRAM_LANG_MAP[language] || "en";
    const wsUrl = `wss://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&interim_results=true&vad_events=true&endpointing=850&language=${langCode}${format}`;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      let utteranceBuffer = "";

      const settle = (ok: boolean) => {
        if (!settled) {
          settled = true;
          clearTimeout(connectTimeout);
          if (sessionId === this.liveSessionId) this.cancelConnection = null;
          resolve(ok);
        }
      };

      const failAndCleanup = (errorMessage?: string) => {
        utteranceBuffer = "";
        if (sessionId === this.liveSessionId) {
          this.stopLiveWebSocketSession(true);
          if (errorMessage) {
            callbacks?.onError?.(errorMessage);
          }
        }
        settle(false);
      };

      const connectTimeout = setTimeout(
        () => failAndCleanup("Voice connection timed out. Please retry."),
        12000,
      );
      this.cancelConnection = () => settle(false);
      let ws: WebSocket;
      try {
        const NativeSocket = WebSocket as unknown as new (
          url: string,
          protocols: null,
          options: { headers: { Authorization: string } },
        ) => WebSocket;
        ws = stream
          ? new WebSocket(wsUrl, ["bearer", accessToken])
          : new NativeSocket(wsUrl, null, {
              headers: { Authorization: "Bearer " + accessToken },
            });
        this.liveWs = ws;
      } catch {
        failAndCleanup("Could not open speech streaming connection.");
        return;
      }

      ws.onopen = () => {
        if (sessionId !== this.liveSessionId) {
          try {
            ws.close();
          } catch {
          }
          settle(false);
          return;
        }

        if (!stream) {
          settle(true);
          return;
        }
        try {
          let mimeType = "audio/webm";
          if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) {
            mimeType = "audio/webm;codecs=opus";
          } else if (MediaRecorder.isTypeSupported("audio/mp4")) {
            mimeType = "audio/mp4";
          }

          const recorder = new MediaRecorder(stream!, { mimeType });
          this.mediaRecorder = recorder;

          recorder.ondataavailable = (event) => {
            if (
              sessionId === this.liveSessionId &&
              event.data &&
              event.data.size > 0 &&
              ws.readyState === WebSocket.OPEN
            ) {
              ws.send(event.data);
            }
          };

          recorder.onerror = () => {
            failAndCleanup("Microphone recording failed.");
          };

          recorder.start(100);
          settle(true);
        } catch (err: any) {
          failAndCleanup(err?.message || "Failed to start audio recorder.");
        }
      };

      ws.onmessage = (msg) => {
        if (sessionId !== this.liveSessionId) return;
        try {
          const data = JSON.parse(msg.data as string);

          if (this.isSpeaking) {
            return;
          }

          if (data.type === "SpeechStarted") {
            callbacks?.onSpeechStarted?.();
            return;
          }

          if (data.type === "UtteranceEnd" && utteranceBuffer.trim()) {
            const combined = utteranceBuffer.trim();
            utteranceBuffer = "";
            callbacks?.onFinalTranscript?.(combined);
            return;
          }

          const transcript = data?.channel?.alternatives?.[0]?.transcript || "";
          if (transcript.trim()) {
            if (data.is_final) {
              utteranceBuffer = utteranceBuffer
                ? `${utteranceBuffer} ${transcript.trim()}`
                : transcript.trim();

              if (data.speech_final || data.from_finalize) {
                const combined = utteranceBuffer.trim();
                utteranceBuffer = "";
                callbacks?.onFinalTranscript?.(combined);
              } else {
                callbacks?.onInterimTranscript?.(utteranceBuffer);
              }
            } else {
              const preview = utteranceBuffer
                ? `${utteranceBuffer} ${transcript}`
                : transcript;
              callbacks?.onInterimTranscript?.(preview);
            }
          } else if (data.speech_final && utteranceBuffer.trim()) {
            const combined = utteranceBuffer.trim();
            utteranceBuffer = "";
            callbacks?.onFinalTranscript?.(combined);
          }
        } catch {
        }
      };

      ws.onerror = () => {
        failAndCleanup("Deepgram live streaming connection error.");
      };

      ws.onclose = () => {
        if (sessionId === this.liveSessionId && !settled) {
          failAndCleanup("Speech connection closed before recording started.");
        } else if (sessionId === this.liveSessionId) {
          this.stopLiveWebSocketSession(true);
          callbacks?.onError?.(
            "Speech connection was lost. Please tap to reconnect.",
          );
        }
      };
    });
  }

  stopLiveWebSocketSession(keepSpeaking = false): void {
    this.liveSessionId++;
    this.cancelConnection?.();
    this.cancelConnection = null;
    const mic = this.nativeMic;
    this.nativeMic = null;
    if (mic) {
      try {
        mic.stop();
      } catch {
      }
      try {
        mic.release();
      } catch {
      }
    }

    if (!keepSpeaking) {
      this.stopSpeaking();
    }

    if (this.vadInterval) {
      clearInterval(this.vadInterval);
      this.vadInterval = null;
    }

    if (this.audioCtx) {
      try {
        this.audioCtx.close();
      } catch {
      }
      this.audioCtx = null;
    }

    if (this.mediaRecorder) {
      const rec = this.mediaRecorder;
      this.mediaRecorder = null;
      if (rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
        }
      }
    }

    if (this.liveWs) {
      const ws = this.liveWs;
      this.liveWs = null;
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close();
        }
      } catch {
      }
    }

    if (this.activeStream) {
      this.activeStream.getTracks().forEach((track) => track.stop());
      this.activeStream = null;
    }
  }
}

export const deepgramCartesiaAdapter = new DeepgramCartesiaAdapter();
