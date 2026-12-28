import React, { useEffect, useState } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import Animated, { type CSSStyle } from "react-native-reanimated";
import Svg, { Circle, Ellipse, Path } from "react-native-svg";
import { indicLine, theme } from "../components";
import { nextReveal } from "./reveal";
import type { ChatItem } from "./session";

const TICK_MS = 40;
const DOT_MS = 1200;
export const FACE_SIZE = 32;
export const USER_FACE_SIZE = 26;

const ENTER: CSSStyle<ViewStyle> = {
  animationName: {
    from: { opacity: 0, transform: [{ translateY: 8 }] },
    to: { opacity: 1, transform: [{ translateY: 0 }] },
  },
  animationDuration: 200,
  animationTimingFunction: "ease-out",
};
const PULSE: CSSStyle<ViewStyle> = {
  animationName: {
    "0%": { opacity: 0.35, transform: [{ translateY: 0 }] },
    "30%": { opacity: 1, transform: [{ translateY: -3 }] },
    "60%": { opacity: 0.35, transform: [{ translateY: 0 }] },
    "100%": { opacity: 0.35, transform: [{ translateY: 0 }] },
  },
  animationDuration: DOT_MS,
  animationIterationCount: "infinite",
  animationTimingFunction: "ease-in-out",
};
// Staggered from inside the cycle, so no dot waits at full strength first.
const PULSES = [0, 1, 2].map((i) => ({
  ...PULSE,
  animationDelay: i * 160 - DOT_MS,
}));

/** A still Bloom face for replies above the newest one. */
export function BloomFace() {
  return (
    <Svg aria-hidden width={FACE_SIZE} height={FACE_SIZE} viewBox="0 0 32 32">
      <Circle cx={16} cy={16} r={15} fill={theme.mint} />
      <Circle cx={16} cy={16} r={11} fill="white" stroke="#A9DACB" />
      <Ellipse cx={12.6} cy={15} rx={1.3} ry={2} fill="#3E6A62" />
      <Ellipse cx={19.4} cy={15} rx={1.3} ry={2} fill="#3E6A62" />
      <Path
        d="M13.4 19.2 Q16 21.4 18.6 19.2"
        fill="none"
        stroke="#3E6A62"
        strokeWidth={1.3}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function ReplyBubble({
  item,
  thinking,
  thinkingLabel,
  avatar,
  reduced,
  style,
  textStyle,
  children,
}: {
  item: ChatItem;
  thinking: boolean;
  thinkingLabel: string;
  avatar?: React.ReactNode;
  reduced: boolean;
  style: StyleProp<ViewStyle>;
  textStyle: StyleProp<TextStyle>;
  children?: React.ReactNode;
}) {
  const { text } = item;
  const live = !!item.fresh && !reduced && !item.emergency;
  const animate =
    live &&
    !item.mine &&
    (!item.state || item.state === "streaming") &&
    !item.actions?.some((action) => action.type === "sos");
  const [shown, setShown] = useState(0);
  const revealing = animate && shown < text.length;
  useEffect(() => {
    if (!revealing) return;
    const timer = setInterval(
      () => setShown((count) => nextReveal(text, count)),
      TICK_MS,
    );
    return () => clearInterval(timer);
  }, [revealing, text]);
  const visible = revealing ? text.slice(0, shown) : text;
  const waiting = thinking || (revealing && !shown);
  const { fontSize, lineHeight } = StyleSheet.flatten(textStyle) ?? {};
  return (
    <Animated.View
      style={[
        styles.row,
        item.mine && { justifyContent: "flex-end" },
        live && ENTER,
      ]}
    >
      {!item.mine && <View style={styles.face}>{avatar}</View>}
      <View
        accessibilityLiveRegion={
          item.fresh && !item.mine && Platform.OS === "web" ? "polite" : "none"
        }
        aria-busy={revealing || item.state === "streaming"}
        style={style}
      >
        {!!visible && (
          <Text style={[textStyle, indicLine(text, fontSize)]}>{visible}</Text>
        )}
        {waiting && (
          <View
            accessible
            accessibilityLabel={thinkingLabel}
            aria-hidden={Platform.OS === "web"}
            style={[styles.dots, { height: lineHeight }]}
          >
            {PULSES.map((pulse, i) => (
              <Animated.View key={i} style={[styles.dot, !reduced && pulse]} />
            ))}
          </View>
        )}
        {!revealing && !thinking && children}
      </View>
      {item.mine && (
        <View aria-hidden style={styles.userFace}>
          {avatar}
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  face: { width: FACE_SIZE, height: FACE_SIZE },
  userFace: { width: USER_FACE_SIZE, height: USER_FACE_SIZE },
  dots: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.green,
  },
});
