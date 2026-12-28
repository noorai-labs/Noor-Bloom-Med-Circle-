import { requireOptionalNativeModule, type NativeModule } from "expo";
import {
  getPermissionsAsync,
  requestPermissionsAsync,
} from "expo-notifications";
import { Alert, AppRegistry, AppState, Linking, Platform } from "react-native";
import type { CallExitCode } from "../call-types";
import { isOver, type CallView, type Place } from "./session";

declare class CallBackgroundModule extends NativeModule<{
  onPlace(event: { place: Place }): void;
  onHangUp(event: { code: CallExitCode }): void;
  onCameraFreed(): void;
}> {
  /** False when the phone does not let this call go on in the background. */
  start(startedAt: number | null): Promise<boolean>;
  allowFloating(allowed: boolean): Promise<void>;
  stop(): Promise<void>;
  /** True when the phone closed the app during the last call. Android 11 and later. */
  wasKilled?(): Promise<boolean>;
}
declare class CallAudioModule extends NativeModule<{
  onChange(route: { interrupted?: boolean }): void;
}> {}

const ios = Platform.OS === "ios";
const service =
  Platform.OS === "android"
    ? requireOptionalNativeModule<CallBackgroundModule>("CallBackground")
    : null;
const audio = requireOptionalNativeModule<CallAudioModule>("CallAudio");
// While this task runs, Android keeps running JavaScript timers. The native module ends it.
if (service)
  AppRegistry.registerHeadlessTask(
    "CallBackground",
    () => () => new Promise(() => {}),
  );
let asked = false;
/** Says so after the phone itself closed a call. App settings need no permission and lead to the battery choice on every brand. */
async function explainKilledCall() {
  if (!(await service?.wasKilled?.().catch(() => false))) return;
  Alert.alert(
    "Your phone closed the call",
    "Your phone stopped MedBloom while your last consultation was in the background. To prevent this, open the app settings, tap Battery, and choose “Unrestricted” or “No restrictions”.",
    [
      { text: "Not now", style: "cancel" },
      { text: "Open app settings", onPress: () => void Linking.openSettings() },
    ],
  );
}
void explainKilledCall();

/** Keeps one call going while the app is not on screen, and reports where the call is. */
export function keepCall(on: {
  place: (place: Place, kept: boolean) => void;
  hangUp: (code: CallExitCode) => void;
  /** Another app took the camera, or this one just let go of it. */
  cameraFreed: () => void;
  /** A phone call took over the sound, or gave it back. */
  interrupted: (value: boolean) => void;
}) {
  let place: Place = "front",
    // On iOS the audio background mode is enough.
    kept = ios,
    over = false,
    asking = false,
    floats = false,
    focused = true,
    key = "",
    view: CallView | undefined,
    work = Promise.resolve();
  let quiet: ReturnType<typeof setTimeout> | undefined;
  function move(next: Place) {
    place = next;
    on.place(place, kept);
    // iOS does not promise to say that an interruption ended.
    if (ios && next === "front") on.interrupted(false);
  }
  const listeners = [
    service
      ? // Not AppState: on Android that calls every prompt and the floating window "background".
        service.addListener("onPlace", (event) => move(event.place))
      : AppState.addEventListener("change", (value) => {
          // "inactive" is only a system sheet or prompt on top.
          if (value !== "inactive")
            move(value === "background" ? "hidden" : "front");
        }),
    service?.addListener("onHangUp", (event) => on.hangUp(event.code)),
    service?.addListener("onCameraFreed", on.cameraFreed),
    audio?.addListener("onChange", (route) =>
      on.interrupted(!!route.interrupted),
    ),
  ];

  const settled = () =>
    focused &&
    !!view &&
    view.phase !== "connecting" &&
    !isOver(view.phase) &&
    // A permission prompt may be open.
    !(asking || view.mic.busy || view.camera.busy);
  function float() {
    const next = !over && kept && settled();
    if (next === floats) return;
    floats = next;
    void service?.allowFloating(next).catch(() => {});
  }
  function start() {
    work = work.then(async () => {
      if (!service || over) return;
      const started = await service
        .start(view?.startedAt ?? null)
        .catch(() => false);
      if (over || started === kept) return;
      kept = started;
      on.place(place, kept);
      float();
    });
  }
  /** Without this permission the call still goes on; only the notification is missing. */
  async function ask() {
    if (asked || over || !kept || place !== "front" || !settled()) return;
    asked = true;
    asking = true;
    float();
    try {
      const now = await getPermissionsAsync();
      if (!now.granted && now.canAskAgain) {
        await requestPermissionsAsync();
        start();
      }
    } catch {
    } finally {
      asking = false;
      float();
    }
  }

  start();
  return {
    update(next: CallView) {
      view = next;
      if (!service || over) return;
      // The first microphone or camera permission changes what the service may do.
      const now = [view.mic.on, view.camera.on, view.startedAt].join();
      if (now !== key) {
        key = now;
        start();
      }
      float();
      clearTimeout(quiet);
      if (!asked) quiet = setTimeout(() => void ask(), 2000);
    },
    /** Another page on top of the call must never be the one that floats. */
    focus(next: boolean) {
      focused = next;
      float();
    },
    stop() {
      if (over) return;
      over = true;
      clearTimeout(quiet);
      listeners.forEach((listener) => listener?.remove());
      void service?.stop().catch(() => {});
    },
  };
}
