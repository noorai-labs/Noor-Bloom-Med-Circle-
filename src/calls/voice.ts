import { Animated, Platform } from "react-native";

export type Voice = ReturnType<typeof createVoice>;
/** One person's voice as animated values, so the waves move without rendering React. */
export function createVoice() {
  const level = new Animated.Value(0),
    wave = new Animated.Value(0);
  const useNativeDriver = Platform.OS !== "web";
  let target = 0,
    loop: Animated.CompositeAnimation | undefined;
  return {
    /** How strongly to show it, 0 to 1. */
    level,
    /** Runs 0 to 1 over and over while there is something to show. */
    wave,
    hear(next: number) {
      if (next === target) return;
      const duration = next > target ? 140 : 600;
      target = next;
      if (!loop) {
        loop = Animated.loop(
          Animated.timing(wave, {
            toValue: 1,
            duration: 2100,
            easing: (t) => t,
            useNativeDriver,
          }),
        );
        loop.start();
      }
      Animated.timing(level, {
        toValue: next,
        duration,
        useNativeDriver,
      }).start(({ finished }) => {
        if (!finished || target) return;
        loop?.stop();
        loop = undefined;
      });
    },
  };
}
