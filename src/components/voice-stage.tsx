import React, { memo, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  LinearTransition,
  useAnimatedProps,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  RadialGradient,
  Stop,
} from "react-native-svg";
import { theme, useReducedMotion } from "../components";
import type { VoicePipelineStatus } from "../voice-types";

type Motion = {
  phase: SharedValue<number>;
  amplitude: SharedValue<number>;
  reply: SharedValue<number>;
  searching: SharedValue<number>;
};

const TAU = Math.PI * 2;
const stageTransition = LinearTransition.duration(360).easing(
  Easing.inOut(Easing.cubic),
);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const COUNT = 20;
const directions = Array.from({ length: COUNT }, (_, i) => {
  const angle = (TAU * i) / COUNT;
  return { x: Math.cos(angle), y: Math.sin(angle), angle };
});

function contour(t: number, power: number, band: number, inner: boolean) {
  "worklet";
  let d = "";
  let start = "";
  let px = 0;
  let py = 0;
  const offset = band * 2.1 + (inner ? 1.45 : 0);
  for (let i = 0; i <= COUNT; i++) {
    const p = directions[i % COUNT];
    const folds =
      Math.sin(3 * p.angle + offset - t) +
      0.52 * Math.cos(2 * p.angle - offset + 2 * t) +
      0.24 * Math.sin(5 * p.angle + offset + t);
    const radius = 90 + (inner ? -9 : 8) + power * 5 + (9 + 8 * power) * folds;
    const x = Math.round((140 + p.x * radius) * 10) / 10;
    const y = Math.round((140 + p.y * radius) * 10) / 10;
    if (i > 0) {
      const mid = `${(px + x) / 2} ${(py + y) / 2}`;
      if (i === 1) {
        start = mid;
        d = "M" + start;
      } else d += `Q${px} ${py} ${mid}`;
    }
    px = x;
    py = y;
  }
  return d + `Q${px} ${py} ${start}Z`;
}

function Ribbon({
  phase,
  amplitude,
  reply,
  searching,
  band,
  mist,
}: Motion & { band: number; mist: string }) {
  const props = useAnimatedProps(() => {
    const t = phase.value * (band === 1 ? -1 : 1);
    const power =
      0.24 * searching.value + 0.74 * amplitude.value + 0.22 * reply.value;
    return {
      d: contour(t, power, band, false) + contour(t, power, band, true),
      opacity: band === 2 ? 0.25 + 0.53 * reply.value : band === 1 ? 0.5 : 0.82,
    };
  });
  const ink = ["url(#tide)", `url(#${mist})`, "url(#sun)"][band];
  return (
    <AnimatedPath
      animatedProps={props}
      fill={ink}
      fillRule="evenodd"
      stroke={ink}
      strokeWidth={0.85}
    />
  );
}

function SoundLine({
  phase,
  amplitude,
  reply,
  searching,
  line,
}: Motion & { line: number }) {
  const props = useAnimatedProps(() => {
    const t = phase.value;
    const voice = reply.value;
    const power = amplitude.value;
    const scan = searching.value;
    let d = "M0 32";
    let px = 0;
    let py = 32;
    for (let i = 1; i <= 36; i++) {
      const x = i / 36;
      const u = x * TAU;
      const shift = line * 0.94;
      const edge = Math.sin(Math.PI * x);
      const inWave =
        Math.sin(4 * u - t * 3 + shift) *
        (0.68 + 0.32 * Math.cos(3 * u + 2 * t));
      const outWave =
        Math.sin(2 * u - t * 4 + shift) * 0.8 +
        Math.cos(u + t * 2 + shift) * 0.2;
      const moving =
        Math.sin(u - t * 2 + shift) * (0.62 + 0.38 * Math.cos(u - t * 2));
      const signal =
        inWave * (1 - voice) * (3 + 25 * power) +
        outWave * voice * (10 + 18 * power);
      const y =
        Math.round(
          (32 + edge * edge * (signal * (1 - scan) + moving * scan * 12)) * 10,
        ) / 10;
      const next = i * 8;
      d += `Q${px} ${py} ${(px + next) / 2} ${(py + y) / 2}`;
      px = next;
      py = y;
    }
    return { d: d + "T288 32" };
  });
  return (
    <AnimatedPath
      animatedProps={props}
      fill="none"
      stroke={line === 2 ? "url(#goldWave)" : "url(#greenWave)"}
      strokeWidth={line === 0 ? 2.7 : 1.6}
      opacity={line === 1 ? 0.48 : 1}
    />
  );
}

function VoiceMouth({
  phase,
  amplitude,
  reply,
  speech,
}: Motion & {
  speech: SharedValue<number>;
}) {
  const pose = useDerivedValue(() => {
    const lift = (1 - reply.value) * amplitude.value * 3;
    const level = speech.value;
    const t = level > 0 ? phase.value : 0;
    const beat = Math.sin(17 * t + 0.8 * Math.sin(5 * t));
    const open = level * (0.8 + 0.2 * beat);
    const round = open * (0.5 + 0.5 * Math.sin(9 * t + 0.6 * beat));
    const y = 151 - lift + 4 * round;
    const smile = 8.5 * (1 - open);
    return {
      open,
      half: 15 + 2 * open - 8 * round,
      y,
      top: y + smile - 3 * open - 4 * round,
      bottom: y + smile + 13 * open - 2 * round,
    };
  });
  const mouth = useAnimatedProps(() => {
    const { open, half, y, top, bottom } = pose.value;
    const left = 140 - half;
    const right = 140 + half;
    const inset = (half / 3) * (1 - open) ** 2;
    const span = half * (1 / 3 + 0.24 * open);
    const upper = y + (top - y) * (2 / 3);
    const lower = y + (bottom - y) * (2 / 3);
    return {
      d:
        `M${left} ${y} C${left + inset} ${upper} ${140 - span} ${top} 140 ${top}` +
        `S${right - inset} ${upper} ${right} ${y}` +
        `C${right - inset} ${lower} ${140 + span} ${bottom} 140 ${bottom}` +
        `S${left + inset} ${lower} ${left} ${y}Z`,
    };
  });
  const tongue = useAnimatedProps(() => {
    const { open, half, bottom } = pose.value;
    const width = half * 0.59;
    const y = bottom - open * 2;
    return {
      d: `M${140 - width} ${y} Q140 ${y - open * 7} ${140 + width} ${y} Q140 ${bottom + open * 3} ${140 - width} ${y}Z`,
      opacity: Math.max(0, Math.min(1, (open - 0.28) * 2.4)),
    };
  });
  return (
    <>
      <AnimatedPath
        animatedProps={mouth}
        fill="#07554F"
        stroke="#07554F"
        strokeWidth={5}
        strokeLinejoin="round"
      />
      <AnimatedPath animatedProps={tongue} fill="#FFAB91" />
    </>
  );
}

type PortraitMotion = {
  blink: SharedValue<number>;
  gazeX: SharedValue<number>;
  gazeY: SharedValue<number>;
};

function VoiceEyes({
  phase,
  amplitude,
  reply,
  searching,
  portraitMotion,
}: Motion & {
  portraitMotion?: PortraitMotion;
}) {
  const eyes = useAnimatedProps(() => {
    const t = phase.value;
    const blink =
      portraitMotion?.blink.value ?? Math.max(0, 1 - Math.abs(t - 4.2) / 0.14);
    const glance =
      portraitMotion?.gazeX.value ?? searching.value * 4 * Math.sin(t * 2);
    const height = 6 * (1 - blink);
    const width = 0.01 + (portraitMotion ? 6 : 3) * blink;
    const y =
      130 +
      (portraitMotion?.gazeY.value ?? 0) -
      (1 - reply.value) * amplitude.value * 3;
    const left = 117 + glance;
    const right = 163 + glance;
    return {
      strokeWidth: portraitMotion ? 11 - 6 * blink : 11,
      d: `M${left - width} ${y - height} L${left + width} ${y + height} M${right - width} ${y - height} L${right + width} ${y + height}`,
    };
  });
  return (
    <AnimatedPath
      animatedProps={eyes}
      stroke="#07554F"
      strokeLinecap="round"
      fill="none"
    />
  );
}

export const VoiceStage = memo(function VoiceStage({
  status,
  label,
  levels,
  compact,
  largeText,
  portraitSize,
  mini = false,
  faceSize,
  portraitMotion,
  tint,
}: {
  status: VoicePipelineStatus;
  label: string;
  levels: SharedValue<{ mic: number; bloom: number }>;
  compact: boolean;
  largeText: boolean;
  portraitSize?: number;
  mini?: boolean;
  faceSize?: number;
  portraitMotion?: PortraitMotion;
  tint?: string;
}) {
  const reduced = useReducedMotion();
  const phase = useSharedValue(0);
  const amplitude = useSharedValue(0);
  const speech = useSharedValue(0);
  const reply = useSharedValue(0);
  const searching = useSharedValue(0);
  const connecting = status === "requesting_permission";
  const speaking = status === "speaking";
  const audio = status === "listening" || speaking;
  const waiting = connecting || status === "processing";
  const active = audio || waiting;
  const size =
    portraitSize ?? (mini ? 48 : (faceSize ?? (compact ? 216 : 274)));
  const transition = reduced || portraitSize ? undefined : stageTransition;
  const small = !mini && size < 150;
  const motion = { phase, amplitude, reply, searching };
  // Gradient ids are shared by the whole page on web.
  const suffix = tint?.slice(1) ?? "";

  useEffect(() => {
    phase.value = 0;
    if (!reduced && active) {
      phase.value = withRepeat(
        withTiming(TAU, { duration: 4800, easing: Easing.linear }),
        -1,
      );
    }
    return () => cancelAnimation(phase);
  }, [active, reduced, phase]);

  useEffect(() => {
    reply.value = withTiming(speaking ? 1 : 0, {
      duration: reduced ? 0 : speaking ? 280 : 140,
    });
    searching.value = withTiming(waiting ? 1 : 0, {
      duration: reduced ? 0 : 240,
    });
  }, [speaking, waiting, reduced, reply, searching]);

  useAnimatedReaction(
    () => {
      if (!audio || reduced) return 0;
      const level = speaking ? levels.value.bloom : levels.value.mic;
      return Math.min(1, Math.sqrt(Math.max(0, level - 0.004) * 5));
    },
    (next, previous) => {
      const rising = next > (previous ?? 0);
      amplitude.value = withTiming(next, {
        duration: reduced ? 0 : rising ? 75 : 220,
      });
      speech.value = withTiming(speaking ? Math.min(1, next * 1.2) : 0, {
        duration: reduced ? 0 : speaking && rising ? 60 : 105,
        easing: Easing.out(Easing.quad),
      });
    },
    [audio, reduced, speaking],
  );

  const glint = useAnimatedStyle(() => ({
    transform: [{ rotate: `${phase.value * 2}rad` }],
  }));

  const portrait = (
    <Animated.View
      layout={transition}
      pointerEvents="none"
      accessible={false}
      style={[
        styles.art,
        { width: size, height: size },
        !active && !tint && styles.idle,
      ]}
    >
      <Svg viewBox="0 0 280 280" width="100%" height="100%">
        <Defs>
          <RadialGradient id={"light" + suffix} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#FFFFFF" />
            <Stop offset="0.4" stopColor="#F7FFF9" />
            <Stop
              offset="0.7"
              stopColor={tint ?? "#8DE4CD"}
              stopOpacity={0.5}
            />
            <Stop offset="1" stopColor={tint ?? "#6DD6C2"} stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id="tide" x1="0%" y1="0%" x2="80%" y2="100%">
            <Stop offset="0" stopColor="#8CF5D7" />
            <Stop offset="0.33" stopColor="#10B695" />
            <Stop offset="0.62" stopColor="#A0EBD7" stopOpacity={0.32} />
            <Stop offset="1" stopColor="#006F69" />
          </LinearGradient>
          <LinearGradient
            id={"mist" + suffix}
            x1="5%"
            y1="85%"
            x2="100%"
            y2="0%"
          >
            <Stop offset="0" stopColor={tint ?? "#049981"} />
            <Stop
              offset="0.49"
              stopColor={tint ?? "#49D5C6"}
              stopOpacity={0.4}
            />
            <Stop offset="1" stopColor={tint ?? "#0F887B"} />
          </LinearGradient>
          <LinearGradient id="sun" x1="0%" y1="30%" x2="100%" y2="65%">
            <Stop offset="0" stopColor="#F1AD29" />
            <Stop offset="0.48" stopColor="#FFF5C1" stopOpacity={0.25} />
            <Stop offset="1" stopColor="#EAA332" />
          </LinearGradient>
        </Defs>
        <Circle cx="140" cy="140" r="140" fill={`url(#light${suffix})`} />
        {[1, 0, 2].map((band) => (
          <Ribbon key={band} band={band} mist={"mist" + suffix} {...motion} />
        ))}
        <VoiceEyes {...motion} portraitMotion={portraitMotion} />
        <VoiceMouth {...motion} speech={speech} />
      </Svg>
      {connecting && (
        <Animated.View style={[styles.orbit, glint]}>
          <View style={styles.seed} />
        </Animated.View>
      )}
    </Animated.View>
  );
  if (portraitSize) return portrait;
  return (
    <View
      style={[styles.stage, mini && { flexDirection: "row", flexShrink: 1 }]}
    >
      {portrait}
      <Animated.Text
        layout={transition}
        accessibilityLiveRegion="polite"
        style={[
          styles.label,
          largeText && { fontSize: 30 },
          (mini || small) && {
            fontSize: largeText ? 18 : 16,
            letterSpacing: 0,
            flexShrink: 1,
          },
        ]}
      >
        {label}
      </Animated.Text>
      <Animated.View
        layout={transition}
        style={[
          styles.wave,
          small && { height: 0 },
          mini && { width: active ? 72 : 0, height: 32, flexShrink: 1 },
        ]}
        accessible={false}
        pointerEvents="none"
      >
        {active && !small && (
          <Svg width="100%" height="100%" viewBox="0 0 288 64">
            <Defs>
              <LinearGradient id="greenWave" x1="0%" x2="100%" y1="0%" y2="0%">
                <Stop offset="0" stopColor="#81DACA" stopOpacity={0} />
                <Stop offset="0.24" stopColor="#22B498" />
                <Stop offset="0.5" stopColor="#006A61" />
                <Stop offset="0.76" stopColor="#22B498" />
                <Stop offset="1" stopColor="#81DACA" stopOpacity={0} />
              </LinearGradient>
              <LinearGradient id="goldWave" x1="0%" x2="100%" y1="0%" y2="0%">
                <Stop offset="0.06" stopColor="#FFCF69" stopOpacity={0} />
                <Stop offset="0.5" stopColor="#D79D2C" />
                <Stop offset="0.94" stopColor="#FFCF69" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            {[2, 1, 0].map((line) => (
              <SoundLine key={line} line={line} {...motion} />
            ))}
          </Svg>
        )}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  stage: { alignItems: "center", gap: 8 },
  art: { alignItems: "center", justifyContent: "center" },
  idle: { opacity: 0.64 },
  orbit: {
    position: "absolute",
    width: "81%",
    height: "81%",
    alignItems: "center",
  },
  seed: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#E9AB32",
    borderColor: theme.bg,
    borderWidth: 2,
  },
  label: {
    textAlign: "center",
    color: theme.ink,
    fontWeight: "700",
    fontSize: 26,
    letterSpacing: -0.6,
  },
  wave: { width: "100%", maxWidth: 288, height: 64 },
});
