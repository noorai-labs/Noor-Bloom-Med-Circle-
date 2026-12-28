import { useSyncExternalStore } from "react";

let floating = false;
const listeners = new Set<() => void>();
/** While a call floats over other apps, nothing else of this app may be drawn. */
export function setCallFloating(value: boolean) {
  if (floating === value) return;
  floating = value;
  listeners.forEach((listener) => listener());
}
export const useCallFloating = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => floating,
    () => false,
  );
