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
      "Hi! I’m Bloom. Ask about your appointments, medicines, or health records — or tap the voice button.",
    placeholder: "Ask Bloom...",
    prompts: [
      "When is my next appointment?",
      "Show my medicines",
      "Show my reports",
      "Book a doctor",
    ],
  },
  "hi-IN": {
    greeting:
      "नमस्ते! मैं ब्लूम हूँ। अपनी मुलाकात, दवाइयों या रिपोर्ट के बारे में पूछें — या बोलने के लिए वॉइस बटन दबाएँ।",
    placeholder: "ब्लूम से पूछें...",
    prompts: [
      "मेरी अगली मुलाकात कब है?",
      "मेरी दवाइयाँ दिखाओ",
      "मेरी स्वास्थ्य रिपोर्ट दिखाओ",
      "डॉक्टर बुक करें",
    ],
  },
  "kn-IN": {
    greeting:
      "ನಮಸ್ಕಾರ! ನಾನು ಬ್ಲೂಮ್. ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್, ಔಷಧಿ ಅಥವಾ ವರದಿಗಳ ಬಗ್ಗೆ ಕೇಳಿ — ಅಥವಾ ಮಾತನಾಡಲು ವಾಯ್ಸ್ ಬಟನ್ ಒತ್ತಿರಿ.",
    placeholder: "ಬ್ಲೂಮ್‌ಗೆ ಕೇಳಿ...",
    prompts: [
      "ನನ್ನ ಮುಂದಿನ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಯಾವಾಗ?",
      "ನನ್ನ ಮಾತ್ರೆಗಳು ತೋರಿಸಿ",
      "ಆರೋಗ್ಯ ದಾಖಲೆಗಳನ್ನು ತೋರಿಸಿ",
      "ಮನೆಗೆ ನರ್ಸ್ ಬುಕ್ ಮಾಡಿ",
    ],
  },
  "ta-IN": {
    greeting:
      "வணக்கம்! நான் ப்ளூம். உங்கள் சந்திப்பு, மருந்துகள் அல்லது அறிக்கைகளைப் பற்றி கேளுங்கள் — அல்லது பேச குரல் பொத்தானை அழுத்தவும்.",
    placeholder: "ப்ளூமிடம் கேளுங்கள்...",
    prompts: [
      "எனது அடுத்த சந்திப்பு எப்போது?",
      "என் மருந்துகளை காட்டு",
      "மருத்துவ அறிக்கைகளை காட்டு",
      "செவிலியரை பதிவு செய்",
    ],
  },
  "te-IN": {
    greeting:
      "నమస్కారం! నేను బ్లూమ్. మీ అపాయింట్‌మెంట్, మందులు లేదా రిపోర్ట్‌ల గురించి అడగండి — లేదా మాట్లాడటానికి వాయిస్ బటన్ నొక్కండి.",
    placeholder: "బ్లూమ్‌ను అడగండి...",
    prompts: [
      "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?",
      "నా మందులను చూపించు",
      "ఆరోగ్య నివేదికలను చూపించు",
      "నర్సును బుక్ చేయండి",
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
        },
      ]);
      setThinking(false);
    }, 350);
  }

  return (
    <Screen title="A little help from Bloom">
      {/* Slim Top Language Strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={chatStyles.langStrip}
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
                m.mine ? chatStyles.userBubbleText : chatStyles.bloomBubbleText,
              ]}
            >
              {m.text}
            </Text>

            {!m.mine && m.route && (
              <Touch
                label={m.routeLabel || "Open screen"}
                onPress={() => router.push(m.route as any)}
                style={chatStyles.inlineAction}
              >
                <Text style={chatStyles.inlineActionText}>
                  {m.routeLabel || "Open Screen →"}
                </Text>
              </Touch>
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

      {/* Single Long Writing Bar with One Dynamic Action Button (Voice <-> Send Up-Arrow) */}
      <View style={chatStyles.inputPill}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={copy.placeholder}
          placeholderTextColor={theme.muted}
          returnKeyType="send"
          onSubmitEditing={() => send(text)}
          underlineColorAndroid="transparent"
          style={chatStyles.textInput}
          accessibilityLabel="Message Bloom"
        />
        <Touch
          label={hasTypedText ? "Send message" : "Open Voice Assistant"}
          onPress={hasTypedText ? () => send(text) : () => setVoiceOpen(true)}
          style={chatStyles.actionCircle}
        >
          <Icon
            name={hasTypedText ? "arrow-up" : "mic"}
            color="white"
            size={20}
          />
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
  thread: {
    gap: 10,
    minHeight: 220,
  },
  bubble: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 20,
    maxWidth: "88%",
  },
  bloomBubble: {
    alignSelf: "flex-start",
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
    borderBottomLeftRadius: 6,
    gap: 8,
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
  bloomBubbleText: {
    color: theme.ink,
  },
  userBubbleText: {
    color: "white",
  },
  inlineAction: {
    alignSelf: "flex-start",
    paddingTop: 2,
  },
  inlineActionText: {
    fontSize: 13,
    fontWeight: "700",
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
});
