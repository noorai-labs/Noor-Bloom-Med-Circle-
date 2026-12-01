import { cloudMode } from "../cloud-config";
import { providerFor } from "../provider-display";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useClinic } from "../store";
import { formatDate, visibleVisits } from "../clinic";
import {
  Body,
  Button,
  Card,
  Chip,
  Field,
  Icon,
  Screen,
  SlideDownFade,
  styles,
  theme,
  Title,
  Touch,
} from "../components";
import { VoiceModal } from "../voice-modal";
import { VoicePoweredOrb } from "../voice-orb";
import { GeminiVoiceOverlay } from "../components/gemini-voice-overlay";

export default function AssistantScreen() {
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [showVoiceOverlay, setShowVoiceOverlay] = useState(false);

  useFocusEffect(
    React.useCallback(() => {
      // Focus effect hook preserved from dev
    }, []),
  );

  const handleClose = () => {
    setShowVoiceOverlay(false);
  };

  if (cloudMode)
    return (
      <Screen title="Care navigation">
        <GeminiVoiceOverlay
          visible={showVoiceOverlay}
          onClose={handleClose}
        />
        <Touch
          label="Open Bloom Voice Assistant"
          onPress={() => setVoiceOpen(true)}
        >
          <Card
            style={{
              backgroundColor: "#070C14",
              borderWidth: 1,
              borderColor: "rgba(0, 242, 254, 0.3)",
              marginBottom: 16,
            }}
          >
            <View style={styles.row}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: "rgba(0, 242, 254, 0.15)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="mic" color="#00F2FE" size={22} />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 16,
                    fontWeight: "700",
                    color: "#F8FAFC",
                    marginBottom: 2,
                  }}
                >
                  Bloom Voice AI
                </Text>
                <Text style={{ fontSize: 13, color: "#94A3B8" }}>
                  Tap to speak in English, हिन्दी, ಕನ್ನಡ, தமிழ், or తెలుగు
                </Text>
              </View>
              <Icon name="chevron-forward" color="#00F2FE" />
            </View>
          </Card>
        </Touch>
        <Card>
          <Title small>Voice & Care Navigation</Title>
          <Body>
            Speak to navigate your care space, check medicines, or open records.
          </Body>
          <Button
            title="Open Voice Assistant"
            icon="mic"
            onPress={() => setVoiceOpen(true)}
          />
          <Button
            title="Open appointments"
            secondary
            onPress={() => router.push("/(tabs)/appointments")}
          />
          <Button
            title="Open records"
            secondary
            onPress={() => router.push("/(tabs)/records")}
          />
        </Card>
        <VoiceModal
          visible={voiceOpen}
          onClose={() => setVoiceOpen(false)}
          defaultLanguage="en-IN"
        />
      </Screen>
    );

  return (
    <DemoAssistantScreen
      showVoiceOverlay={showVoiceOverlay}
      onOpenVoice={() => setShowVoiceOverlay(true)}
      onCloseVoice={handleClose}
    />
  );
}

function DemoAssistantScreen({
  showVoiceOverlay = false,
  onOpenVoice = () => {},
  onCloseVoice = () => {},
}: {
  showVoiceOverlay?: boolean;
  onOpenVoice?: () => void;
  onCloseVoice?: () => void;
}) {
  const { state } = useClinic();
  const [voice, setVoice] = useState(false);
  const [messages, setMessages] = useState([
    {
      mine: false,
      text: "Hi! I’m Bloom. I can help you find your care, records and daily routine. What would you like to do?",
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

  function send(value: string) {
    if (!value.trim() || thinking) return;
    const t = value.toLowerCase();
    const next = visibleVisits(state).find(
      (v) => !["Completed", "Cancelled"].includes(v.status),
    );
    let reply =
      "I can help you navigate your care: appointments, reports, medicines and booking. I cannot diagnose symptoms or recommend treatment.";
    if (t.includes("appointment") || t.includes("visit"))
      reply = next
        ? "Your next care moment is with " +
          providerFor(next).name +
          " on " +
          formatDate(next.date) +
          " at " +
          next.time +
          ". It is " +
          next.status.toLowerCase() +
          "."
        : "Your care calendar is clear. Find a care professional to book your next visit.";
    else if (t.includes("report") || t.includes("record"))
      reply =
        "Your health folder has " +
        state.records.length +
        " documents and " +
        state.consultations.length +
        " care plans. Open Records to review them.";
    else if (t.includes("medicine") || t.includes("remind"))
      reply =
        "Open Medicines to track your prescribed routine and add a reminder. Follow your clinician’s prescription; I cannot recommend or change a dose.";
    else if (t.includes("book") || t.includes("doctor") || t.includes("nurse"))
      reply =
        "Find care lets you choose a doctor or nurse, view their profile, and book a time. Your care team can follow the visit through to completion.";
    else if (t.includes("diet"))
      reply =
        "Your clinician or a registered dietitian can help with a plan suited to your needs. This local assistant does not create medical diet plans.";
    setMessages((m) => [...m, { mine: true, text: value }]);
    setText("");
    setThinking(true);
    timer.current = setTimeout(() => {
      setMessages((m) => [...m, { mine: false, text: reply }]);
      setThinking(false);
    }, 650);
  }

  return (
    <Screen
      title="A little help from Bloom"
      subtitle="Your companion for navigating care."
    >
      <GeminiVoiceOverlay
        visible={showVoiceOverlay}
        onClose={onCloseVoice}
      />
      <Touch label="Launch Bloom Voice AI" onPress={() => setVoice(true)}>
        <Card
          style={{
            backgroundColor: "#070C14",
            borderWidth: 1,
            borderColor: "rgba(0, 242, 254, 0.35)",
            shadowColor: "#00F2FE",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.25,
            shadowRadius: 8,
            elevation: 4,
          }}
        >
          <View style={styles.row}>
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: "rgba(0, 242, 254, 0.15)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="mic" color="#00F2FE" size={22} />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "700",
                  color: "#F8FAFC",
                  marginBottom: 2,
                }}
              >
                Bloom Voice AI
              </Text>
              <Text style={{ fontSize: 13, color: "#94A3B8" }}>
                Tap to speak in English, हिन्दी, ಕನ್ನಡ, தமிழ், or తెలుగు
              </Text>
            </View>
            <Icon name="chevron-forward" color="#00F2FE" />
          </View>
        </Card>
      </Touch>

      <Card style={{ backgroundColor: theme.blue }}>
        <View style={styles.row}>
          <Icon name="sparkles-outline" color="#557EB9" />
          <View style={{ flex: 1 }}>
            <Title small>Here for the everyday</Title>
            <Body muted>
              Voice & text care assistant. Not a substitute for a doctor.
            </Body>
          </View>
        </View>
      </Card>

      {messages.map((m, i) => (
        <View
          key={i}
          style={{
            backgroundColor: m.mine ? theme.green : "white",
            padding: 18,
            borderRadius: 22,
            borderBottomLeftRadius: m.mine ? 22 : 6,
            borderBottomRightRadius: m.mine ? 6 : 22,
            alignSelf: m.mine ? "flex-end" : "flex-start",
            maxWidth: "92%",
            borderWidth: m.mine ? 0 : 1,
            borderColor: theme.border,
          }}
        >
          <Text
            style={{
              fontSize: 14,
              lineHeight: 23,
              color: m.mine ? "white" : theme.ink,
            }}
          >
            {m.text}
          </Text>
        </View>
      ))}

      {thinking && (
        <SlideDownFade duration={300} distance={8}>
          <View
            accessibilityLiveRegion="polite"
            accessibilityLabel="Bloom is thinking"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingVertical: 8,
              paddingHorizontal: 14,
              backgroundColor: "#EBF3F8",
              borderRadius: 16,
              alignSelf: "flex-start",
            }}
          >
            <ActivityIndicator size="small" color={theme.green} />
            <Text style={{ fontSize: 13, color: theme.muted, fontWeight: "600" }}>
              Bloom is thinking…
            </Text>
          </View>
        </SlideDownFade>
      )}

      <View style={styles.wrap}>
        {[
          "My next appointment",
          "Show my reports",
          "Medicine reminders",
          "Book a nurse",
        ].map((t) => (
          <Chip key={t} title={t} onPress={() => send(t)} />
        ))}
      </View>

      <Field
        label="Message Bloom"
        value={text}
        onChange={setText}
        placeholder="How can I help with your care?"
        inputProps={{
          returnKeyType: "send",
          onSubmitEditing: () => send(text),
        }}
      />

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Button
            title="Send message"
            disabled={!text.trim() || thinking}
            icon="arrow-up"
            onPress={() => send(text)}
          />
        </View>
        <VoicePoweredOrb size={52} bg="#F6F8FA" onPress={() => setVoice(true)} />
      </View>

      <VoiceModal
        visible={voice}
        onClose={() => setVoice(false)}
        defaultLanguage={(state.profile?.language as any) || "en-IN"}
      />
      <Title small>Take the next step</Title>
      <View style={styles.wrap}>
        <Chip title="Find care →" onPress={() => router.push("/discover")} />
        <Chip
          title="Records →"
          onPress={() => router.push("/(tabs)/records")}
        />
        <Chip title="Medicines →" onPress={() => router.push("/medicines")} />
        <Chip
          title="Appointments →"
          onPress={() => router.push("/(tabs)/appointments")}
        />
      </View>
    </Screen>
  );
}