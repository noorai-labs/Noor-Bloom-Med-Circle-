import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";
import { BloomMessageInput } from "../components/bloom-message-input";
import {
  BuddyGesture,
  gestureDuration,
  useBuddyGesture,
  type GestureKind,
} from "../components/buddy-gesture";
import { ChatMenu } from "../components/chat-menu";
import { SegmentedControl } from "../components/segmented-control";
import { VoiceStage } from "../components/voice-stage";
import {
  headerTools,
  LanguageTool,
  LargeTextTool,
  MENU_MOTION,
} from "../components/header-tools";
import Animated, {
  cancelAnimation,
  useSharedValue,
  useDerivedValue,
  type SharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { router, useFocusEffect } from "expo-router";
import { useClinic } from "../store";
import {
  Confirm,
  Icon,
  type IconName,
  indicLine,
  Screen,
  theme,
  Touch,
  useKeyboardOpen,
  useReducedMotion,
} from "../components";
import { SUPPORTED_VOICE_LANGUAGES } from "../voice-adapter";
import { COPY, normalizeVoiceLanguage } from "../chat/copy";
import { dayLabel, daysAgo } from "../chat/days";
import { MessageExtras } from "../chat/message-extras";
import { followUpIcon } from "../chat/icons";
import {
  BloomFace,
  FACE_SIZE,
  ReplyBubble,
  USER_FACE_SIZE,
} from "../chat/reply-bubble";
import { AccountAvatar } from "../components/account-avatar";
import { MAX_MESSAGE, type ChatItem } from "../chat/session";
import { useChat } from "../chat/use-chat";
import { usesMic } from "../dictation/dictation";
import { DictationBar } from "../dictation/dictation-bar";
import { ListeningBar } from "../dictation/listening-bar";
import type { DictationLanguage } from "../dictation/packs";
import { useDictation } from "../dictation/use-dictation";
import { readVoiceLanguage, saveVoiceLanguage } from "../chat/voice-choice";
import { VoiceModal } from "../voice-modal";
import { VoiceLanguage } from "../voice-types";

const CHAT_COPY: Record<
  VoiceLanguage,
  {
    greeting: string;
    subtitle: string;
    placeholder: string;
    prompts: string[];
  }
> = {
  "en-IN": {
    greeting: "How can I help today?",
    subtitle: "Ask about your care by text or voice.",
    placeholder: "Ask Bloom...",
    prompts: [
      "Today's plan",
      "When is my next appointment?",
      "Show my medicines",
      "Show my reports",
    ],
  },
  "hi-IN": {
    greeting: "नमस्ते! मैं ब्लूम हूँ।",
    subtitle:
      "अपनी मुलाकात, दवाइयों या रिपोर्ट के बारे में पूछें — या बोलने के लिए वॉइस ड्रॉप दबाएँ।",
    placeholder: "ब्लूम से पूछें...",
    prompts: [
      "आज का प्लान",
      "मेरी अगली मुलाकात कब है?",
      "मेरी दवाइयाँ दिखाओ",
      "मेरी स्वास्थ्य रिपोर्ट दिखाओ",
    ],
  },
  "kn-IN": {
    greeting: "ನಮಸ್ಕಾರ! ನಾನು ಬ್ಲೂಮ್.",
    subtitle:
      "ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್, ಔಷಧಿ ಅಥವಾ ವರದಿಗಳ ಬಗ್ಗೆ ಕೇಳಿ — ಅಥವಾ ಮಾತನಾಡಲು ವಾಯ್ಸ್ ಡ್ರಾಪ್ ಒತ್ತಿರಿ.",
    placeholder: "ಬ್ಲೂಮ್‌ಗೆ ಕೇಳಿ...",
    prompts: [
      "ಇಂದಿನ ಯೋಜನೆ",
      "ನನ್ನ ಮುಂದಿನ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಯಾವಾಗ?",
      "ನನ್ನ ಮಾತ್ರೆಗಳು ತೋರಿಸಿ",
      "ಆರೋಗ್ಯ ದಾಖಲೆಗಳನ್ನು ತೋರಿಸಿ",
    ],
  },
  "ta-IN": {
    greeting: "வணக்கம்! நான் ப்ளூம்.",
    subtitle:
      "உங்கள் சந்திப்பு, மருந்துகள் அல்லது அறிக்கைகளைப் பற்றி கேளுங்கள் — அல்லது பேச குரல் பொத்தானை அழுத்தவும்.",
    placeholder: "ப்ளூமிடம் கேளுங்கள்...",
    prompts: [
      "இன்றைய திட்டம்",
      "எனது அடுத்த சந்திப்பு எப்போது?",
      "என் மருந்துகளை காட்டு",
      "மருத்துவ அறிக்கைகளை காட்டு",
    ],
  },
  "te-IN": {
    greeting: "నమస్కారం! నేను బ్లూమ్.",
    subtitle:
      "మీ అపాయింట్‌మెంట్, మందులు లేదా రిపోర్ట్‌ల గురించి అడగండి — లేదా మాట్లాడటానికి వాయిస్ డ్రాప్ నొక్కండి.",
    placeholder: "బ్లూమ్‌ను అడగండి...",
    prompts: [
      "నేటి ప్లాన్",
      "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?",
      "నా మందులను చూపించు",
      "ఆరోగ్య నివేదికలను చూపించు",
    ],
  },
};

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
    if (mode === "idle" && (gesture === "book" || gesture === "notes")) {
      const { visible, lift, page } = motion.value;
      return visible * (5 + 2 * lift - 4 * Math.sin(Math.PI * page));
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
        const excited = mode === "replying";
        blink.set(
          withSequence(
            withTiming(1, { duration: 95 }),
            withTiming(1, { duration: excited ? 260 : 80 }),
            withTiming(0, { duration: 175 }),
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

const BUDDY_SIZE = 108;
const POP = {
  animationName: {
    from: { opacity: 0, transform: [{ scale: 0.6 }] },
    to: { opacity: 1, transform: [{ scale: 1 }] },
  },
  animationDuration: 160,
  animationTimingFunction: "ease-out",
} as const;

export default function AssistantScreen() {
  const { cloud } = useClinic();
  return <Assistant key={cloud?.spaceId} />;
}

function Assistant() {
  const keyboardOpen = useKeyboardOpen();
  const reducedMotion = useReducedMotion();
  const clinic = useClinic();
  const { state, cloud, notify } = clinic;
  const { chat, state: session, remote } = useChat();
  const { width } = useWindowDimensions();
  const compact = width < 360;
  const initialLang = normalizeVoiceLanguage(state.profile?.language);

  const [selectedLanguage, setSelectedLanguage] =
    useState<VoiceLanguage>(initialLang);
  const [picked, setPicked] = useState(false);
  // Voice calls follow the chat's language until the person picks one for the voice.
  const userId = cloud?.userId ?? "";
  const [voicePick, setVoicePick] = useState<{
    userId: string;
    language?: VoiceLanguage;
  }>();
  const voiceLanguage =
    (voicePick?.userId === userId && voicePick.language) || selectedLanguage;
  useEffect(() => {
    let current = true;
    void readVoiceLanguage(userId).then(
      (language) => current && setVoicePick({ userId, language }),
    );
    return () => {
      current = false;
    };
  }, [userId]);
  const [languages, setLanguages] = useState(false);
  const [menu, setMenu] = useState({ shown: false, height: 0 });
  if (languages && !menu.shown) setMenu({ shown: true, height: 0 });
  useEffect(() => {
    if (languages || !menu.shown) return;
    const timer = setTimeout(() => setMenu({ shown: false, height: 0 }), 200);
    return () => clearTimeout(timer);
  }, [languages, menu.shown]);
  const [focused, setFocused] = useState(false);
  const thread = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [largeText, setLargeText] = useState(false);
  const [text, setText] = useState("");
  const savedCall = useRef<string | null>(null);
  const atEnd = useRef(true);
  const scrollY = useRef(0);
  const { items, config, phase } = session;
  const thinking = phase === "thinking";
  const mode: BuddyMode = thinking
    ? "thinking"
    : focused && text.length
      ? "typing"
      : phase === "replying"
        ? "replying"
        : "idle";
  const cursor = useSharedValue(-9);
  const last = items[items.length - 1];
  const announcement =
    last?.fresh && !last.mine && last.state !== "streaming" && last.text
      ? last.text
      : "";
  useEffect(() => {
    if (announcement && Platform.OS !== "web")
      AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement, last?.key]);
  const thinkingText = thinking ? COPY[selectedLanguage].thinking : "";
  useEffect(() => {
    if (thinkingText && Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(thinkingText);
  }, [thinkingText]);

  const empty = items.length === 0;
  const shortLanguage = remote && !empty && compact;
  // The waiting dots and the reply that replaces them share one key, so they are one bubble.
  const rows: ChatItem[] =
    thinking && last?.mine
      ? [
          ...items,
          {
            key: "thinking",
            mine: false,
            text: "",
            requestId: last.requestId,
            fresh: true,
          },
        ]
      : items;
  const newestReply = rows.findLastIndex((m) => !m.mine);
  useLayoutEffect(() => {
    atEnd.current = true;
  }, [session.conversationId]);

  const copy = CHAT_COPY[selectedLanguage] || CHAT_COPY["en-IN"];
  const chatCopy = COPY[selectedLanguage];
  const languageNote = (from: string, to: string) => (
    <ThreadNote
      icon="language-outline"
      text={`${chatCopy.language}: ${nativeName(from)} → ${nativeName(to)}`}
      largeText={largeText}
    />
  );
  const hasTypedText = text.trim().length > 0;
  const canStop = remote && session.busy;
  const {
    dictation,
    level: dictationLevel,
    state: dictationState,
    language: dictationLanguage,
    pick: pickDictation,
  } = useDictation(cloud?.userId ?? "", selectedLanguage);
  const dictating = usesMic(dictationState);
  const preparing = dictationState.phase === "starting";
  // The sound wave stays while the language changes.
  const [switching, setSwitching] = useState(false);
  const listening = dictating && (!preparing || switching);
  const actionIcon = canStop
    ? "stop"
    : hasTypedText || listening
      ? "arrow-up"
      : "voice";
  // The box before and during dictation: one to go back to, one to send.
  const typed = useRef("");
  const spoken = useRef("");

  function dictate(language: DictationLanguage = dictationLanguage) {
    setLanguages(false);
    if (!dictating) typed.current = text;
    spoken.current = text;
    void dictation.start(language, text, (next) => {
      spoken.current = next;
      setText(next);
      chat.prepare();
    });
  }

  function discardDictation() {
    void dictation.cancel();
    setText(typed.current);
  }

  async function sendDictation() {
    await dictation.stop();
    if (dictation.get().phase === "idle" && spoken.current.trim())
      send(spoken.current);
  }

  function changeDictation(language: DictationLanguage) {
    pickDictation(language);
    setSwitching(listening);
    void dictation.cancel();
    dictate(language);
  }

  async function openVoice() {
    // The call must not start while dictation still holds the microphone.
    await dictation.cancel();
    if (dictation.get().phase === "idle") setVoiceOpen(true);
  }

  function handleLanguageSelect(lang: VoiceLanguage) {
    setSelectedLanguage(lang);
    setPicked(true);
  }

  function send(value: string) {
    if (
      !chat.send(
        value,
        { language: selectedLanguage, clinic: state },
        chatCopy.emergency,
      )
    ) {
      if (remote && value.trim().length > MAX_MESSAGE)
        notify(chatCopy.tooLong, "error");
      return;
    }
    void dictation.cancel();
    atEnd.current = true;
    setText("");
    setLanguages(false);
  }

  async function confirmOffer(offerId: string) {
    if (await chat.confirm(offerId)) await cloud?.refresh();
  }

  function closeVoice() {
    setVoiceOpen(false);
    if (savedCall.current) void chat.syncCall(savedCall.current);
    savedCall.current = null;
  }

  function followThread() {
    // A chat that was scrolled leaves its offset behind when the welcome screen replaces it.
    if (empty) thread.current?.scrollTo({ y: 0, animated: false });
    else if (atEnd.current) thread.current?.scrollToEnd({ animated: false });
  }

  const icons = [
    "sunny-outline",
    "calendar-outline",
    "medical-outline",
    "documents-outline",
  ] as const;
  const buddy = (size: number) => (
    <View
      pointerEvents="none"
      style={[
        chatStyles.buddy,
        {
          margin: (size - BUDDY_SIZE) / 2,
          transform: [{ scale: size / BUDDY_SIZE }],
        },
      ]}
    >
      <BloomBuddy paused={voiceOpen} mode={mode} cursor={cursor} />
    </View>
  );
  return (
    <Screen scrollable={false} maxWidth={660} keyboardPadding>
      <View
        style={[chatStyles.header, compact && { paddingHorizontal: 8, gap: 5 }]}
      >
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[chatStyles.brand, compact && { fontSize: 17 }]}
        >
          Bloom AI
        </Text>
        <View style={headerTools.tools}>
          <LanguageTool
            label="Choose language"
            language={selectedLanguage}
            short={shortLanguage}
            open={languages}
            onPress={() => setLanguages(!languages)}
          />
          <View style={headerTools.divider} />
          <LargeTextTool
            label={chatCopy.largeText}
            on={largeText}
            onPress={() => setLargeText(!largeText)}
          />
          {remote && !empty && (
            <>
              <View style={headerTools.divider} />
              <Touch
                label={chatCopy.newChat}
                onPress={chat.newChat}
                style={headerTools.iconTool}
              >
                <Icon name="create-outline" size={20} />
              </Touch>
            </>
          )}
          {!!cloud?.voice?.token && (
            <>
              <View style={headerTools.divider} />
              <ChatMenu
                language={selectedLanguage}
                largeText={largeText}
                callActive={voiceOpen}
                onOpen={() => setLanguages(false)}
                voiceLanguage={voiceLanguage}
                onVoiceLanguage={(next) => {
                  setVoicePick({ userId, language: next });
                  void saveVoiceLanguage(userId, next);
                }}
                onHistory={
                  remote
                    ? () =>
                        router.push({
                          pathname: "/chat-history",
                          params: {
                            lang: selectedLanguage,
                            ...(largeText && { large: "1" }),
                          },
                        })
                    : undefined
                }
              />
            </>
          )}
        </View>
      </View>
      {menu.shown && (languages || !reducedMotion) && (
        <Animated.View
          pointerEvents={languages ? "auto" : "none"}
          aria-hidden={!languages}
          style={
            !reducedMotion && [
              {
                overflow: "hidden",
                height: languages ? menu.height : 0,
                opacity: languages && menu.height ? 1 : 0,
              },
              MENU_MOTION,
            ]
          }
        >
          <View
            style={chatStyles.options}
            onLayout={({ nativeEvent: { layout } }) =>
              setMenu((m) => ({ ...m, height: layout.height }))
            }
          >
            <SegmentedControl
              fontSize={14}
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
        </Animated.View>
      )}
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={{ flex: 1 }}>
          <ScrollView
            ref={thread}
            showsVerticalScrollIndicator={false}
            style={{
              flex: 1,
            }}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={64}
            onScroll={({ nativeEvent: e }) => {
              const y = e.contentOffset.y;
              if (y + e.layoutMeasurement.height > e.contentSize.height - 80)
                atEnd.current = true;
              else if (y < scrollY.current) atEnd.current = false;
              scrollY.current = y;
            }}
            onContentSizeChange={followThread}
            onLayout={followThread}
            contentContainerStyle={{
              flexGrow: 1,
              padding: 16,
            }}
          >
            {empty ? (
              <View style={{ width: "100%", alignItems: "center", gap: 10 }}>
                {buddy(BUDDY_SIZE)}
                <Text
                  accessibilityRole="header"
                  style={[
                    chatStyles.greeting,
                    largeText && { fontSize: 29, lineHeight: 37 },
                    indicLine(copy.greeting, largeText ? 29 : 26),
                  ]}
                >
                  {copy.greeting}
                </Text>
                <Text
                  style={[
                    chatStyles.subtitle,
                    largeText && { fontSize: 18, lineHeight: 27 },
                    indicLine(copy.subtitle, largeText ? 18 : 15),
                  ]}
                >
                  {copy.subtitle}
                </Text>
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
                      <View style={chatStyles.promptIcon}>
                        <Icon name={icons[i]} size={20} color={theme.deep} />
                      </View>
                      <Text
                        style={[
                          headerTools.label,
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
              </View>
            ) : (
              <>
                <View style={chatStyles.thread}>
                  {session.hasMore && (
                    <Touch
                      label={chatCopy.earlier}
                      disabled={session.loadingOlder}
                      onPress={() => {
                        atEnd.current = false;
                        void chat.loadOlder();
                      }}
                      style={chatStyles.earlier}
                    >
                      <Text style={chatStyles.followUpChipText}>
                        {chatCopy.earlier}
                      </Text>
                    </Touch>
                  )}
                  {rows.map((m, i) => (
                    <React.Fragment
                      key={m.fresh && !m.mine ? "r" + m.requestId : m.key}
                    >
                      {!!m.at &&
                        (i === 0 ||
                          (!!items[i - 1].at &&
                            daysAgo(items[i - 1].at!, m.at) > 0)) && (
                          <Text
                            style={[
                              chatStyles.day,
                              largeText && { fontSize: 16 },
                            ]}
                          >
                            {dayLabel(
                              m.at,
                              chat.now(),
                              selectedLanguage,
                              chatCopy,
                            )}
                          </Text>
                        )}
                      {m.event?.type === "language" &&
                        languageNote(m.event.from, m.event.to)}
                      {m.voice && !rows[i - 1]?.voice && (
                        <ThreadNote
                          icon="call-outline"
                          text={chatCopy.voice}
                          largeText={largeText}
                        />
                      )}
                      <ReplyBubble
                        item={m}
                        thinking={thinking && i === newestReply}
                        thinkingLabel={chatCopy.thinking}
                        avatar={
                          m.mine ? (
                            !rows[i + 1]?.mine && (
                              <View style={chatStyles.userFace}>
                                <AccountAvatar size={USER_FACE_SIZE - 4} />
                              </View>
                            )
                          ) : i === newestReply ? (
                            buddy(FACE_SIZE)
                          ) : rows[i + 1]?.mine ? (
                            <BloomFace />
                          ) : null
                        }
                        reduced={reducedMotion}
                        style={[
                          chatStyles.bubble,
                          m.mine
                            ? chatStyles.userBubble
                            : chatStyles.bloomBubble,
                          m.mine && i > 0 && { marginTop: 12 },
                        ]}
                        textStyle={[
                          chatStyles.bubbleText,
                          largeText && chatStyles.bubbleTextLarge,
                          m.mine
                            ? chatStyles.userBubbleText
                            : chatStyles.bloomBubbleText,
                        ]}
                      >
                        <MessageExtras
                          item={m}
                          latest={m === last && !session.busy}
                          copy={chatCopy}
                          largeText={largeText}
                          now={chat.now}
                          offers={session.offers}
                          onConfirm={(id) => void confirmOffer(id)}
                          onRetry={() =>
                            chat.retry({
                              language: selectedLanguage,
                              clinic: state,
                            })
                          }
                        />

                        {m === last &&
                          m.device?.followUps &&
                          m.device.followUps.length > 0 && (
                            <View style={chatStyles.followUpWrap}>
                              {m.device.followUps.map((chip) => (
                                <Touch
                                  key={chip}
                                  label={chip}
                                  onPress={() => send(chip)}
                                  style={chatStyles.followUpChip}
                                >
                                  <Icon
                                    name={followUpIcon(chip)}
                                    size={17}
                                    color={theme.deep}
                                  />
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
                      </ReplyBubble>
                    </React.Fragment>
                  ))}
                  {picked &&
                    session.language &&
                    session.language !== selectedLanguage &&
                    languageNote(session.language, selectedLanguage)}
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </View>
      <View
        style={{
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: keyboardOpen ? 10 : 12,
        }}
      >
        <Text accessibilityLiveRegion="polite" style={chatStyles.spoken}>
          {Platform.OS === "ios" ? "" : thinkingText}
        </Text>
        {remote && session.declined && (
          <View style={chatStyles.declined}>
            <Text
              style={[
                chatStyles.declinedText,
                indicLine(chatCopy.declined, 13),
              ]}
            >
              {chatCopy.declined}
            </Text>
            <Touch
              label={chatCopy.turnOn}
              onPress={chat.askAgain}
              style={headerTools.tool}
            >
              <Text style={chatStyles.followUpChipText}>{chatCopy.turnOn}</Text>
            </Touch>
          </View>
        )}
        <DictationBar
          state={dictationState}
          language={dictationLanguage}
          copy={chatCopy}
          largeText={largeText}
          onLanguage={changeDictation}
          onRetry={() => dictate()}
          onClose={() => void dictation.cancel()}
        />
        <View
          style={[
            chatStyles.inputPill,
            focused && { borderColor: theme.green },
          ]}
        >
          {listening ? (
            <ListeningBar
              level={dictationLevel}
              busy={dictationState.phase !== "listening"}
              copy={chatCopy}
              onDiscard={discardDictation}
              onStop={() => void dictation.stop()}
            />
          ) : (
            <>
              <BloomMessageInput
                cursor={cursor}
                value={text}
                largeText={largeText}
                onChangeText={(value) => {
                  // Typing takes over while the microphone is still opening.
                  if (preparing) void dictation.cancel();
                  setText(value);
                  if (value) chat.prepare();
                }}
                onFocus={() => {
                  setFocused(true);
                  setLanguages(false);
                }}
                onBlur={() => setFocused(false)}
                placeholder={copy.placeholder}
              />
              <Touch
                label={chatCopy.dictate}
                onPress={() => {
                  setSwitching(false);
                  dictate();
                }}
                disabled={preparing}
                style={chatStyles.micButton}
              >
                {preparing ? (
                  <ActivityIndicator size="small" color={theme.green} />
                ) : (
                  <Icon name="mic-outline" size={22} color={theme.ink} />
                )}
              </Touch>
            </>
          )}
          <Touch
            label={
              canStop
                ? chatCopy.stop
                : hasTypedText || listening
                  ? "Send message"
                  : chatCopy.talkToBloom
            }
            onPress={
              listening && !canStop
                ? () => void sendDictation()
                : canStop
                  ? chat.stop
                  : hasTypedText
                    ? () => send(text)
                    : () => void openVoice()
            }
            disabled={
              (thinking && !canStop) ||
              (listening && dictationState.phase !== "listening")
            }
            style={chatStyles.actionCircle}
          >
            <Animated.View key={actionIcon} style={!reducedMotion && POP}>
              {actionIcon === "voice" ? (
                <VoiceIcon />
              ) : (
                <Icon name={actionIcon} color="white" size={21} />
              )}
            </Animated.View>
          </Touch>
        </View>
        <VoiceModal
          visible={voiceOpen}
          onClose={closeVoice}
          defaultLanguage={voiceLanguage}
          conversationId={session.conversationId}
          onTextSaving={(id) => {
            savedCall.current = id;
            chat.linkCall(id);
          }}
        />
        <Confirm
          visible={session.asking && !!config}
          title={chatCopy.consentTitle}
          body={chatCopy.consentBody(
            config?.providers.join(", ") ?? "",
            config?.retentionDays ?? 0,
          )}
          confirm={chatCopy.agree}
          cancel={chatCopy.notNow}
          onConfirm={() => void chat.accept()}
          onClose={chat.decline}
        />
      </View>
    </Screen>
  );
}

const nativeName = (code: string) =>
  SUPPORTED_VOICE_LANGUAGES.find((l) => l.code === code)?.nativeLabel ?? code;

/** Sound waves, for a spoken conversation. The plain microphone is for dictation. */
function VoiceIcon() {
  return (
    <Svg aria-hidden width={24} height={24} viewBox="0 0 24 24">
      <Path
        d="M4 10.5v3M8 7v10M12 4v16M16 8v8M20 10.5v3"
        stroke="white"
        strokeWidth={2.2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function ThreadNote({
  icon,
  text,
  largeText,
}: {
  icon: IconName;
  text: string;
  largeText: boolean;
}) {
  return (
    <View style={chatStyles.note}>
      <Icon name={icon} size={14} color={theme.deep} />
      <Text style={[chatStyles.noteText, largeText && { fontSize: 16 }]}>
        {text}
      </Text>
    </View>
  );
}

const SOFT_TEXT = "#566972";
const chatStyles = StyleSheet.create({
  buddy: {
    width: BUDDY_SIZE,
    height: BUDDY_SIZE,
    borderRadius: BUDDY_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  brand: {
    flex: 1,
    fontSize: 20,
    fontWeight: "700",
    letterSpacing: -0.6,
    color: theme.ink,
  },
  options: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  greeting: {
    color: theme.ink,
    fontSize: 26,
    lineHeight: 34,
    fontWeight: "700",
    letterSpacing: -0.5,
    textAlign: "center",
  },
  subtitle: {
    color: SOFT_TEXT,
    fontSize: 15,
    lineHeight: 23,
    maxWidth: 430,
    textAlign: "center",
  },
  suggestions: {
    marginTop: 18,
    width: "100%",
    maxWidth: 430,
    paddingHorizontal: 14,
    backgroundColor: "white",
    borderRadius: 24,
    boxShadow: "0 1px 2px #0F2A220F, 0 6px 18px #0F2A220D",
  },
  promptIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.mint,
  },
  prompt: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 60,
    gap: 12,
    paddingVertical: 11,
  },
  thread: { flexGrow: 1, justifyContent: "flex-end", gap: 8 },
  day: {
    alignSelf: "center",
    paddingVertical: 8,
    fontSize: 13,
    fontWeight: "600",
    color: SOFT_TEXT,
  },
  note: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginVertical: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: theme.mint,
  },
  noteText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "600",
    color: theme.deep,
  },
  spoken: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    opacity: 0,
  },
  bubble: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 22,
  },
  bloomBubble: {
    flexShrink: 1,
    backgroundColor: "white",
    boxShadow: "0 1px 2px #0F2A220F, 0 6px 18px #0F2A220D",
    borderBottomLeftRadius: 6,
    gap: 10,
  },
  userFace: {
    padding: 1,
    borderRadius: USER_FACE_SIZE / 2,
    borderWidth: 1,
    borderColor: "#A9DACB",
    backgroundColor: "white",
  },
  userBubble: {
    maxWidth: "82%",
    backgroundColor: theme.green,
    borderBottomRightRadius: 6,
  },
  bubbleText: {
    fontSize: 16,
    lineHeight: 24,
  },
  bubbleTextLarge: {
    fontSize: 19,
    lineHeight: 28,
  },
  bloomBubbleText: {
    color: theme.ink,
  },
  userBubbleText: {
    color: "white",
  },
  followUpWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingTop: 2,
  },
  followUpChip: {
    maxWidth: "100%",
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "#BCD9CF",
  },
  followUpChipText: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "600",
    color: theme.deep,
  },
  earlier: {
    alignSelf: "center",
    minHeight: 44,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  declined: { flexDirection: "row", alignItems: "center", gap: 4 },
  declinedText: { flex: 1, fontSize: 13, lineHeight: 19, color: theme.muted },
  inputPill: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 6,
    paddingVertical: 6,
    backgroundColor: "white",
    borderRadius: 28,
    borderWidth: 1,
    borderColor: "#D3E6DF",
    boxShadow: "0 1px 2px #0F2A220F, 0 6px 18px #0F2A220D",
    paddingLeft: 18,
    paddingRight: 6,
    minHeight: 60,
  },
  micButton: {
    width: 44,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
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
