import type { Room } from "livekit-client";

export type AudioOutput = {
  id: string;
  kind: "speaker" | "earpiece" | "wired" | "bluetooth" | "default";
  name: string;
};
export type AudioRouteState = {
  outputs: AudioOutput[];
  activeId: string | null;
  canSelect: boolean;
};
export interface AudioRoute {
  state(): AudioRouteState;
  subscribe(listener: (state: AudioRouteState) => void): () => void;
  /** Rejects unless the route is confirmed active within about 3 seconds. */
  select(id: string): Promise<void>;
  /** Safe to repeat. Restores the audio state from before the call. */
  stop(): Promise<void>;
}
export type AudioRouteOptions = { video: boolean; room?: Room };

// Metro picks audio-route.native.ts or audio-route.web.ts. This body only serves the type checker.
export async function startAudioRoute(
  _options: AudioRouteOptions,
): Promise<AudioRoute> {
  throw new Error("Audio routing has no implementation for this platform.");
}
