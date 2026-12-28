import React, { memo, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  interpolate,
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
import { Icon, theme, useReducedMotion } from "../components";
import type { VoicePipelineStatus } from "../voice-types";

type Motion = {
  phase: SharedValue<number>;
  amplitude: SharedValue<number>;
  reply: SharedValue<number>;
  searching: SharedValue<number>;
};

const TAU = Math.PI * 2;
const AnimatedPath = Animated.createAnimatedComponent(Path);
const COUNT = 20;
const directions = Array.from({ length: COUNT }, (_, i) => {
  const angle = (TAU * i) / COUNT;
  return { x: Math.cos(angle), y: Math.sin(angle), angle };
});

function contour(band: number, inner: boolean) {
  let d = "";
  let start = "";
  let px = 0;
  let py = 0;
  const offset = band * 2.1 + (inner ? 1.45 : 0);
  for (let i = 0; i <= COUNT; i++) {
    const p = directions[i % COUNT];
    const folds =
      Math.sin(3 * p.angle + offset) +
      0.52 * Math.cos(2 * p.angle - offset) +
      0.24 * Math.sin(5 * p.angle + offset);
    const radius = 90 + (inner ? -9 : 8) + 9 * folds;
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

const ribbons = ["tide", "mist", "sun"].map((id, band) => ({
  ink: `url(#${id})`,
  path: contour(band, false) + contour(band, true),
}));

const Ribbon = memo(function Ribbon({
  phase,
  amplitude,
  reply,
  searching,
  band,
  tint,
}: Motion & { band: number; tint?: string }) {
  const style = useAnimatedStyle(() => {
    const t = phase.value;
    const power =
      0.24 * searching.value + 0.74 * amplitude.value + 0.22 * reply.value;
    const pulse =
      (0.035 + 0.04 * power) * Math.sin(t * 2 + band * 2.1) * Math.sin(t);
    const scale = 1 + 0.055 * power;
    return {
      opacity: band === 2 ? 0.25 + 0.53 * reply.value : band === 1 ? 0.5 : 0.82,
      transform: [
        {
          rotate: `${(band === 1 ? -1 : 1) * (t + 0.18 * Math.sin(t * (band + 1)))}rad`,
        },
        { scaleX: scale + pulse },
        { scaleY: scale - pulse },
      ],
    };
  });
  const { path } = ribbons[band];
  // Gradient ids are shared by the whole page on web.
  const mist = "mist" + (tint?.slice(1) ?? "");
  const ink = band === 1 ? `url(#${mist})` : ribbons[band].ink;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      <Svg viewBox="0 0 280 280" width="100%" height="100%">
        <Defs>
          {band === 0 && (
            <LinearGradient id="tide" x1="0%" y1="0%" x2="80%" y2="100%">
              <Stop offset="0" stopColor="#8CF5D7" />
              <Stop offset="0.33" stopColor="#10B695" />
              <Stop offset="0.62" stopColor="#A0EBD7" stopOpacity={0.32} />
              <Stop offset="1" stopColor="#006F69" />
            </LinearGradient>
          )}
          {band === 1 && (
            <LinearGradient id={mist} x1="5%" y1="85%" x2="100%" y2="0%">
              <Stop offset="0" stopColor={tint ?? "#049981"} />
              <Stop
                offset="0.49"
                stopColor={tint ?? "#49D5C6"}
                stopOpacity={0.4}
              />
              <Stop offset="1" stopColor={tint ?? "#0F887B"} />
            </LinearGradient>
          )}
          {band === 2 && (
            <LinearGradient id="sun" x1="0%" y1="30%" x2="100%" y2="65%">
              <Stop offset="0" stopColor="#F1AD29" />
              <Stop offset="0.48" stopColor="#FFF5C1" stopOpacity={0.25} />
              <Stop offset="1" stopColor="#EAA332" />
            </LinearGradient>
          )}
        </Defs>
        <Path
          d={path}
          fill={ink}
          fillRule="evenodd"
          stroke={ink}
          strokeWidth={0.85}
        />
      </Svg>
    </Animated.View>
  );
});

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
    const shift = line * 0.94;
    let d = "M0 32";
    let px = 0;
    let py = 32;
    for (let i = 1; i <= 36; i++) {
      const x = i / 36;
      const u = x * TAU;
      const edge = Math.sin(Math.PI * x);
      const inWave =
        voice === 1 || scan === 1
          ? 0
          : Math.sin(4 * u - t * 3 + shift) *
            (0.68 + 0.32 * Math.cos(3 * u + 2 * t));
      const outWave =
        voice === 0 || scan === 1
          ? 0
          : Math.sin(2 * u - t * 4 + shift) * 0.8 +
            Math.cos(u + t * 2 + shift) * 0.2;
      const moving =
        scan === 0
          ? 0
          : Math.sin(u - t * 2 + shift) * (0.62 + 0.38 * Math.cos(u - t * 2));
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
  const blinkAmount = useDerivedValue(() => {
    if (portraitMotion) return portraitMotion.blink.value;
    const t = phase.value;
    return Math.max(0, Math.min(1, (t - 4) / 0.12, (4.46 - t) / 0.23));
  });
  const gaze = useDerivedValue(() => {
    const blink = blinkAmount.value;
    const glance =
      portraitMotion?.gazeX.value ??
      (searching.value ? searching.value * 4 * Math.sin(phase.value * 2) : 0);
    const y =
      130 +
      (portraitMotion?.gazeY.value ?? 0) -
      (1 - reply.value) * amplitude.value * 3;
    return { left: 117 + glance, right: 163 + glance, y, blink };
  });
  const eyes = useAnimatedProps(() => {
    const { left, right, y, blink } = gaze.value;
    const arch = blink * blink;
    const width = 0.01 + 9 * arch;
    const bottom = y + 6 - 3 * blink;
    const top = y - 6 + 6 * blink - 5 * arch;
    const control = 2 * top - bottom;
    return {
      strokeWidth: 12 - 6 * blink,
      d: `M${left - width} ${bottom} Q${left} ${control} ${left + width} ${bottom} M${right - width} ${bottom} Q${right} ${control} ${right + width} ${bottom}`,
    };
  });
  const glints = useAnimatedProps(() => {
    const { left, right, y, blink } = gaze.value;
    return {
      opacity: Math.max(0, 1 - 3 * blink),
      d: `M${left - 1.5} ${y - 5} v0.5 M${right - 1.5} ${y - 5} v0.5`,
    };
  });
  return (
    <>
      <AnimatedPath
        animatedProps={eyes}
        stroke="#07554F"
        strokeLinecap="round"
        fill="none"
      />
      <AnimatedPath
        animatedProps={glints}
        stroke="white"
        strokeWidth={4}
        strokeLinecap="round"
        fill="none"
      />
    </>
  );
}

export const VoiceStage = memo(function VoiceStage({
  status,
  muted = false,
  label,
  levels,
  compact,
  largeText,
  portraitSize,
  mini = false,
  faceSize,
  stageWidth = 288,
  topInset = 0,
  canInterrupt = false,
  portraitMotion,
  tint,
}: {
  status: VoicePipelineStatus;
  muted?: boolean;
  label: string;
  levels: SharedValue<{ mic: number; bloom: number }>;
  compact: boolean;
  largeText: boolean;
  portraitSize?: number;
  mini?: boolean;
  faceSize?: number;
  stageWidth?: number;
  topInset?: number;
  canInterrupt?: boolean;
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
  const active = audio || waiting || muted;
  const size = portraitSize ?? faceSize ?? (compact ? 216 : 274);
  const small = size < 150;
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
      duration: reduced ? 0 : speaking ? 155 : 125,
    });
    searching.value = withTiming(waiting ? 1 : 0, {
      duration: reduced ? 0 : 150,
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
        duration: reduced ? 0 : rising ? 55 : 120,
      });
      speech.value = withTiming(speaking ? Math.min(1, next * 1.2) : 0, {
        duration: reduced ? 0 : speaking && rising ? 45 : 90,
        easing: Easing.out(Easing.quad),
      });
    },
    [audio, reduced, speaking],
  );

  const glint = useAnimatedStyle(() => ({
    transform: [{ rotate: `${connecting ? phase.value * 2 : 0}rad` }],
  }));

  const portrait = (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      style={[
        styles.art,
        portraitSize ? { width: size, height: size } : StyleSheet.absoluteFill,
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
        </Defs>
        <Circle cx="140" cy="140" r="140" fill={`url(#light${suffix})`} />
      </Svg>
      {[1, 0, 2].map((band) => (
        <Ribbon key={band} band={band} tint={tint} {...motion} />
      ))}
      <Svg
        style={StyleSheet.absoluteFill}
        viewBox="0 0 280 280"
        width="100%"
        height="100%"
      >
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
    <CallStage
      mini={mini}
      size={size}
      width={stageWidth}
      topInset={topInset}
      label={label}
      largeText={largeText}
      reduced={reduced}
      portrait={portrait}
      canInterrupt={canInterrupt}
    >
      {active && !muted && (!small || mini) && (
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
    </CallStage>
  );
});

function CallStage({
  mini,
  size,
  width,
  topInset,
  label,
  largeText,
  reduced,
  portrait,
  canInterrupt,
  children,
}: {
  mini: boolean;
  size: number;
  width: number;
  topInset: number;
  label: string;
  largeText: boolean;
  reduced: boolean;
  portrait: React.ReactNode;
  canInterrupt: boolean;
  children: React.ReactNode;
}) {
  const small = size < 150;
  const labelHeight = small ? 28 : 42;
  const labelTop = topInset + size + 8;
  const waveTop = labelTop + labelHeight + 4;
  const fullHeight = waveTop + (small ? 0 : 64);
  const waveWidth = Math.max(0, Math.min(72, width - (largeText ? 252 : 230)));
  const progress = useSharedValue(mini ? 1 : 0);
  useEffect(() => {
    progress.value = withTiming(mini ? 1 : 0, {
      duration: reduced ? 0 : 420,
      easing: Easing.inOut(Easing.cubic),
    });
  }, [mini, reduced, progress]);

  const frame = useAnimatedStyle(() => ({
    height: fullHeight + (70 - fullHeight) * progress.value,
  }));
  const pill = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.55, 1], [0, 0, 1]),
    transform: [{ scale: 0.9 + 0.1 * progress.value }],
  }));
  const face = useAnimatedStyle(() => {
    const p = progress.value;
    const side = size + (48 - size) * p;
    return {
      width: side,
      height: side,
      top: topInset + (17 - topInset) * p,
      transform: [{ translateX: (32 - width / 2) * p }],
    };
  });
  const title = useAnimatedStyle(() => {
    const p = progress.value;
    const font = small ? (largeText ? 18 : 16) : largeText ? 30 : 26;
    return {
      top: labelTop + (41 - labelHeight / 2 - labelTop) * p,
      width: width - (104 + waveWidth) * p,
      fontSize: font + ((largeText ? 18 : 16) - font) * p,
      transform: [{ translateX: (8 - waveWidth / 2) * p }],
    };
  });
  const labelFade = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.3, 0.91, 1], [1, 0, 0, 1]),
  }));
  const wave = useAnimatedStyle(() => ({
    top: waveTop + (25 - waveTop) * progress.value,
    width: width + (waveWidth - width) * progress.value,
    height: 64 - 32 * progress.value,
    opacity: interpolate(
      progress.value,
      [0, 0.38, 0.88, 1],
      [small ? 0 : 1, 0, 0, waveWidth >= 36 ? 1 : 0],
    ),
    transform: [
      { translateX: (width / 2 - 44 - waveWidth / 2) * progress.value },
    ],
  }));
  return (
    <Animated.View
      style={[styles.stage, { width }, frame]}
      pointerEvents="none"
    >
      <Animated.View style={[styles.pill, pill]}>
        {canInterrupt && (
          <Icon name="stop-circle" color={theme.green} size={26} />
        )}
      </Animated.View>
      <Animated.View style={[styles.layer, face]}>{portrait}</Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, styles.stage, labelFade]}>
        <Animated.Text
          key={label}
          entering={reduced ? undefined : FadeIn.duration(150)}
          accessibilityLiveRegion="polite"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            styles.layer,
            styles.label,
            { lineHeight: labelHeight },
            title,
          ]}
        >
          {label}
        </Animated.Text>
      </Animated.View>
      <Animated.View style={[styles.layer, wave]} accessible={false}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stage: { alignItems: "center" },
  layer: { position: "absolute" },
  pill: {
    position: "absolute",
    top: 12,
    width: "100%",
    height: 58,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingRight: 10,
    backgroundColor: "white",
    borderRadius: 29,
    borderWidth: 1,
    borderColor: "#CBE7DC",
    boxShadow: "0 4px 14px rgba(20,94,81,0.09)",
  },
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
});
