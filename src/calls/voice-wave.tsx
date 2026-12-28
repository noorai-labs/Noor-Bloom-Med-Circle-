import React, { useMemo } from "react";
import { Animated, StyleSheet, View } from "react-native";
import type { Voice } from "./voice";

const mint = "#96F3D4";
// Decoration only: a screen reader must not announce every sentence.
const silent = { "aria-hidden": true, pointerEvents: "none" } as const;
/** With reduced motion: simply on while someone talks, whatever the volume. */
const steady = (voice: Voice) =>
  voice.level.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] });
const shifted = (voice: Voice, by: number) =>
  Animated.modulo(Animated.add(voice.wave, by), 1);

/** Rings spreading from a circle of `size`, at most `reach` beyond its edge. Place it behind the circle. */
export function VoiceRings({
  voice,
  size,
  reach,
  reduced,
}: {
  voice: Voice;
  size: number;
  reach: number;
  reduced: boolean;
}) {
  const rings = useMemo(() => {
    const most = 1 + (reach * 2) / size;
    if (reduced)
      return [
        { opacity: steady(voice), transform: [{ scale: 1 + (most - 1) / 3 }] },
      ];
    // Quiet speech moves the rings less but must still be easy to see.
    const strength = voice.level.interpolate({
      inputRange: [0, 0.35, 1],
      outputRange: [0, 0.65, 1],
    });
    return [0, 1 / 3, 2 / 3].map((by) => {
      const at = shifted(voice, by);
      const scale = Animated.multiply(at, voice.level).interpolate({
        inputRange: [0, 1],
        outputRange: [1, most],
      });
      const fade = at.interpolate({
        inputRange: [0, 0.15, 1],
        outputRange: [0, 0.9, 0],
      });
      return {
        opacity: Animated.multiply(fade, strength),
        transform: [{ scale }],
      };
    });
  }, [voice, size, reach, reduced]);
  return (
    <View {...silent} style={[StyleSheet.absoluteFill, s.center]}>
      {rings.map((style, index) => (
        <Animated.View
          key={index}
          style={[
            s.ring,
            { width: size, height: size, borderRadius: size / 2 },
            style,
          ]}
        />
      ))}
    </View>
  );
}

/** A glowing edge inside the small video. */
export function VoiceEdge({
  voice,
  reduced,
}: {
  voice: Voice;
  reduced: boolean;
}) {
  const opacity = useMemo(
    () => (reduced ? steady(voice) : voice.level),
    [voice, reduced],
  );
  return <Animated.View {...silent} style={[s.edge, { opacity }]} />;
}

/** The small sound wave beside a name. It always keeps its space, so nothing shifts. */
export function VoiceBars({
  voice,
  reduced,
}: {
  voice: Voice;
  reduced: boolean;
}) {
  const { opacity, bars } = useMemo(
    () => ({
      opacity: steady(voice),
      bars: [0, 0.2, 0.4].map((by, index) =>
        reduced
          ? [0.5, 1, 0.5][index]
          : shifted(voice, by).interpolate({
              inputRange: [0, 0.25, 0.5, 0.75, 1],
              outputRange: [0.35, 1, 0.35, 1, 0.35],
            }),
      ),
    }),
    [voice, reduced],
  );
  return (
    <Animated.View {...silent} style={[s.bars, { opacity }]}>
      {bars.map((scaleY, index) => (
        <Animated.View
          key={index}
          style={[s.bar, { transform: [{ scaleY }] }]}
        />
      ))}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  ring: {
    position: "absolute",
    borderWidth: 2,
    borderColor: mint,
    backgroundColor: "#96F3D42E",
  },
  edge: {
    ...StyleSheet.absoluteFill,
    borderWidth: 2,
    borderColor: mint,
    borderRadius: 17,
    boxShadow: "inset 0 0 12px #96F3D4B3",
  },
  bars: { flexDirection: "row", alignItems: "center", gap: 3, width: 16 },
  bar: { width: 3, height: 15, borderRadius: 2, backgroundColor: mint },
});
