import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

const tag = "consultation-call";
const web = Platform.OS === "web";
/* eslint-disable @typescript-eslint/no-require-imports -- loading either package in an app build without its native code is fatal, so look first */
const awake = () =>
  web || requireOptionalNativeModule("ExpoKeepAwake")
    ? (require("expo-keep-awake") as typeof import("expo-keep-awake"))
    : undefined;
// Browsers and iPads already turn freely, so there is nothing to unlock or lock.
const orientation = () =>
  !web &&
  !(Platform.OS === "ios" && Platform.isPad) &&
  requireOptionalNativeModule("ExpoScreenOrientation")
    ? (require("expo-screen-orientation") as typeof import("expo-screen-orientation"))
    : undefined;
/* eslint-enable @typescript-eslint/no-require-imports */

// One queue, so letting go of one call can never undo the next one. A failure here must not touch the call.
let queue = Promise.resolve();
const then = (work: () => Promise<unknown> | undefined) => {
  queue = queue.then(work).then(
    () => {},
    () => {},
  );
};
const stayAwake = () => then(() => awake()?.activateKeepAwakeAsync(tag));

/** The app is portrait. Also run at launch: Android can restart the app with a call's rotation still allowed. */
export const lockPortrait = () =>
  then(() => {
    const screen = orientation();
    return screen?.lockAsync(screen.OrientationLock.PORTRAIT_UP);
  });

/** Keeps the screen on and lets it turn for one call. Returns the way back. */
export function holdScreen() {
  // Browsers drop the wake lock whenever the tab is hidden.
  const visible = () => {
    if (!document.hidden) stayAwake();
  };
  stayAwake();
  if (web) document.addEventListener("visibilitychange", visible);
  then(() => orientation()?.unlockAsync());
  return () => {
    if (web) document.removeEventListener("visibilitychange", visible);
    then(() => awake()?.deactivateKeepAwake(tag));
    lockPortrait();
  };
}
