import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Dimensions,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { BloomMessageInput } from "../components/bloom-message-input";
import {
  BuddyGesture,
  gestureDuration,
  useBuddyGesture,
  type GestureKind,
} from "../components/buddy-gesture";
import { BlurTargetView, BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { SegmentedControl } from "../components/segmented-control";
import { VoiceStage } from "../components/voice-stage";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useSharedValue,
  useDerivedValue,
  useAnimatedStyle,
  type SharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { router, useFocusEffect } from "expo-router";
import { useIntroDock } from "../branding";
import { useClinic } from "../store";
import { Icon, Screen, theme, Touch, useReducedMotion } from "../components";
import { SUPPORTED_VOICE_LANGUAGES } from "../voice-adapter";
import { evaluatePatientKnowledge } from "../voice-context-engine";
import { VoiceModal } from "../voice-modal";
import { VoiceLanguage } from "../voice-types";

type ChatMessage = {
  mine: boolean;
  text: string;
  route?: string;
  routeLabel?: string;
  followUps?: string[];
};

const ROUTE_LABELS: Record<string, string> = {
  "/medicines": "Open Medicines →",
  "/(tabs)/records": "Open Records →",
  "/(tabs)/appointments": "Open Care Calendar →",
  "/discover": "Open Find Care →",
  "/sos": "Open Emergency SOS →",
};

const CHAT_COPY: Record<
  VoiceLanguage,
  {
    greeting: string;
    placeholder: string;
    prompts: string[];
  }
> = {
  "en-IN": {
    greeting: "How can I help today?",
    placeholder: "Ask Bloom...",
    prompts: [
      "Today's plan",
      "When is my next appointment?",
      "Show my medicines",
      "Show my reports",
    ],
  },
  "hi-IN": {
    greeting:
      "नमस्ते! मैं ब्लूम हूँ। अपनी मुलाकात, दवाइयों या रिपोर्ट के बारे में पूछें — या बोलने के लिए वॉइस ड्रॉप दबाएँ।",
    placeholder: "ब्लूम से पूछें...",
    prompts: [
      "आज का प्लान",
      "मेरी अगली मुलाकात कब है?",
      "मेरी दवाइयाँ दिखाओ",
      "मेरी स्वास्थ्य रिपोर्ट दिखाओ",
    ],
  },
  "kn-IN": {
    greeting:
      "ನಮಸ್ಕಾರ! ನಾನು ಬ್ಲೂಮ್. ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್, ಔಷಧಿ ಅಥವಾ ವರದಿಗಳ ಬಗ್ಗೆ ಕೇಳಿ — ಅಥವಾ ಮಾತನಾಡಲು ವಾಯ್ಸ್ ಡ್ರಾಪ್ ಒತ್ತಿರಿ.",
    placeholder: "ಬ್ಲೂಮ್‌ಗೆ ಕೇಳಿ...",
    prompts: [
      "ಇಂದಿನ ಯೋಜನೆ",
      "ನನ್ನ ಮುಂದಿನ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಯಾವಾಗ?",
      "ನನ್ನ ಮಾತ್ರೆಗಳು ತೋರಿಸಿ",
      "ಆರೋಗ್ಯ ದಾಖಲೆಗಳನ್ನು ತೋರಿಸಿ",
    ],
  },
  "ta-IN": {
    greeting:
      "வணக்கம்! நான் ப்ளூம். உங்கள் சந்திப்பு, மருந்துகள் அல்லது அறிக்கைகளைப் பற்றி கேளுங்கள் — அல்லது பேச குரல் பொத்தானை அழுத்தவும்.",
    placeholder: "ப்ளூமிடம் கேளுங்கள்...",
    prompts: [
      "இன்றைய திட்டம்",
      "எனது அடுத்த சந்திப்பு எப்போது?",
      "என் மருந்துகளை காட்டு",
      "மருத்துவ அறிக்கைகளை காட்டு",
    ],
  },
  "te-IN": {
    greeting:
      "నమస్కారం! నేను బ్లూమ్. మీ అపాయింట్‌మెంట్, మందులు లేదా రిపోర్ట్‌ల గురించి అడగండి — లేదా మాట్లాడటానికి వాయిస్ డ్రాప్ నొక్కండి.",
    placeholder: "బ్లూమ్‌ను అడగండి...",
    prompts: [
      "నేటి ప్లాన్",
      "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?",
      "నా మందులను చూపించు",
      "ఆరోగ్య నివేదికలను చూపించు",
    ],
  },
};

function normalizeVoiceLanguage(raw?: string): VoiceLanguage {
  if (!raw) return "en-IN";
  if (Object.prototype.hasOwnProperty.call(CHAT_COPY, raw)) {
    return raw as VoiceLanguage;
  }
  const lower = raw.toLowerCase();
  if (lower.includes("hindi") || lower.includes("हिन्दी")) return "hi-IN";
  if (lower.includes("kannada") || lower.includes("ಕನ್ನಡ")) return "kn-IN";
  if (lower.includes("tamil") || lower.includes("தமிழ்")) return "ta-IN";
  if (lower.includes("telugu") || lower.includes("తెలుగు")) return "te-IN";
  return "en-IN";
}

const languageOptions = SUPPORTED_VOICE_LANGUAGES.map((l) => l.nativeLabel);
const languageLabels = Object.fromEntries(
  SUPPORTED_VOICE_LANGUAGES.map((l) => [l.nativeLabel, l.label]),
);

type BuddyMode = "idle" | "typing" | "thinking" | "replying";
const idleGestures: GestureKind[] = [
  "book",
  "coffee",
  "notes",
  "search",
  "sparkle",
];
// Keep the portrait still. Only the eyes and the small props move.
const BloomBuddy = React.memo(function BloomBuddy({
  paused,
  mode,
  cursor,
}: {
  paused: boolean;
  mode: BuddyMode;
  cursor: SharedValue<number>;
}) {
  const levels = useSharedValue({ mic: 0, bloom: 0 });
  const blink = useSharedValue(0);
  const [gesture, setGesture] = useState<GestureKind | null>(null);
  const motion = useBuddyGesture(gesture);
  const nextGesture = useRef(0);
  const reduced = useReducedMotion();
  const active = useSharedValue(false);
  const gazeX = useDerivedValue<number>(() => {
    if (!active.value) return 0;
    if (mode === "typing") return withTiming(cursor.value, { duration: 130 });
    if (mode === "idle" && gesture && gesture !== "sparkle") {
      return motion.value.gaze;
    }
    return withTiming(gesture === "sparkle" ? 8 : 0, { duration: 130 });
  });
  const gazeY = useDerivedValue<number>(() => {
    if (!active.value) return 0;
    if (mode === "idle" && gesture === "coffee") {
      const { visible, lift } = motion.value;
      return 7 * visible * (1 - lift);
    }
    const y =
      mode === "typing"
        ? 5
        : mode === "thinking" || gesture === "sparkle"
          ? -6
          : gesture
            ? 7
            : 0;
    return withTiming(y, { duration: 150 });
  });
  const eyelids = useDerivedValue<number>(() =>
    mode === "idle" && gesture === "coffee"
      ? Math.max(blink.value, motion.value.sip)
      : blink.value,
  );
  const portraitMotion = React.useMemo(
    () => ({ blink: eyelids, gazeX, gazeY }),
    [eyelids, gazeX, gazeY],
  );
  useFocusEffect(
    React.useCallback(() => {
      if (paused || reduced) return;
      let timer: ReturnType<typeof setTimeout>;
      let gestureTimer: ReturnType<typeof setTimeout>;
      function rest() {
        clearTimeout(timer);
        clearTimeout(gestureTimer);
        setGesture(null);
        active.set(false);
        cancelAnimation(blink);
        blink.set(0);
      }
      function next() {
        const kind = idleGestures[nextGesture.current];
        nextGesture.current = (nextGesture.current + 1) % idleGestures.length;
        setGesture(kind);
        gestureTimer = setTimeout(() => {
          setGesture(null);
          gestureTimer = setTimeout(next, 8500);
        }, gestureDuration[kind]);
      }
      function blinkOnce() {
        blink.set(
          withSequence(
            withTiming(1, { duration: 90 }),
            withTiming(0, { duration: 135 }),
          ),
        );
        timer = setTimeout(blinkOnce, 4200 + Math.random() * 2200);
      }
      function onVisibility(state: string) {
        rest();
        if (state !== "active") return;
        active.set(true);
        if (mode === "replying") blinkOnce();
        else timer = setTimeout(blinkOnce, 1650);
        if (mode === "idle") gestureTimer = setTimeout(next, 2700);
      }
      onVisibility(AppState.currentState ?? "active");
      const listener = AppState.addEventListener("change", onVisibility);
      return () => {
        listener.remove();
        rest();
      };
    }, [active, blink, paused, reduced, mode]),
  );
  return (
    <View>
      <VoiceStage
        portraitSize={106}
        portraitMotion={portraitMotion}
        status="idle"
        levels={levels}
        label=""
        compact
        largeText={false}
      />
      {mode === "idle" && gesture && (
        <BuddyGesture key={gesture} kind={gesture} motion={motion} />
      )}
    </View>
  );
});

const BUDDY_HEIGHT = 118;
const BuddyGlass = React.memo(function BuddyGlass({
  target,
}: {
  target: React.RefObject<React.ComponentRef<typeof View> | null>;
}) {
  return (
    <View pointerEvents="none" aria-hidden style={StyleSheet.absoluteFill}>
      <BlurView
        style={StyleSheet.absoluteFill}
        intensity={38}
        {...(Platform.OS === "android"
          ? {
              blurTarget: target,
              blurMethod: "dimezisBlurViewSdk31Plus" as const,
            }
          : {})}
      />
      <LinearGradient
        style={StyleSheet.absoluteFill}
        colors={[
          "rgba(255,255,255,0.36)",
          "rgba(255,255,255,0.05)",
          "rgba(192,235,224,0.11)",
        ]}
        start={{ x: 0.3, y: 0 }}
        end={{ x: 0.55, y: 1 }}
      />
    </View>
  );
});

function useBloomEntrance(empty: boolean) {
  const { dockY, done } = useIntroDock();
  const reduced = useReducedMotion();
  const target = useRef<React.ComponentRef<typeof View>>(null);
  const progress = useSharedValue(reduced || !done ? 1 : 0);
  const origin = useSharedValue({ x: 0, y: 0 });
  const dock = useRef(dockY);
  useEffect(() => {
    dock.current = dockY;
  }, [dockY]);

  // Measure the resting position, not the moving image. Keyboard resizes
  // may move the dock but should never replay the entrance while typing.
  useFocusEffect(
    React.useCallback(() => {
      if (reduced || !done || !empty) {
        progress.set(1);
        return;
      }
      let active = true;
      progress.set(0);
      const frame = requestAnimationFrame(() => {
        const slot = target.current;
        if (!slot) {
          progress.set(1);
          return;
        }
        slot.measureInWindow((x, y, width, height) => {
          if (!active) return;
          const start = dock.current;
          if (!width || !height || !start || start <= y + height) {
            progress.set(1);
            return;
          }
          origin.set({
            x: Dimensions.get("window").width / 2 - x - width / 2,
            y: start - y - height / 2,
          });
          progress.set(
            withTiming(1, {
              duration: 640,
              easing: Easing.linear,
            }),
          );
        });
      });
      return () => {
        active = false;
        cancelAnimationFrame(frame);
        cancelAnimation(progress);
        progress.set(0);
      };
    }, [done, reduced, empty, progress, origin]),
  );

  const markStyle = useAnimatedStyle(() => {
    // Ease the flight separately so the content has time to fade in.
    const p = Math.min(1, progress.value / 0.94);
    const t = p * p * (3 - 2 * p);
    return {
      opacity: interpolate(t, [0, 0.08, 1], [0, 1, 1]),
      transform: [
        { translateX: origin.value.x * (1 - t) * (1 - t) },
        { translateY: origin.value.y * (1 - t) },
        { rotate: -5 * Math.sin(Math.PI * t) + "deg" },
        { scale: interpolate(t, [0, 0.25, 0.9, 1], [44 / 32, 1.39, 0.99, 1]) },
      ],
    };
  });
  const welcomeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.23, 0.72, 1], [0, 0, 1, 1]),
  }));
  const contentStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.56, 1], [0, 0, 1]),
    transform: [
      { translateY: interpolate(progress.value, [0, 0.56, 1], [6, 6, 0]) },
    ],
  }));
  const inputStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.22, 0.62, 1], [0, 0, 1, 1]),
  }));
  return { target, markStyle, welcomeStyle, contentStyle, inputStyle };
}

export default function AssistantScreen() {
  const { state } = useClinic();
  const compactHeader = useWindowDimensions().width < 320;
  const initialLang = normalizeVoiceLanguage(state.profile?.language);

  const [selectedLanguage, setSelectedLanguage] =
    useState<VoiceLanguage>(initialLang);
  const [languages, setLanguages] = useState(false);
  const [focused, setFocused] = useState(false);
  const blurTarget = useRef<React.ComponentRef<typeof View>>(null);
  const thread = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [largeText, setLargeText] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      mine: false,
      text: CHAT_COPY[initialLang].greeting,
    },
  ]);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const [replying, setReplying] = useState(false);
  const mode: BuddyMode = thinking
    ? "thinking"
    : focused && text.length
      ? "typing"
      : replying
        ? "replying"
        : "idle";
  const cursor = useSharedValue(-9);
  const reactionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (reactionTimer.current) clearTimeout(reactionTimer.current);
    },
    [],
  );

  const copy = CHAT_COPY[selectedLanguage] || CHAT_COPY["en-IN"];
  const hasTypedText = text.trim().length > 0;

  function handleLanguageSelect(lang: VoiceLanguage) {
    setSelectedLanguage(lang);
    if (messages.length === 1 && !messages[0].mine) {
      setMessages([{ mine: false, text: CHAT_COPY[lang].greeting }]);
    }
  }

  function send(value: string) {
    const trimmed = value.trim();
    if (!trimmed || thinking) return;

    const history = messages.reduce<{ user: string; bloom: string }[]>(
      (acc, msg, idx) => {
        if (msg.mine && messages[idx + 1] && !messages[idx + 1].mine) {
          acc.push({ user: msg.text, bloom: messages[idx + 1].text });
        }
        return acc;
      },
      [],
    );

    const resolved = evaluatePatientKnowledge(
      trimmed,
      selectedLanguage,
      state,
      history,
    );

    setMessages((prev) => [...prev, { mine: true, text: trimmed }]);
    setText("");
    if (reactionTimer.current) clearTimeout(reactionTimer.current);
    setLanguages(false);
    setReplying(false);
    setThinking(true);

    timer.current = setTimeout(() => {
      const route = resolved.targetRoute;
      setMessages((prev) => [
        ...prev,
        {
          mine: false,
          text: resolved.spokenResponse,
          route,
          routeLabel: route
            ? ROUTE_LABELS[route] || "Open Screen →"
            : undefined,
          followUps: resolved.followUps,
        },
      ]);
      setThinking(false);
      setReplying(true);
      reactionTimer.current = setTimeout(() => setReplying(false), 320);
    }, 320);
  }

  const empty = messages.length === 1;
  const { target, markStyle, welcomeStyle, contentStyle, inputStyle } =
    useBloomEntrance(empty);
  const icons = [
    "sunny-outline",
    "calendar-outline",
    "medical-outline",
    "documents-outline",
  ] as const;
  return (
    <Screen scrollable={false} maxWidth={660}>
      <View
        style={[chatStyles.header, compactHeader && chatStyles.compactHeader]}
      >
        <View
          ref={target}
          collapsable={false}
          pointerEvents="none"
          style={{ width: 32, height: 32 }}
        >
          <Animated.Image
            aria-hidden
            source={require("../../assets/intro_tile_icon.png")}
            resizeMode="contain"
            style={[{ width: 32, height: 32 }, markStyle]}
          />
        </View>

        <Text
          accessibilityRole="header"
          style={{
            flex: 1,
            fontSize: compactHeader ? 17 : 20,
            fontWeight: "700",
            letterSpacing: -0.6,
            color: theme.ink,
          }}
        >
          Bloom AI
        </Text>
        <View style={chatStyles.tools}>
          <Touch
            label="Choose language"
            onPress={() => setLanguages(!languages)}
            style={chatStyles.tool}
          >
            <Text style={chatStyles.label}>
              {
                SUPPORTED_VOICE_LANGUAGES.find(
                  (l) => l.code === selectedLanguage,
                )?.nativeLabel
              }
            </Text>
            <Icon name={languages ? "chevron-up" : "chevron-down"} size={14} />
          </Touch>
          <View
            style={{ height: 18, width: 1, backgroundColor: theme.border }}
          />
          <Touch
            label="Large text"
            selected={largeText}
            onPress={() => setLargeText(!largeText)}
            style={[
              chatStyles.tool,
              largeText && { backgroundColor: theme.mint },
            ]}
          >
            <Text style={[chatStyles.label, { fontSize: 16 }]}>Aa</Text>
          </Touch>
        </View>
      </View>
      {languages && (
        <View style={{ paddingHorizontal: 12, paddingTop: 10 }}>
          <SegmentedControl
            filters={languageOptions}
            accessibilityLabels={languageLabels}
            filter={
              SUPPORTED_VOICE_LANGUAGES.find(
                (l) => l.code === selectedLanguage,
              )!.nativeLabel
            }
            setFilter={(label) => {
              const lang = SUPPORTED_VOICE_LANGUAGES.find(
                (l) => l.nativeLabel === label,
              );
              if (lang) handleLanguageSelect(lang.code);
            }}
          />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <BlurTargetView ref={blurTarget} style={{ flex: 1 }}>
          <ScrollView
            ref={thread}
            showsVerticalScrollIndicator={false}
            style={{
              flex: 1,
              ...(Platform.OS === "web"
                ? { scrollPaddingTop: BUDDY_HEIGHT }
                : {}),
            }}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => {
              if (!empty) thread.current?.scrollToEnd({ animated: false });
            }}
            onLayout={() => {
              if (!empty) thread.current?.scrollToEnd({ animated: false });
            }}
            contentContainerStyle={{
              flexGrow: 1,
              padding: 18,
              paddingTop: BUDDY_HEIGHT + 10,
            }}
          >
            {empty ? (
              <Animated.View
                style={[
                  { width: "100%", alignItems: "center", gap: 10 },
                  contentStyle,
                ]}
              >
                <Text
                  style={{
                    color: theme.ink,
                    fontSize:
                      (selectedLanguage === "en-IN" ? 26 : 18) +
                      (largeText ? 3 : 0),
                    fontWeight: "700",
                    letterSpacing: -0.5,
                    textAlign: "center",
                  }}
                >
                  {copy.greeting}
                </Text>
                {selectedLanguage === "en-IN" && (
                  <Text
                    style={{
                      color: theme.muted,
                      fontSize: largeText ? 18 : 15,
                      lineHeight: 23,
                      textAlign: "center",
                    }}
                  >
                    Ask about your care by text or voice.
                  </Text>
                )}
                <View style={chatStyles.suggestions}>
                  {copy.prompts.map((prompt, i) => (
                    <Touch
                      key={prompt}
                      label={prompt}
                      onPress={() => send(prompt)}
                      style={[
                        chatStyles.prompt,
                        i > 0 && {
                          borderTopWidth: 1,
                          borderTopColor: theme.border,
                        },
                      ]}
                    >
                      <Icon name={icons[i]} size={21} />
                      <Text
                        style={[
                          chatStyles.label,
                          { flex: 1, fontSize: largeText ? 19 : 15 },
                        ]}
                      >
                        {prompt}
                      </Text>
                      <Icon
                        name="arrow-forward-outline"
                        color={theme.muted}
                        size={16}
                      />
                    </Touch>
                  ))}
                </View>
              </Animated.View>
            ) : (
              <>
                <View style={chatStyles.thread}>
                  {messages.slice(1).map((m, i) => (
                    <View
                      key={i}
                      accessibilityLiveRegion={m.mine ? "none" : "polite"}
                      style={[
                        chatStyles.bubble,
                        m.mine ? chatStyles.userBubble : chatStyles.bloomBubble,
                      ]}
                    >
                      <Text
                        style={[
                          chatStyles.bubbleText,
                          largeText && chatStyles.bubbleTextLarge,
                          m.mine
                            ? chatStyles.userBubbleText
                            : chatStyles.bloomBubbleText,
                        ]}
                      >
                        {m.text}
                      </Text>

                      {!m.mine && m.route && (
                        <Touch
                          label={m.routeLabel || "Open screen"}
                          onPress={() => router.push(m.route as any)}
                          style={chatStyles.greenActionBtn}
                        >
                          <Text style={chatStyles.greenActionBtnText}>
                            {m.routeLabel || "Open Screen →"}
                          </Text>
                        </Touch>
                      )}

                      {i === messages.length - 2 &&
                        !m.mine &&
                        m.followUps &&
                        m.followUps.length > 0 && (
                          <View style={chatStyles.followUpWrap}>
                            {m.followUps.map((chip) => (
                              <Touch
                                key={chip}
                                label={chip}
                                onPress={() => send(chip)}
                                style={chatStyles.followUpChip}
                              >
                                <Text
                                  style={[
                                    chatStyles.followUpChipText,
                                    largeText && { fontSize: 17 },
                                  ]}
                                >
                                  {chip}
                                </Text>
                              </Touch>
                            ))}
                          </View>
                        )}
                    </View>
                  ))}

                  {thinking && (
                    <View style={chatStyles.thinkingPill}>
                      <ActivityIndicator size="small" color={theme.green} />
                      <Text style={chatStyles.thinkingText}>
                        Bloom is thinking…
                      </Text>
                    </View>
                  )}
                </View>
              </>
            )}
          </ScrollView>
        </BlurTargetView>
        <View pointerEvents="none" style={chatStyles.glass}>
          <BuddyGlass target={blurTarget} />
          <Animated.View style={welcomeStyle}>
            <BloomBuddy paused={voiceOpen} mode={mode} cursor={cursor} />
          </Animated.View>
        </View>
      </View>
      <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 35 }}>
        <Animated.View
          style={[
            inputStyle,
            chatStyles.inputPill,
            focused && { borderColor: theme.green },
          ]}
        >
          <BloomMessageInput
            cursor={cursor}
            value={text}
            largeText={largeText}
            onChangeText={setText}
            onFocus={() => {
              setFocused(true);
              setLanguages(false);
            }}
            onBlur={() => setFocused(false)}
            placeholder={copy.placeholder}
          />
          <Touch
            label={hasTypedText ? "Send message" : "Open Voice Assistant"}
            onPress={hasTypedText ? () => send(text) : () => setVoiceOpen(true)}
            disabled={thinking}
            style={chatStyles.actionCircle}
          >
            {hasTypedText ? (
              <Icon name="arrow-up" color="white" size={20} />
            ) : (
              <Icon name="mic-outline" color="white" size={22} />
            )}
          </Touch>
        </Animated.View>
        <VoiceModal
          visible={voiceOpen}
          onClose={() => setVoiceOpen(false)}
          defaultLanguage={selectedLanguage}
        />
      </View>
    </Screen>
  );
}
const chatStyles = StyleSheet.create({
  glass: {
    position: "absolute",
    alignSelf: "center",
    top: (BUDDY_HEIGHT - 108) / 2,
    width: 108,
    height: 108,
    borderRadius: 54,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.7)",
    backgroundColor:
      Platform.OS === "android" && Platform.Version < 31
        ? "rgba(248,251,249,0.85)"
        : "transparent",
  },
  header: {
    zIndex: 2,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  compactHeader: { gap: 5, paddingHorizontal: 8 },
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
  label: { fontSize: 14, color: theme.ink, fontWeight: "600" },
  suggestions: {
    marginTop: 18,
    width: "100%",
    maxWidth: 430,
    paddingHorizontal: 16,
    backgroundColor: "white",
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.border,
  },
  prompt: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 56,
    gap: 14,
    paddingVertical: 12,
  },
  thread: { gap: 14 },
  bubble: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 20,
    maxWidth: "90%",
  },
  bloomBubble: {
    alignSelf: "flex-start",
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
    borderBottomLeftRadius: 6,
    gap: 10,
  },
  userBubble: {
    alignSelf: "flex-end",
    backgroundColor: theme.green,
    borderBottomRightRadius: 6,
  },
  bubbleText: {
    fontSize: 15,
    lineHeight: 23,
  },
  bubbleTextLarge: {
    fontSize: 18,
    lineHeight: 27,
  },
  bloomBubbleText: {
    color: theme.ink,
  },
  userBubbleText: {
    color: "white",
  },
  greenActionBtn: {
    alignSelf: "flex-start",
    backgroundColor: theme.green,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
  },
  greenActionBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: "white",
  },
  followUpWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingTop: 2,
  },
  followUpChip: {
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
  },
  followUpChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: theme.green,
  },
  thinkingPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: theme.mint,
  },
  thinkingText: {
    fontSize: 13,
    fontWeight: "600",
    color: theme.green,
  },
  inputPill: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
    paddingVertical: 6,
    backgroundColor: "white",
    borderRadius: 28,
    borderWidth: 1,
    borderColor: "#BCD9CF",
    paddingLeft: 18,
    paddingRight: 6,
    minHeight: 60,
  },
  actionCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: theme.green,
    alignItems: "center",
    justifyContent: "center",
  },
});
