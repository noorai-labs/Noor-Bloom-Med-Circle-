import React from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { Icon, theme, Touch, useReducedMotion } from "../components";
import { SUPPORTED_VOICE_LANGUAGES } from "../voice-adapter";
import type { VoiceLanguage } from "../voice-types";

export const MENU_MOTION = {
  transitionProperty: "all",
  transitionDuration: 200,
  transitionTimingFunction: "ease-out",
} as const;

const SHORT_LANGUAGE: Record<VoiceLanguage, string> = {
  "en-IN": "EN",
  "hi-IN": "हि",
  "kn-IN": "ಕ",
  "ta-IN": "த",
  "te-IN": "తె",
};

// Android drops the round corners of a background added after mount, so the disc is always there and only fades.
export function ToolDisc({
  on,
  children,
}: {
  on: boolean;
  children: React.ReactNode;
}) {
  return (
    <View style={headerTools.disc}>
      <View style={[headerTools.mint, { opacity: on ? 1 : 0 }]} />
      {children}
    </View>
  );
}

export function LanguageTool({
  label,
  language,
  short,
  open,
  onPress,
}: {
  label: string;
  language: VoiceLanguage;
  short: boolean;
  open: boolean;
  onPress: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <Touch
      label={label}
      selected={open}
      onPress={onPress}
      style={[headerTools.tool, { paddingLeft: 18 }]}
    >
      <Text style={headerTools.label}>
        {short
          ? SHORT_LANGUAGE[language]
          : SUPPORTED_VOICE_LANGUAGES.find((l) => l.code === language)
              ?.nativeLabel}
      </Text>
      {!short && (
        <Animated.View
          style={[
            { transform: [{ rotate: open ? "180deg" : "0deg" }] },
            !reduced && MENU_MOTION,
          ]}
        >
          <Icon name="chevron-down" size={14} />
        </Animated.View>
      )}
    </Touch>
  );
}

export function LargeTextTool({
  label,
  on,
  onPress,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
}) {
  return (
    <Touch
      label={label}
      selected={on}
      onPress={onPress}
      style={headerTools.iconTool}
    >
      <ToolDisc on={on}>
        <Text
          style={[
            headerTools.label,
            { fontSize: 16, color: on ? theme.green : theme.ink },
          ]}
        >
          Aa
        </Text>
      </ToolDisc>
    </Touch>
  );
}

export const headerTools = StyleSheet.create({
  tools: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "white",
    borderRadius: 23,
    borderWidth: 1,
    borderColor: theme.border,
  },
  tool: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 11,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 22,
  },
  iconTool: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  disc: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  mint: {
    position: "absolute",
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: theme.mint,
  },
  divider: { height: 18, width: 1, backgroundColor: theme.border },
  label: { fontSize: 14, color: theme.ink, fontWeight: "600" },
});
