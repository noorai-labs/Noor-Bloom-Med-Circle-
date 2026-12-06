import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useClinic } from "../store";
import { Icon, Screen, theme, Touch } from "../components";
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

const CONCEPT_C_COPY: Record<
  VoiceLanguage,
  {
    greeting: string;
    placeholder: string;
    prompts: string[];
  }
> = {
  "en-IN": {
    greeting:
      "Hi! I’m Bloom. Ask about your appointments, medicines, or health records — or tap the Living Drop to speak.",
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
  if (Object.prototype.hasOwnProperty.call(CONCEPT_C_COPY, raw)) {
    return raw as VoiceLanguage;
  }
  const lower = raw.toLowerCase();
  if (lower.includes("hindi") || lower.includes("हिन्दी")) return "hi-IN";
  if (lower.includes("kannada") || lower.includes("ಕನ್ನಡ")) return "kn-IN";
  if (lower.includes("tamil") || lower.includes("தமிழ்")) return "ta-IN";
  if (lower.includes("telugu") || lower.includes("తెలుగు")) return "te-IN";
  return "en-IN";
}

export default function AssistantScreen() {
  const { state } = useClinic();
  const initialLang = normalizeVoiceLanguage(state.profile?.language);

  const [selectedLanguage, setSelectedLanguage] =
    useState<VoiceLanguage>(initialLang);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [largeText, setLargeText] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      mine: false,
      text: CONCEPT_C_COPY[initialLang].greeting,
    },
  ]);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = CONCEPT_C_COPY[selectedLanguage] || CONCEPT_C_COPY["en-IN"];
  const hasTypedText = text.trim().length > 0;

  function handleLanguageSelect(lang: VoiceLanguage) {
    setSelectedLanguage(lang);
    if (messages.length === 1 && !messages[0].mine) {
      setMessages([{ mine: false, text: CONCEPT_C_COPY[lang].greeting }]);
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
    }, 320);
  }

  return (
    <Screen title="A little help from Bloom">
      {/* Top Row: Slim Language Strip + A+ Large Text Toggle */}
      <View style={chatStyles.topControlsRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={chatStyles.langStrip}
          style={{ flex: 1 }}
        >
          {SUPPORTED_VOICE_LANGUAGES.map((lang) => {
            const active = selectedLanguage === lang.code;
            return (
              <Touch
                key={lang.code}
                label={`Switch language to ${lang.label}`}
                onPress={() => handleLanguageSelect(lang.code)}
                style={
                  active
                    ? [chatStyles.langPill, chatStyles.langPillActive]
                    : chatStyles.langPill
                }
              >
                <Text
                  style={[
                    chatStyles.langPillText,
                    active && chatStyles.langPillTextActive,
                  ]}
                >
                  {lang.nativeLabel}
                </Text>
              </Touch>
            );
          })}
        </ScrollView>

        <Touch
          label={largeText ? "Switch to standard text size" : "Switch to larger readable text"}
          onPress={() => setLargeText((prev) => !prev)}
          style={
            largeText
              ? [chatStyles.textSizeBtn, chatStyles.textSizeBtnActive]
              : chatStyles.textSizeBtn
          }
        >
          <Text
            style={[
              chatStyles.textSizeBtnLabel,
              largeText && chatStyles.textSizeBtnLabelActive,
            ]}
          >
            A+
          </Text>
        </Touch>
      </View>

      {/* Clean Messaging Thread */}
      <View style={chatStyles.thread}>
        {messages.map((m, i) => (
          <View
            key={i}
            style={[
              chatStyles.bubble,
              m.mine ? chatStyles.userBubble : chatStyles.bloomBubble,
            ]}
          >
            <Text
              style={[
                chatStyles.bubbleText,
                largeText && chatStyles.bubbleTextLarge,
                m.mine ? chatStyles.userBubbleText : chatStyles.bloomBubbleText,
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

            {!m.mine && m.followUps && m.followUps.length > 0 && (
              <View style={chatStyles.followUpWrap}>
                {m.followUps.map((chip) => (
                  <Touch
                    key={chip}
                    label={chip}
                    onPress={() => send(chip)}
                    style={chatStyles.followUpChip}
                  >
                    <Text style={chatStyles.followUpChipText}>{chip}</Text>
                  </Touch>
                ))}
              </View>
            )}
          </View>
        ))}

        {thinking && (
          <View style={chatStyles.thinkingPill}>
            <ActivityIndicator size="small" color={theme.green} />
            <Text style={chatStyles.thinkingText}>Bloom is checking…</Text>
          </View>
        )}
      </View>

      {/* Quick Prompt Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={chatStyles.quickStrip}
      >
        {copy.prompts.map((prompt) => (
          <Touch
            key={prompt}
            label={prompt}
            onPress={() => send(prompt)}
            style={chatStyles.quickChip}
          >
            <Text style={chatStyles.quickChipText}>{prompt}</Text>
          </Touch>
        ))}
      </ScrollView>

      {/* Single Long Writing Bar with Option B (Mini Living Drop) <-> Send Up-Arrow */}
      <View style={chatStyles.inputPill}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={copy.placeholder}
          placeholderTextColor={theme.muted}
          returnKeyType="send"
          onSubmitEditing={() => send(text)}
          underlineColorAndroid="transparent"
          style={[chatStyles.textInput, largeText && { fontSize: 17 }]}
          accessibilityLabel="Message Bloom"
        />
        <Touch
          label={hasTypedText ? "Send message" : "Open Voice Assistant"}
          onPress={hasTypedText ? () => send(text) : () => setVoiceOpen(true)}
          style={chatStyles.actionCircle}
        >
          {hasTypedText ? (
            <Icon name="arrow-up" color="white" size={20} />
          ) : (
            <LinearGradient
              colors={["#ECFEFF", "#5EEAD4", "#0F766E"]}
              start={{ x: 0.2, y: 0.15 }}
              end={{ x: 0.85, y: 0.9 }}
              style={chatStyles.miniDropBtn}
            >
              <View style={chatStyles.miniDropGloss} />
            </LinearGradient>
          )}
        </Touch>
      </View>

      <VoiceModal
        visible={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        defaultLanguage={selectedLanguage}
      />
    </Screen>
  );
}

const chatStyles = StyleSheet.create({
  topControlsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  langStrip: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 2,
  },
  langPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
  },
  langPillActive: {
    backgroundColor: theme.green,
    borderColor: theme.green,
  },
  langPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: theme.muted,
  },
  langPillTextActive: {
    color: "white",
  },
  textSizeBtn: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
  },
  textSizeBtnActive: {
    backgroundColor: theme.mint,
    borderColor: theme.green,
  },
  textSizeBtnLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: theme.muted,
  },
  textSizeBtnLabelActive: {
    color: theme.green,
  },
  thread: {
    gap: 10,
    minHeight: 220,
  },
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
    fontSize: 14,
    lineHeight: 21,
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
    paddingVertical: 6,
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
  quickStrip: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 2,
  },
  quickChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: theme.mint,
    borderWidth: 1,
    borderColor: "#CBE7DC",
  },
  quickChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: theme.green,
  },
  inputPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "white",
    borderRadius: 28,
    borderWidth: 1,
    borderColor: "#DCE7E0",
    paddingLeft: 18,
    paddingRight: 6,
    minHeight: 54,
  },
  textInput: {
    flex: 1,
    fontSize: 15,
    color: theme.ink,
    paddingVertical: 12,
    borderWidth: 0,
    ...(Platform.OS === "web"
      ? ({ outlineStyle: "none", outlineWidth: 0 } as any)
      : {}),
  },
  actionCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: theme.green,
    alignItems: "center",
    justifyContent: "center",
  },
  miniDropBtn: {
    width: 26,
    height: 26,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 12,
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 14,
    alignItems: "center",
  },
  miniDropGloss: {
    width: 12,
    height: 6,
    marginTop: 4,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.55)",
  },
});
