import React, { useEffect, useState } from "react";
import { Animated, Easing, Platform, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { theme, useReducedMotion } from "./components";

const arcs = [
  "M30 42 Q40 33 50 42",
  "M21 32 Q40 15 59 32",
  "M12 22 Q40 -2 68 22",
];

export function ConnectionArt({ connecting }: { connecting: boolean }) {
  const reduced = useReducedMotion();
  const [phase] = useState(() => new Animated.Value(0));
  useEffect(() => {
    phase.setValue(0);
    if (reduced) return;
    const loop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: connecting ? 1150 : 2850,
        easing: Easing.linear,
        isInteraction: false,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, connecting, reduced]);

  return (
    <View
      aria-hidden
      style={{ width: 80, height: 64, alignSelf: "center", marginBottom: 8 }}
    >
      {arcs.map((d, i) => {
        const start = i * 0.16;
        const base = [0.85, 0.38, 0.16][i];
        const opacity = phase.interpolate({
          inputRange: [start, start + 0.18, start + 0.56],
          outputRange: [base, connecting ? 1 : 1 - i * 0.25, base],
          extrapolate: "clamp",
        });
        return (
          <Animated.View key={d} style={{ position: "absolute", opacity }}>
            <Svg width={80} height={64}>
              <Path
                d={d}
                fill="none"
                stroke={theme.green}
                strokeWidth={5}
                strokeLinecap="round"
              />
            </Svg>
          </Animated.View>
        );
      })}
      <View
        style={{
          position: "absolute",
          top: 49,
          left: 36,
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: theme.green,
        }}
      />
    </View>
  );
}
