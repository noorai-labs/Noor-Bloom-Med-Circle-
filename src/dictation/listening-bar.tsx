import React, { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useAnimatedReaction,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import type { ChatCopy } from "../chat/copy";
import { Icon, theme, Touch, useReducedMotion } from "../components";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const HEIGHT = 46;
const STEP = 6;
const TAU = Math.PI * 2;
const APPEAR = {
  animationName: {
    from: { opacity: 0, transform: [{ scaleX: 0.96 }] },
    to: { opacity: 1, transform: [{ scaleX: 1 }] },
  },
  animationDuration: 200,
  animationTimingFunction: "ease-out",
} as const;

/** A row of dots that grows into bars with the voice. `level` is the microphone's loudness, 0 to 1. */
function Wave({ level }: { level: SharedValue<number> }) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const phase = useSharedValue(0);
  const height = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    phase.value = withRepeat(
      withTiming(TAU, { duration: 2400, easing: Easing.linear }),
      -1,
    );
    return () => cancelAnimation(phase);
  }, [phase, reduced]);
  useAnimatedReaction(
    // Room noise stays flat, and quiet speech still shows.
    () => Math.min(1, Math.sqrt(Math.max(0, level.value - 0.006) * 7)),
    (next, previous) => {
      height.value = withTiming(next, {
        duration: next > (previous ?? 0) ? 70 : 220,
      });
    },
  );
  const bars = useAnimatedProps(() => {
    let d = "";
    for (let i = 0, x = 2; x < width - 1; i++, x += STEP) {
      const shape =
        0.56 +
        0.28 * Math.sin(i * 1.9 + phase.value) +
        0.16 * Math.sin(i * 0.7 - phase.value * 2);
      // A dot is a line with no length and round ends.
      const half = Math.max(0.01, Math.round(height.value * shape * 130) / 10);
      d += `M${x} ${HEIGHT / 2 - half}V${HEIGHT / 2 + half}`;
    }
    return { d: d || "M0 0" };
  });
  return (
    <View
      aria-hidden
      style={styles.wave}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
    >
      <Svg width={width} height={HEIGHT}>
        <Defs>
          <LinearGradient
            id="dictationWave"
            gradientUnits="userSpaceOnUse"
            x1={0}
            x2={Math.max(1, width)}
            y1={0}
            y2={0}
          >
            <Stop offset="0" stopColor={theme.green} stopOpacity={0} />
            <Stop offset="0.12" stopColor={theme.green} />
            <Stop offset="0.88" stopColor={theme.green} />
            <Stop offset="1" stopColor={theme.green} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <AnimatedPath
          animatedProps={bars}
          stroke="url(#dictationWave)"
          strokeWidth={2.4}
          strokeLinecap="round"
          fill="none"
        />
      </Svg>
    </View>
  );
}

/** Takes the place of the message box while the person speaks. */
export function ListeningBar({
  level,
  busy,
  copy,
  onDiscard,
  onStop,
}: {
  level: SharedValue<number>;
  busy: boolean;
  copy: ChatCopy;
  onDiscard: () => void;
  onStop: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <Animated.View style={[styles.bar, !reduced && APPEAR]}>
      <Touch
        label={copy.discardDictation}
        onPress={onDiscard}
        style={styles.round}
      >
        <View style={styles.disc}>
          <Icon name="close" size={20} color={theme.ink} />
        </View>
      </Touch>
      <Wave level={level} />
      <Touch
        label={copy.stopDictation}
        onPress={onStop}
        disabled={busy}
        style={styles.round}
      >
        <View style={styles.disc}>
          {busy ? (
            <ActivityIndicator size="small" color={theme.green} />
          ) : (
            <View style={styles.stop} />
          )}
        </View>
      </Touch>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" },
  wave: { flex: 1, minWidth: 0, height: HEIGHT, overflow: "hidden" },
  round: {
    width: 44,
    height: HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },
  disc: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
  },
  stop: {
    width: 12,
    height: 12,
    borderRadius: 2.5,
    backgroundColor: theme.ink,
  },
});
