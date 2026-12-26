import React, { useEffect, useState } from "react";
import {
  Platform,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { nextReveal } from "./reveal";
import type { ChatItem } from "./session";

const TICK_MS = 40;

export function ReplyBubble({
  item,
  reduced,
  style,
  textStyle,
  children,
}: {
  item: ChatItem;
  reduced: boolean;
  style: StyleProp<ViewStyle>;
  textStyle: StyleProp<TextStyle>;
  children: React.ReactNode;
}) {
  const { text } = item;
  const animate =
    !!item.fresh &&
    !item.mine &&
    !reduced &&
    !item.emergency &&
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
  return (
    <View
      accessibilityLiveRegion={
        item.fresh && Platform.OS === "web" ? "polite" : "none"
      }
      aria-busy={revealing || item.state === "streaming"}
      style={style}
    >
      {!!text && <Text style={textStyle}>{visible}</Text>}
      {!revealing && children}
    </View>
  );
}
