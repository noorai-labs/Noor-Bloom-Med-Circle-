import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Breathing, { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Button,
  Icon,
  indicLine,
  theme,
  useReducedMotion,
} from "../components";
import { COPY } from "../chat/copy";
import type { VoiceChoice } from "../voice-live/api";
import type { VoiceLanguage } from "../voice-types";
import { VoiceStage } from "./voice-stage";

const WEB = Platform.OS === "web";
const TINTS = ["#6DD6C2", "#86BDF0", "#F3BE6A", "#BBA6EF", "#F0A196"];
const BREATHE = {
  animationName: {
    from: { transform: [{ scale: 0.96 }] },
    to: { transform: [{ scale: 1.03 }] },
  },
  animationDuration: 2600,
  animationTimingFunction: "ease-in-out",
  animationIterationCount: "infinite",
  animationDirection: "alternate",
} as const;
// React Native Web ignores snapToInterval, so the browser does the snapping.
const SNAP = WEB
  ? {
      row: { scrollSnapType: "x mandatory" },
      page: { scrollSnapAlign: "center" },
    }
  : { row: {}, page: {} };

/** Full-screen voice choice. Swiping only previews; nothing is saved until confirm. */
export function VoicePicker({
  language,
  largeText,
  voices,
  current,
  onConfirm,
  onClose,
}: {
  language: VoiceLanguage;
  largeText: boolean;
  voices: VoiceChoice[];
  current: string;
  onConfirm: (id: string) => void;
  onClose: () => void;
}) {
  const copy = COPY[language];
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const levels = useSharedValue({ mic: 0, bloom: 0 });
  const heading = useRef<React.ComponentRef<typeof View>>(null);
  const pager = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      voices.findIndex((v) => v.id === current),
    ),
  );
  const width = Math.min(window.width - insets.left - insets.right, 720);
  const height = window.height - insets.top - insets.bottom;
  const orb = Math.round(
    Math.max(96, Math.min(width * 0.62, height - 330, 280)),
  );
  const page = Math.round(orb * 0.9);
  const [x] = useState(() => new Animated.Value(index * page));
  const describe = (v?: VoiceChoice) =>
    v ? v.label + (v.gender ? ", " + copy[v.gender] : "") : "";

  function step(by: number) {
    if (!voices[index + by]) return;
    pager.current?.scrollTo({ x: (index + by) * page, animated: !reduced });
    AccessibilityInfo.announceForAccessibility(describe(voices[index + by]));
  }

  useEffect(() => {
    if (WEB) heading.current?.focus();
    else if (heading.current)
      AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
  }, []);
  useEffect(() => {
    if (!WEB) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      step(e.key === "ArrowLeft" ? -1 : 1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const arrow = (by: 1 | -1) => {
    const disabled = !voices[index + by];
    return (
      <Pressable
        role="button"
        accessibilityLabel={by < 0 ? copy.previousVoice : copy.nextVoice}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => step(by)}
        style={({ pressed }) => [
          styles.round,
          { backgroundColor: theme.mint },
          (pressed || disabled) && styles.faint,
        ]}
      >
        <Icon
          name={by < 0 ? "chevron-back" : "chevron-forward"}
          color={theme.deep}
        />
      </Pressable>
    );
  };
  const voice = voices[index];

  return (
    <View
      style={[
        styles.screen,
        {
          paddingTop: insets.top + 8,
          paddingBottom: insets.bottom + 16,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <View style={styles.header}>
        <View
          ref={heading}
          accessible
          role="heading"
          tabIndex={-1}
          style={styles.heading}
        >
          <Text style={[styles.title, largeText && { fontSize: 26 }]}>
            {copy.chooseVoice}
          </Text>
        </View>
        <Pressable
          role="button"
          accessibilityLabel={copy.cancel}
          onPress={onClose}
          style={({ pressed }) => [styles.round, pressed && styles.faint]}
        >
          <Icon name="close" size={26} color={theme.ink} />
        </Pressable>
      </View>
      {!voice ? (
        <ActivityIndicator color={theme.green} style={{ flex: 1 }} />
      ) : (
        <>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[
              styles.body,
              { gap: height < 480 ? 8 : 20 },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <Animated.ScrollView
              ref={pager}
              horizontal
              tabIndex={-1}
              aria-hidden
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
              showsHorizontalScrollIndicator={false}
              snapToInterval={page}
              disableIntervalMomentum
              decelerationRate="fast"
              scrollEventThrottle={16}
              onContentSizeChange={() =>
                pager.current?.scrollTo({ x: index * page, animated: false })
              }
              onScroll={Animated.event(
                [{ nativeEvent: { contentOffset: { x } } }],
                {
                  useNativeDriver: !WEB,
                  listener: ({ nativeEvent }: { nativeEvent: any }) =>
                    setIndex(
                      Math.max(
                        0,
                        Math.min(
                          voices.length - 1,
                          Math.round(nativeEvent.contentOffset.x / page),
                        ),
                      ),
                    ),
                },
              )}
              style={[{ width, flexGrow: 0 }, SNAP.row as object]}
              contentContainerStyle={{ paddingHorizontal: (width - page) / 2 }}
            >
              {voices.map((v, i) => {
                const near = (side: number, far: number) =>
                  x.interpolate({
                    inputRange: [-2, -1, 0, 1, 2].map((d) => (i + d) * page),
                    outputRange: [far, side, 1, side, far],
                    extrapolate: "clamp",
                  });
                return (
                  <View
                    key={v.id}
                    style={[
                      { width: page, height: orb * 1.04 },
                      styles.page,
                      SNAP.page as object,
                    ]}
                  >
                    <Animated.View
                      style={{
                        opacity: near(0.45, 0),
                        transform: [{ scale: near(0.56, 0.4) }],
                      }}
                    >
                      <Breathing.View style={!reduced && BREATHE}>
                        <VoiceStage
                          portraitSize={orb}
                          tint={TINTS[i % TINTS.length]}
                          status="idle"
                          levels={levels}
                          label=""
                          compact
                          largeText={false}
                        />
                      </Breathing.View>
                    </Animated.View>
                  </View>
                );
              })}
            </Animated.ScrollView>
            <View style={styles.controls}>
              {arrow(-1)}
              <View
                style={styles.voice}
                {...(WEB
                  ? { "aria-live": "polite" }
                  : {
                      accessible: true,
                      accessibilityRole: "adjustable",
                      accessibilityLabel: copy.voiceOption,
                      accessibilityValue: { text: describe(voice) },
                      accessibilityActions: [
                        { name: "increment" },
                        { name: "decrement" },
                      ],
                      onAccessibilityAction: (e) =>
                        step(e.nativeEvent.actionName === "increment" ? 1 : -1),
                    })}
              >
                <Text style={[styles.name, largeText && { fontSize: 34 }]}>
                  {voice.label}
                </Text>
                <Text
                  style={[
                    styles.note,
                    largeText && { fontSize: 20, lineHeight: 28 },
                    voice.gender &&
                      indicLine(copy[voice.gender], largeText ? 20 : 16),
                  ]}
                >
                  {voice.gender ? copy[voice.gender] : " "}
                </Text>
              </View>
              {arrow(1)}
            </View>
            <View aria-hidden style={styles.dots}>
              {voices.map((v, i) => (
                <View
                  key={v.id}
                  style={[
                    styles.dot,
                    i === index && { backgroundColor: theme.green },
                  ]}
                />
              ))}
            </View>
          </ScrollView>
          <View style={styles.footer}>
            <Button title={copy.useVoice} onPress={() => onConfirm(voice.id)} />
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 24,
    paddingRight: 12,
  },
  heading: { flex: 1, minWidth: 0, outlineWidth: 0, outlineStyle: "solid" },
  title: {
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.4,
    color: theme.ink,
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  faint: { opacity: 0.4 },
  body: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
  },
  page: { alignItems: "center", justifyContent: "center" },
  controls: {
    width: "100%",
    maxWidth: 420,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  voice: { flex: 1, minWidth: 0, alignItems: "center", paddingHorizontal: 8 },
  name: {
    textAlign: "center",
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.6,
    color: theme.ink,
  },
  note: {
    marginTop: 2,
    textAlign: "center",
    fontSize: 16,
    lineHeight: 24,
    color: theme.muted,
  },
  dots: { flexDirection: "row", gap: 8 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#C9D6D3",
  },
  footer: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingTop: 8,
  },
});
