import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Ellipse, G, Path } from "react-native-svg";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

export const gestureDuration = {
  book: 7700,
  coffee: 4300,
  notes: 5600,
  search: 3250,
  sparkle: 1350,
};
export type GestureKind = keyof typeof gestureDuration;
const ink = "#116B60";
const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const padSize = 42;
const lensSize = 40;
const padUnit = padSize / 34;

function ease(t: number, start: number, end: number) {
  "worklet";
  const p = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return p * p * (3 - 2 * p);
}

export function useBuddyGesture(kind: GestureKind | null) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(0);
    if (!kind) return;
    progress.set(
      withTiming(1, {
        duration: gestureDuration[kind],
        easing: Easing.linear,
      }),
    );
    return () => cancelAnimation(progress);
  }, [kind, progress]);

  return useDerivedValue(() => {
    const t = progress.value;
    const visible = ease(t, 0, 0.16) - ease(t, 0.82, 1);
    let sweep = 0,
      lift = 0,
      x = 0,
      glance = 0,
      sip = 0,
      page = 0;
    if (kind === "book") {
      const spread = t < 0.33 ? 0 : t < 0.59 ? 1 : 2;
      const local = t - 0.26 * spread;
      page = ease(local, 0.215, 0.32);
      const firstLine = ease(local, 0.07, 0.123);
      const nextLine = ease(local, 0.123, 0.162);
      const secondLine = ease(local, 0.162, 0.215);
      glance = 5 - 10 * (firstLine - nextLine + secondLine - page);
      lift = nextLine - page;
      glance *= 1 - ease(t, 0.84, 0.98);
    } else if (kind === "coffee") {
      lift = ease(t, 0.16, 0.4) - ease(t, 0.65, 0.87);
      sip = ease(t, 0.4, 0.51) - ease(t, 0.56, 0.65);
      glance = 5 * (1 - lift);
    } else if (kind === "search") {
      sweep = ease(t, 0.16, 0.46) - 0.68 * ease(t, 0.56, 0.78);
      glance = -11 + 7 * sweep;
    } else if (kind === "notes") {
      const first = ease(t, 0.14, 0.34);
      const second = ease(t, 0.405, 0.59);
      const third = ease(t, 0.655, 0.83);
      lift = ease(t, 0.34, 0.405) + ease(t, 0.59, 0.655);
      sweep = 13 * first + 11 * second + 8 * third;
      x = sweep - 13 * Math.min(1, lift) - 11 * Math.max(0, lift - 1);
      glance = x - 6;
    }
    return {
      t,
      visible,
      sweep,
      lift,
      x,
      sip,
      page,
      gaze: visible * glance,
    };
  });
}

type Motion = ReturnType<typeof useBuddyGesture>;

function Hand({
  x,
  y,
  right = false,
  angle = 0,
  size = 1,
}: {
  x: number;
  y: number;
  right?: boolean;
  angle?: number;
  size?: number;
}) {
  return (
    <G
      transform={`translate(${x} ${y}) rotate(${angle}) scale(${right ? -size : size} ${size})`}
    >
      <Path
        d="M-1 -4Q3 -9 5 -6Q6 -4 3 -2Q7 0 4 4Q1 8 -4 5Q-8 3 -6 -1Q-5 -4 -1 -4Z"
        fill="#DDFFF2"
        stroke={ink}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <Path
        d="M3 -2L1 -1M4 2L2 3"
        stroke="#409786"
        strokeWidth={1.2}
        strokeLinecap="round"
      />
    </G>
  );
}

function ReadingBook({ motion }: { motion: Motion }) {
  const pose = useAnimatedStyle(() => {
    const { page, visible } = motion.value;
    const turn = Math.sin(Math.PI * page);
    return {
      opacity: visible,
      transform: [
        { translateY: 9 * (1 - visible) + turn - 0.7 * motion.value.lift },
        { rotate: -2 * turn + 3 * (1 - visible) + 0.12 * motion.value.gaze + "deg" },
        { scale: 0.86 + 0.14 * visible },
      ],
    };
  });
  const page = useAnimatedProps(() => {
    const fraction = motion.value.page;
    if (fraction === 0 || fraction === 1) return { opacity: 0, d: "M0 0" };
    const angle = Math.PI * fraction;
    const rise = Math.sin(angle);
    const edge = 36 - 22 * Math.cos(angle);
    const curl = (edge + 36) / 2 - 9 * rise;
    const corner = edge - 4 * rise;
    return {
      opacity: ease(fraction, 0, 0.06) - ease(fraction, 0.94, 1),
      d: `M36 16 Q${curl} ${7 - 6 * rise} ${corner} ${10 - 7 * rise} Q${edge + 3 * rise} 11 ${edge} 21 L36 23Z`,
    };
  });
  return (
    <Animated.View
      aria-hidden
      pointerEvents="none"
      style={[styles.prop, styles.book, pose]}
    >
      <Svg width={72} height={40} viewBox="0 0 72 40">
        <Path
          d="M13 10Q25 8 36 15Q47 8 59 10L58 24H14Z"
          fill="#FFFCED"
          stroke={ink}
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
        <Path d="M14 12Q26 10 36 17Q46 10 58 12" stroke="#D1BD8F" strokeWidth={1} fill="none" />
        <AnimatedPath
          animatedProps={page}
          fill="#FFF9DA"
          stroke="#78AB9F"
          strokeWidth={1.25}
        />
        <Path
          d="M10 13L33 18H39L62 13L60 32L39 37H33L12 32Z"
          fill="#2B9A88"
          stroke={ink}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
        <Path d="M39 19L61 14L59 31L39 36Z" fill="#13796E" />
        <Path d="M33 18H39V37H33Z" fill={ink} />
        <Path d="M34 22h4M34 33h4" stroke="#F9CD72" strokeWidth={1.4} />
        <Path d="M19 15L24 16V25L21.5 23L19 24Z" fill="#FFCF69" />
        <Path d="M49 29C39 24 46 20 49 23C52 18 58 23 49 29Z" fill="#FFF3C9" />
        <Hand x={11} y={25} />
        <Hand x={61} y={25} right />
      </Svg>
    </Animated.View>
  );
}

function CoffeeBreak({ motion }: { motion: Motion }) {
  const pose = useAnimatedStyle(() => {
    const { t, visible, lift, sip } = motion.value;
    const arc = Math.sin(Math.PI * lift);
    const settle = ease(t, 0.84, 0.88) - ease(t, 0.88, 0.95);
    return {
      opacity: visible,
      transform: [
        { translateX: 6 * (1 - lift) - 2 * arc + sip },
        { translateY: 5 * (1 - visible) - 12 * lift - 1.5 * arc - 2 * sip + settle },
        { rotate: 2 * arc - 9 * sip + "deg" },
        { scaleY: 1 - 0.12 * sip },
      ],
    };
  });
  const rim = useAnimatedProps(() => ({ ry: 4.2 - 3 * motion.value.sip }));
  const coffee = useAnimatedProps(() => {
    const { t, sip } = motion.value;
    const remaining = 1 - 0.25 * ease(t, 0.51, 0.66);
    return { cy: 19 - sip, ry: 2.1 * remaining * (1 - sip), rx: 11 * remaining };
  });
  const steam = useAnimatedProps(() => {
    const { t, lift } = motion.value;
    const sway = 2.5 * Math.sin(17 * t);
    const curl = 2 * Math.sin(21 * t + 1);
    return {
      opacity: (0.5 + 0.1 * Math.sin(14 * t)) * (1 - lift),
      d: `M24 15 C${19 + sway} 10 ${30 + curl} 8 ${23 + sway} 2 M31 15 C${35 + curl} 12 ${27 - sway} 9 ${32 + curl} 5`,
    };
  });
  return (
    <Animated.View
      aria-hidden
      pointerEvents="none"
      style={[styles.prop, styles.coffee, pose]}
    >
      <Svg width={56} height={42} viewBox="0 0 56 42">
        <AnimatedPath animatedProps={steam} fill="none" stroke="#4C9486" strokeWidth={1.5} strokeLinecap="round" />
        <Path
          d="M40 21C53 16 53 34 39 31"
          fill="none"
          stroke={ink}
          strokeWidth={4}
        />
        <Path
          d="M40 21C53 16 53 34 39 31"
          fill="none"
          stroke="#FFD476"
          strokeWidth={1.5}
        />
        <Path
          d="M13 18L15 31Q16 38 27 38Q39 38 40 31L42 18Z"
          fill="#FFD477"
          stroke={ink}
          strokeWidth={1.7}
        />
        <Path d="M17 22L18 30" stroke="#FFF4C8" strokeWidth={2} strokeLinecap="round" />
        <AnimatedEllipse
          animatedProps={rim}
          cx={27.5}
          cy={18}
          rx={14.5}
          fill="#FFF7DC"
          stroke={ink}
          strokeWidth={1.6}
        />
        <AnimatedEllipse animatedProps={coffee} cx={27.5} fill="#925735" />
        <Path d="M27 33C17 27 25 23 27 27C30 23 37 27 27 33Z" fill={ink} />
        <Hand x={13} y={29} />
        <Hand x={44} y={29} right />
      </Svg>
    </Animated.View>
  );
}

type GestureProps = { kind: GestureKind; motion: Motion };

export function BuddyGesture({ kind, motion }: GestureProps) {
  if (kind === "book") return <ReadingBook motion={motion} />;
  if (kind === "coffee") return <CoffeeBreak motion={motion} />;
  return <SmallProp kind={kind} motion={motion} />;
}

function penHeight(x: number) {
  "worklet";
  return 0.85 * Math.sin(x * 2.5) + 0.45 * Math.sin(x * 4.5);
}

function Handwriting({ motion }: { motion: Motion }) {
  const inkProps = useAnimatedProps(() => {
    const { sweep } = motion.value;
    let d = "M10 15";
    for (let i = 1; i <= Math.ceil(sweep * 4); i++) {
      const distance = Math.min(sweep, i / 4);
      const row = distance <= 13 ? 0 : distance <= 24 ? 1 : 2;
      const x = distance - [0, 13, 24][row];
      if (x <= 0.25 && row) d += ` M10 ${15 + 5 * row}`;
      d += ` L${10 + x} ${15 + 5 * row + penHeight(x)}`;
    }
    return { d };
  });
  return <AnimatedPath animatedProps={inkProps} stroke={ink} strokeWidth={1.15} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
}

function SmallProp({ kind, motion }: GestureProps) {
  const reveal = useAnimatedStyle(() => {
    const { t, visible, sweep, lift } = motion.value;
    const search = kind === "search";
    const tilt =
      kind === "notes"
        ? 12 - 5 * visible - 2 * lift
        : search
          ? -12 + 19 * sweep
          : 0;
    return {
      opacity: visible,
      transform: [
        { translateX: search ? 3.5 * sweep : 0 },
        {
          translateY:
            (1 - visible) * 5 +
            (search ? 3.5 * sweep - Math.sin(t * Math.PI * 2) : 0),
        },
        { rotate: tilt + "deg" },
        { scale: 0.62 + 0.38 * visible + (search ? 0.07 * sweep : 0) },
      ],
    };
  });
  const detail = useAnimatedStyle(() => {
    const { t, x, lift, sweep } = motion.value;
    if (kind === "search")
      return { transform: [{ translateX: 3 - 6 * sweep }] };
    if (kind === "sparkle") {
      return { transform: [{ scale: 0.72 + 0.4 * Math.sin(t * Math.PI * 3) }] };
    }
    const raised = Math.abs(Math.sin(Math.PI * lift));
    const y = 2 + 5 * lift + penHeight(x) * (1 - raised) -
      4 * raised - 3 * (1 - ease(t, 0.06, 0.14) + ease(t, 0.83, 0.9));
    return {
      transform: [
        { translateX: (x - 11) * padUnit },
        { translateY: y * padUnit },
        {
          rotate:
            -3 * Math.sin(x * 0.85) + 10 * raised + "deg",
        },
      ],
    };
  });
  return (
    <Animated.View
      aria-hidden
      pointerEvents="none"
      style={[styles.prop, styles[kind], reveal]}
    >
      {kind === "notes" ? (
        <>
          <Animated.View style={[styles.pencil, detail]}>
            <Svg
              width={54 * padUnit}
              height={54 * padUnit}
              viewBox="-6 -14 54 54"
            >
              <Path
                d="M21 13L16 13L-3 5Q-5 3 -1 1L18 9Z"
                fill="#FFD071"
                stroke="#895C22"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <Path d="M0 2L-1.5 5.5" stroke="#FFF2C2" strokeWidth="1.8" />
              <Path d="M16 12.5L18 9.8L21 13Z" fill="#FFE6BD" />
              <Path d="M19 12.8L20 11.5L21 13Z" fill={ink} />
              <Hand x={6} y={9} angle={12} size={0.9} />
            </Svg>
          </Animated.View>
          <View>
            <Svg width={padSize} height={padSize} viewBox="0 0 34 34">
              <Path
                d="M6 10Q6 7 9 7H25Q28 7 28 10L27 27Q27 30 24 30H10Q7 30 7 27Z"
                fill="#8BDCC3"
                stroke={ink}
                strokeWidth={1.4}
              />
              <Path
                d="M5 11Q5 9 8 9H26Q29 9 29 11L28 28Q28 31 25 31H9Q6 31 6 28Z"
                fill="#FFFBEA"
                stroke={ink}
                strokeWidth={1.5}
              />
              <Path d="M9 17H25M9 22H25M9 27H25" stroke="#C1DDCF" strokeWidth={0.8} />
              <Path
                d="M10 6V11M15 6V11M20 6V11M25 6V11"
                stroke={ink}
                strokeWidth={2}
                strokeLinecap="round"
              />
              <Handwriting motion={motion} />
              <Hand x={27} y={22} right angle={8} size={0.86} />
            </Svg>
          </View>
        </>
      ) : kind === "search" ? (
        <>
          <Svg width={lensSize} height={lensSize} viewBox="0 0 34 34">
            <Path
              d="M13 21l-9 9"
              stroke={ink}
              strokeWidth="5"
              strokeLinecap="round"
            />
            <Path d="M12 22l-1.7 1.7" stroke="#FFD071" strokeWidth="5" />
            <Circle
              cx="20"
              cy="14"
              r="10.5"
              fill="#C9F5ED"
              fillOpacity="0.8"
              stroke={ink}
              strokeWidth="2.4"
            />
            <Path
              d="M15 21Q23 24 28 15"
              fill="none"
              stroke="#7CCFC0"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <Hand x={8.5} y={25.5} angle={-28} size={0.92} />
          </Svg>
          <Animated.View style={[StyleSheet.absoluteFill, detail]}>
            <Svg width={lensSize} height={lensSize} viewBox="0 0 34 34">
              <Path
                d="M16 13q1-5 6-5"
                fill="none"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </Svg>
          </Animated.View>
        </>
      ) : (
        <Animated.View style={detail}>
          <Svg width={34} height={34} viewBox="0 0 34 34">
            <Path
              d="M19 3Q20 13 29 14Q20 15 19 25Q18 15 9 14Q18 13 19 3Z"
              fill="#FFBF43"
              stroke="#BC781D"
              strokeWidth="1.2"
            />
            <Path
              d="M7 19Q8 24 13 25Q8 26 7 31Q6 26 1 25Q6 24 7 19Z"
              fill={ink}
            />
          </Svg>
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  prop: { position: "absolute" },
  book: { left: 17, top: 56, width: 72, height: 40 },
  coffee: { left: 25, top: 54, width: 56, height: 42 },
  notes: { left: 35, bottom: 5, width: padSize, height: padSize },
  pencil: {
    position: "absolute",
    zIndex: 1,
    width: 54 * padUnit,
    height: 54 * padUnit,
    left: -6 * padUnit,
    top: -14 * padUnit,
  },
  search: { left: 13, bottom: 11, width: lensSize, height: lensSize },
  sparkle: { top: 12, right: 14, width: 34, height: 34 },
});
