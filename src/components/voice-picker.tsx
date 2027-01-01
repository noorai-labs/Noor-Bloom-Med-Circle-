import React, { useCallback, useEffect, useRef, useState } from "react";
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
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import Breathing, { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Icon, theme, useReducedMotion } from "../components";
import type { ChatCopy } from "../chat/copy";
import {
  SAMPLE_LEVELS,
  SAMPLE_STEP,
  VOICE_SAMPLES,
} from "../chat/voice-samples";
import { SUPPORTED_VOICE_LANGUAGES } from "../voice-adapter";
import type { VoiceChoice } from "../voice-live/api";
import type { VoiceLanguage } from "../voice-types";
import { headerTools, LanguageTool, MENU_MOTION } from "./header-tools";
import { SegmentedControl } from "./segmented-control";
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

const APPEAR = {
  animationName: { from: { opacity: 0 }, to: { opacity: 1 } },
  animationDuration: 220,
  animationTimingFunction: "ease-out",
} as const;

const BARS = 26;
/** The sample's loudness squeezed into a fixed number of bars, 0-9 each. */
const bars = (levels = "") =>
  Array.from({ length: BARS }, (_, i) => {
    const part = levels.slice(
      Math.floor((i * levels.length) / BARS),
      Math.ceil(((i + 1) * levels.length) / BARS),
    );
    return (
      [...part].reduce((sum, n) => sum + Number(n), 0) / (part.length || 1)
    );
  });

type PagerProps = {
  copy: ChatCopy;
  /** The language Bloom speaks. The words on screen stay in the chat's language. */
  language: VoiceLanguage;
  largeText: boolean;
  voices: VoiceChoice[];
  current: string;
  /** The person went to another voice. */
  onVoice: (voice: VoiceChoice) => void;
  onConfirm: (id: string) => void;
};

/** Full-screen voice choice. Swiping only previews; nothing is saved until confirm. */
export function VoicePicker({
  languages,
  onLanguage,
  onClose,
  ...pager
}: PagerProps & {
  languages: VoiceLanguage[];
  onLanguage: (language: VoiceLanguage) => void;
  onClose: () => void;
}) {
  const { copy, language, largeText, voices } = pager;
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const heading = useRef<React.ComponentRef<typeof View>>(null);
  const [choosingLanguage, setChoosingLanguage] = useState(false);
  useEffect(() => {
    if (WEB) heading.current?.focus();
    else if (heading.current)
      AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
  }, []);
  const named = SUPPORTED_VOICE_LANGUAGES.filter((l) =>
    languages.includes(l.code),
  );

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
          <Text
            style={[
              styles.title,
              largeText && { fontSize: 26, lineHeight: 45 },
            ]}
          >
            {copy.chooseVoice}
          </Text>
        </View>
        {named.length > 1 && (
          <View style={headerTools.tools}>
            <LanguageTool
              label={copy.language}
              language={language}
              short={false}
              open={choosingLanguage}
              onPress={() => setChoosingLanguage(!choosingLanguage)}
            />
          </View>
        )}
        <Pressable
          role="button"
          accessibilityLabel={copy.cancel}
          onPress={onClose}
          style={({ pressed }) => [styles.round, pressed && styles.faint]}
        >
          <Icon name="close" size={26} color={theme.ink} />
        </Pressable>
      </View>
      <View style={{ flex: 1 }}>
        <VoicePager
          // Another language, or a list that changes while open, starts afresh.
          key={language + voices.map((v) => v.id).join()}
          {...pager}
        />
        <Breathing.View
          pointerEvents={choosingLanguage ? "auto" : "none"}
          aria-hidden={!choosingLanguage}
          style={[
            styles.languages,
            {
              opacity: choosingLanguage ? 1 : 0,
              transform: [{ translateY: choosingLanguage ? 0 : -8 }],
            },
            // Keeps the closed choices out of the Tab order.
            WEB &&
              ({
                visibility: choosingLanguage ? "visible" : "hidden",
              } as object),
            !reduced && MENU_MOTION,
          ]}
        >
          <SegmentedControl
            fontSize={14}
            filters={named.map((l) => l.nativeLabel)}
            accessibilityLabels={Object.fromEntries(
              named.map((l) => [l.nativeLabel, l.label]),
            )}
            filter={named.find((l) => l.code === language)?.nativeLabel ?? ""}
            setFilter={(label) => {
              onLanguage(named.find((l) => l.nativeLabel === label)!.code);
              setChoosingLanguage(false);
            }}
          />
        </Breathing.View>
      </View>
    </View>
  );
}

function VoicePager({
  copy,
  language,
  largeText,
  voices,
  current,
  onVoice,
  onConfirm,
}: PagerProps) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const levels = useSharedValue({ mic: 0, bloom: 0 });
  const pager = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      voices.findIndex((v) => v.id === current),
    ),
  );
  const player = useAudioPlayer(null, { updateInterval: 100 });
  const { playing, currentTime, duration } = useAudioPlayerStatus(player);
  const sampleId = voices[index]?.id || "default";
  const sample = VOICE_SAMPLES[language]?.[sampleId];
  const loudness = SAMPLE_LEVELS[language]?.[sampleId];
  useEffect(() => {
    if (!playing || !loudness) return;
    const timer = setInterval(() => {
      const at = Math.floor(player.currentTime / SAMPLE_STEP);
      // VoiceStage boosts live call levels, which are far quieter than 0-1.
      const level = Number(loudness[at] ?? 0) / 9;
      levels.set({ mic: 0, bloom: level ** 2 / 5 });
    }, SAMPLE_STEP * 1000);
    return () => {
      clearInterval(timer);
      levels.set({ mic: 0, bloom: 0 });
    };
  }, [playing, loudness, levels, player]);
  const play = useCallback(() => {
    if (!sample) return;
    player.replace(sample);
    player.play();
  }, [player, sample]);
  // The voice on screen plays by itself, on opening and after every switch.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      // Speaking over a screen reader would hide the voice's name.
      if (!WEB && (await AccessibilityInfo.isScreenReaderEnabled())) return;
      if (live) play();
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
      player.pause();
    };
  }, [index, play, player]);
  const progress =
    playing && duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const width = Math.min(window.width - insets.left - insets.right, 720);
  const height = window.height - insets.top - insets.bottom;
  const orb = Math.round(
    Math.max(96, Math.min(width * 0.62, height - 400, 280)),
  );
  const page = Math.round(orb * 0.9);
  const [x] = useState(() => new Animated.Value(index * page));
  // The default voice has no name of its own.
  const nameOf = (v: VoiceChoice) => (v.id ? v.label : "Bloom");
  const noteOf = (v: VoiceChoice) =>
    v.id ? (v.gender ? copy[v.gender] : " ") : copy.defaultVoice;
  const describe = (v?: VoiceChoice) =>
    v ? (nameOf(v) + ", " + noteOf(v)).replace(/,\s*$/, "") : "";

  function step(by: number) {
    if (!voices[index + by]) return;
    pager.current?.scrollTo({ x: (index + by) * page, animated: !reduced });
    AccessibilityInfo.announceForAccessibility(describe(voices[index + by]));
  }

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
    <>
      {!voice ? (
        <ActivityIndicator color={theme.green} style={{ flex: 1 }} />
      ) : (
        <>
          <Breathing.ScrollView
            style={[{ flex: 1 }, !reduced && APPEAR]}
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
                  listener: ({ nativeEvent }: { nativeEvent: any }) => {
                    const next = Math.max(
                      0,
                      Math.min(
                        voices.length - 1,
                        Math.round(nativeEvent.contentOffset.x / page),
                      ),
                    );
                    if (next === index) return;
                    setIndex(next);
                    onVoice(voices[next]);
                  },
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
                          status={playing && i === index ? "speaking" : "idle"}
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
                <Text
                  style={[
                    styles.name,
                    largeText && { fontSize: 34, lineHeight: 44 },
                  ]}
                >
                  {nameOf(voice)}
                </Text>
                <Text
                  style={[
                    styles.note,
                    largeText && { fontSize: 20, lineHeight: 34 },
                  ]}
                >
                  {noteOf(voice)}
                </Text>
              </View>
              {arrow(1)}
            </View>
            <View aria-hidden style={styles.dots}>
              {voices.map((v, i) => (
                <Breathing.View
                  key={v.id}
                  style={[
                    styles.dot,
                    !reduced && MENU_MOTION,
                    i === index && styles.dotOn,
                  ]}
                />
              ))}
            </View>
            {!!sample && (
              <Pressable
                role="button"
                accessibilityLabel={playing ? copy.stopVoice : copy.hearVoice}
                onPress={playing ? () => player.pause() : play}
                style={({ pressed }) => [
                  styles.player,
                  pressed && { backgroundColor: theme.mint },
                ]}
              >
                <View style={styles.play}>
                  <Icon
                    name={playing ? "stop" : "play"}
                    size={18}
                    color="white"
                  />
                </View>
                <View aria-hidden style={styles.wave}>
                  {bars(loudness).map((level, i) => (
                    <View
                      key={i}
                      style={[
                        styles.bar,
                        { height: 4 + level * 2.6 },
                        i / BARS < progress && {
                          backgroundColor: theme.green,
                        },
                      ]}
                    />
                  ))}
                </View>
              </Pressable>
            )}
          </Breathing.ScrollView>
          <View style={styles.footer}>
            <Button title={copy.useVoice} onPress={() => onConfirm(voice.id)} />
          </View>
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  header: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 24,
    paddingRight: 12,
  },
  languages: {
    position: "absolute",
    top: 0,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  heading: { flex: 1, minWidth: 0, outlineWidth: 0, outlineStyle: "solid" },
  title: {
    fontSize: 22,
    lineHeight: 38,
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
    lineHeight: 36,
    fontWeight: "700",
    letterSpacing: -0.6,
    color: theme.ink,
  },
  note: {
    marginTop: 2,
    textAlign: "center",
    fontSize: 16,
    lineHeight: 28,
    color: theme.muted,
  },
  dots: { flexDirection: "row", gap: 8 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#C9D6D3",
  },
  dotOn: { width: 22, backgroundColor: theme.green },
  player: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 6,
    paddingRight: 22,
    borderRadius: 30,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: "white",
    boxShadow: "0 1px 2px #0F2A220A, 0 6px 18px #0F2A2212",
  },
  play: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.green,
  },
  wave: { height: 28, flexDirection: "row", alignItems: "center", gap: 3 },
  bar: { width: 3, borderRadius: 1.5, backgroundColor: "#B4D3CB" },
  footer: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingTop: 8,
  },
});
