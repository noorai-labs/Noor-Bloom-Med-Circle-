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
  notes: 3500,
  search: 3250,
  sparkle: 1350,
};
export type GestureKind = keyof typeof gestureDuration;
const ink = "#116B60";
const AnimatedPath = Animated.createAnimatedComponent(Path);
const padSize = 42;
const lensSize = 40;
const padUnit = padSize / 34;

function ease(t: number, start: number, end: number) {
  "worklet";
  const p = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return p * p * (3 - 2 * p);
}

// The portrait and whichever prop is mounted share one finite animation.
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
      // Buddy faces us, so reading left to right travels toward screen left.
      const spread = t < 0.33 ? 0 : t < 0.59 ? 1 : 2;
      const local = t - 0.26 * spread;
      page = ease(local, 0.205, 0.32);
      glance = 8 - 16 * (ease(local, 0.084, 0.2) - page);
      if (t > 0.84) glance -= 8 * ease(t, 0.84, 0.94);
    } else if (kind === "coffee") {
      lift = ease(t, 0.21, 0.42) - ease(t, 0.61, 0.81);
      sip = ease(t, 0.41, 0.48) - ease(t, 0.57, 0.66);
      glance = 5 * (1 - lift);
    } else if (kind === "search") {
      sweep = ease(t, 0.16, 0.46) - 0.68 * ease(t, 0.56, 0.78);
      glance = -11 + 7 * sweep;
    } else if (kind === "notes") {
      const first = ease(t, 0.18, 0.44);
      const second = ease(t, 0.58, 0.81);
      lift = ease(t, 0.45, 0.57);
      x = 11 * (first - lift) + 8 * second;
      glance = 6 - x * 0.85;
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

// Thumb over the edge, with the rest of the hand curled underneath.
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
        { translateY: 9 * (1 - visible) + turn },
        { rotate: -2 * turn + 3 * (1 - visible) + "deg" },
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
    const curl = 36 - 11 * Math.cos(angle) - 8 * rise;
    return {
      opacity: ease(fraction, 0, 0.06) - ease(fraction, 0.94, 1),
      d: `M36 16 Q${curl} ${7 - 5 * rise} ${edge} ${10 - 6 * rise} L${edge} 21 L36 23Z`,
    };
  });
  return (
    <Animated.View
      aria-hidden
      pointerEvents="none"
      style={[styles.prop, styles.book, pose]}
    >
      <Svg width={72} height={40} viewBox="0 0 72 40">
        {/* The leaves turn behind the covers, over the top of the spine. */}
        <Path
          d="M13 10Q25 8 36 15Q47 8 59 10L58 24H14Z"
          fill="#FFFCED"
          stroke={ink}
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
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
    const { visible, lift, sip } = motion.value;
    return {
      opacity: visible,
      transform: [
        { translateX: 5 * (1 - lift) - 2 * sip },
        { translateY: 6 * (1 - visible) - 12 * lift - sip },
        { rotate: -2 * lift - 4 * sip + "deg" },
        { scale: 0.86 + 0.14 * visible },
      ],
    };
  });
  const steam = useAnimatedStyle(() => {
    const { t, lift } = motion.value;
    const drift = t < 0.5 ? t : t - 0.64;
    return {
      opacity: 0.58 * (1 - lift),
      transform: [
        { translateX: Math.sin(14 * drift) * 1.5 },
        { translateY: -16 * drift },
      ],
    };
  });
  return (
    <Animated.View
      aria-hidden
      pointerEvents="none"
      style={[styles.prop, styles.coffee, pose]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, steam]}>
        <Svg width={56} height={18}>
          <Path
            d="M34 16C39 12 30 10 35 6M40 17Q37 14 41 11"
            fill="none"
            stroke="#4C9486"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>
      <Svg width={56} height={42} viewBox="0 0 56 42">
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
        <Ellipse
          cx={27.5}
          cy={18}
          rx={14.5}
          ry={4.2}
          fill="#FFF7DC"
          stroke={ink}
          strokeWidth={1.6}
        />
        <Ellipse cx={27.5} cy={19} rx={11} ry={2.1} fill="#925735" />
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
    const y =
      5 * lift -
      3 * Math.sin(Math.PI * lift) +
      0.65 * Math.sin(x * 2.2) -
      2 * ease(t, 0.81, 0.86);
    return {
      transform: [
        { translateX: -x * padUnit },
        { translateY: y * padUnit },
        {
          rotate:
            -3 * Math.sin(x * 0.85) + 10 * Math.sin(Math.PI * lift) + "deg",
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
          {/* The pencil pivots at the hidden tip on Buddy's side of the pad. */}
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
              <Hand x={2} y={9} angle={12} size={0.9} />
            </Svg>
          </Animated.View>
          <View style={styles.padCover}>
            <Svg width={padSize} height={padSize} viewBox="0 0 34 34">
              <Path
                d="M6 10Q6 7 9 7H25Q28 7 28 10L27 27Q27 30 24 30H10Q7 30 7 27Z"
                fill="#FFFBEA"
                stroke={ink}
                strokeWidth={1.4}
              />
              <Path
                d="M5 11Q5 9 8 9H26Q29 9 29 11L28 28Q28 31 25 31H9Q6 31 6 28Z"
                fill="#8BDCC3"
                stroke={ink}
                strokeWidth={1.5}
              />
              <Path d="M23 10L22 30" stroke="#197D6D" strokeWidth={2.1} />
              <Path
                d="M10 6V11M15 6V11M20 6V11M25 6V11"
                stroke={ink}
                strokeWidth={2}
                strokeLinecap="round"
              />
              <Path
                d="M15 17V24M11.5 20.5H18.5"
                stroke={ink}
                strokeWidth={2.7}
                strokeLinecap="round"
              />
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
  padCover: { position: "relative", zIndex: 1 },
  pencil: {
    position: "absolute",
    width: 54 * padUnit,
    height: 54 * padUnit,
    left: -6 * padUnit,
    top: -14 * padUnit,
  },
  search: { left: 13, bottom: 11, width: lensSize, height: lensSize },
  sparkle: { top: 12, right: 14, width: 34, height: 34 },
});
