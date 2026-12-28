import {
  AudioSession,
  setupIOSAudioManagement,
  type AppleAudioConfiguration,
} from "@livekit/react-native";
import { requireOptionalNativeModule, type NativeModule } from "expo";
import { Platform } from "react-native";
import type { AudioRoute, AudioRouteOptions } from "./audio-route";
import {
  createAudioRoute,
  defaultOutput,
  type RouteSnapshot,
} from "./audio-route-policy";

declare class CallAudioModule extends NativeModule<{
  onChange(snapshot: RouteSnapshot): void;
}> {
  start(): Promise<RouteSnapshot>;
  read(): Promise<RouteSnapshot>;
  select(id: string): Promise<RouteSnapshot>;
  stop(): Promise<void>;
}
const native = requireOptionalNativeModule<CallAudioModule>("CallAudio");

// LiveKit's own policy uses defaultToSpeaker and videoChat, and both send "no override" to the
// loudspeaker. One category for every engine state keeps the route when the microphone stops.
const iosCall = (
  audioMode: AppleAudioConfiguration["audioMode"],
): AppleAudioConfiguration => ({
  audioCategory: "playAndRecord",
  audioCategoryOptions: [
    "mixWithOthers",
    "allowBluetooth",
    "allowBluetoothA2DP",
    "allowAirPlay",
  ],
  audioMode,
});

/** For app builds without the native module: the call keeps working, with no route control. */
async function systemRoute(): Promise<AudioRoute> {
  const android = Platform.OS === "android";
  if (android) await AudioSession.startAudioSession().catch(() => {});
  let stopped: Promise<void> | null = null;
  const state = { outputs: [], activeId: null, canSelect: false };
  return {
    state: () => state,
    subscribe: () => () => {},
    select: async () => {
      throw new Error("Update the app to change the audio output.");
    },
    stop: () =>
      (stopped ??= android
        ? AudioSession.stopAudioSession().catch(() => {})
        : Promise.resolve()),
  };
}

async function open(video: boolean): Promise<AudioRoute> {
  if (!native) return systemRoute();
  const module = native;
  let update = (_snapshot: RouteSnapshot) => {};
  const events = module.addListener("onChange", (next) => update(next));
  async function stop() {
    events.remove();
    await module.stop().catch(() => {});
    // Bloom Voice relies on the policy registerGlobals() installed.
    if (Platform.OS === "ios") setupIOSAudioManagement();
  }
  try {
    if (Platform.OS === "ios")
      setupIOSAudioManagement(false, {
        recording: iosCall("voiceChat"),
        recordingWithoutVoiceProcessing: iosCall("default"),
        playout: iosCall("default"),
      });
    const created = createAudioRoute(
      {
        pick: (outputs, newest) => defaultOutput(outputs, newest, video),
        apply: (id) => module.select(id),
        read: () => module.read(),
        stop,
      },
      await module.start(),
    );
    update = created.update;
    void module.read().then(update, () => {});
    return created.route;
  } catch {
    await stop();
    return systemRoute();
  }
}

// One device, one audio session: a rejoin waits for the previous call to give it back.
let last: Promise<AudioRoute | null> = Promise.resolve(null);
export function startAudioRoute(
  options: AudioRouteOptions,
): Promise<AudioRoute> {
  const next = last
    .then((previous) => previous?.stop())
    .catch(() => {})
    .then(() => open(options.video));
  last = next;
  return next;
}
