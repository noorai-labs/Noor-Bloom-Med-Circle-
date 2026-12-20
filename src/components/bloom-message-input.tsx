import React, { useCallback, useLayoutEffect, useRef } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { theme } from "../components";

const MAX_LINES = 4;

export function BloomMessageInput({
  value,
  placeholder,
  largeText,
  cursor,
  onChangeText,
  onFocus,
  onBlur,
}: {
  value: string;
  placeholder: string;
  largeText: boolean;
  cursor: SharedValue<number>;
  onChangeText: (text: string) => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  const fontSize = largeText ? 17 : 15;
  const lineHeight = largeText ? 24 : 22;
  const row = Math.ceil(lineHeight * fontScale);
  // Use the same text that sizes the composer to locate the current line.
  const mirror = useRef<React.ComponentRef<typeof Text>>(null);
  const width = useRef(1);
  const selection = useRef(0);
  const lines = useRef<readonly { text: string; width: number }[]>([]);
  const lookAt = useCallback(
    (index: number) => {
      let x = 0;
      if (Platform.OS === "web" && mirror.current instanceof HTMLElement) {
        const node = mirror.current.firstChild;
        if (
          !node ||
          node.nodeType !== Node.TEXT_NODE ||
          index > (node.textContent?.length ?? 0)
        )
          return;
        const range = document.createRange();
        range.setStart(node, index);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        if (rect.height)
          x = rect.left - mirror.current.getBoundingClientRect().left;
      } else {
        let remaining = index;
        for (const line of lines.current) {
          if (
            remaining <= line.text.length &&
            !line.text.slice(0, remaining).endsWith("\n")
          ) {
            x = (line.width * remaining) / Math.max(1, line.text.length);
            break;
          }
          remaining -= line.text.length;
        }
      }
      cursor.set(18 * Math.max(0, Math.min(1, x / width.current)) - 9);
    },
    [cursor],
  );
  useLayoutEffect(() => {
    if (!value) selection.current = 0;
    if (Platform.OS === "web")
      lookAt(Math.min(selection.current, value.length));
  }, [value, largeText, lookAt]);
  const font = { fontSize, lineHeight };
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: row,
        maxHeight: row * MAX_LINES,
        overflow: "hidden",
        marginVertical: Math.max(0, (46 - row) / 2),
      }}
      onLayout={(e) => {
        width.current = Math.max(1, e.nativeEvent.layout.width);
        lookAt(selection.current);
      }}
    >
      <Text
        ref={mirror}
        aria-hidden
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={[styles.metrics, font, styles.mirror]}
        onTextLayout={
          Platform.OS === "web"
            ? undefined
            : (e) => {
                lines.current = e.nativeEvent.lines;
                lookAt(selection.current);
              }
        }
      >
        {value + "\u200b"}
      </Text>
      <TextInput
        multiline
        scrollEnabled
        submitBehavior="newline"
        returnKeyType="default"
        value={value}
        onFocus={onFocus}
        onBlur={onBlur}
        onChangeText={onChangeText}
        onSelectionChange={(e) => {
          const target = e.currentTarget as unknown;
          selection.current =
            Platform.OS === "web" &&
            target instanceof HTMLTextAreaElement &&
            target.selectionDirection === "backward"
              ? target.selectionStart
              : e.nativeEvent.selection.end;
          lookAt(selection.current);
        }}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        underlineColorAndroid="transparent"
        style={[StyleSheet.absoluteFill, styles.metrics, font, styles.field]}
        accessibilityLabel="Message Bloom"
      />
    </View>
  );
}
const styles = StyleSheet.create({
  metrics: {
    padding: 0,
    margin: 0,
    borderWidth: 0,
    includeFontPadding: false,
    ...(Platform.OS === "web"
      ? ({ whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const)
      : {}),
  },
  mirror: { opacity: 0, flexShrink: 0, userSelect: "none" },
  field: {
    color: theme.ink,
    textAlignVertical: "top",
    ...(Platform.OS === "web"
      ? ({
          // The surrounding composer provides the focus ring.
          outlineStyle: "solid",
          outlineColor: "transparent",
          outlineWidth: 0,
          resize: "none",
          scrollbarWidth: "none",
        } as const)
      : {}),
  },
});
