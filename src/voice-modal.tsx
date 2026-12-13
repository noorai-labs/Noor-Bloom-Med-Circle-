/**
 * Multilingual Voice Assistant Modal for BLOOM MED
 * - Live hands-free call through the Bloom voice worker (see voice/README.md)
 * - When live voice is unavailable, typed questions answered on device by the
 *   patient knowledge engine. Push-to-talk lives in src/legacy and is not used.
 */

import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Animated,
  AppState,
  Easing,
  Modal,
  Image,
  KeyboardAvoidingView,
  useWindowDimensions,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import {
  Button,
  Icon,
  Touch,
  styles,
  theme,
  useReducedMotion,
} from "./components";
import { ClinicContext } from "./store";
import { SUPPORTED_VOICE_LANGUAGES } from "./voice-adapter";
import { VoiceLanguage, VoicePipelineStatus } from "./voice-types";
import {
  AdvancedVoiceResponse,
  ConversationTurn,
  evaluatePatientKnowledge,
} from "./voice-context-engine";
import { getLiveConfig, type LiveConfig } from "./voice-live/api";
import { useLiveVoice, type LiveStatus } from "./voice-live/use-live-voice";

// Live call states shown through the voice visuals.
const LIVE_AS_PIPELINE: Record<LiveStatus, VoicePipelineStatus> = {
  idle: "idle",
  connecting: "requesting_permission",
  reconnecting: "requesting_permission",
  listening: "listening",
  interrupted: "listening",
  thinking: "processing",
  speaking: "speaking",
  muted: "idle",
  unavailable: "error",
  ended: "idle",
};
const LIVE_LABEL: Record<LiveStatus, string> = {
  idle: "Mic off",
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  listening: "Listening",
  interrupted: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  muted: "Muted",
  unavailable: "Unavailable",
  ended: "Call ended",
};
const PROCESSOR_NAMES: Record<string, string> = {
  deepgram: "Deepgram",
  gemini_flash: "Google Gemini",
  cartesia: "Cartesia",
  mock: "a test service",
};
const names = (list: string[] = []) =>
  list.map((p) => PROCESSOR_NAMES[p] ?? p).join(" or ");

function formatFee(offer: Record<string, unknown>) {
  if (typeof offer.feeMinor !== "number")
    return "Charges confirmed by the provider";
  return (
    String(offer.currency ?? "INR") + " " + (offer.feeMinor / 100).toFixed(2)
  );
}

interface VoiceModalProps {
  visible: boolean;
  onClose: () => void;
  defaultLanguage?: VoiceLanguage;
}

const STANDALONE_STOP_COMMANDS = new Set([
  "stop",
  "stop listening",
  "exit",
  "close",
  "bye",
  "रोको",
  "बंद करो",
  "ರುಕೋ",
  "ನಿಲ್ಲಿಸಿ",
  "நிறுத்து",
  "ఆపు",
]);

const VOICE_SAFETY_COPY: Record<
  VoiceLanguage,
  { textOnlyCta: string; backgroundPaused: string }
> = {
  "en-IN": {
    textOnlyCta: "Use Text Instead",
    backgroundPaused: "Live voice ended because the app moved to the background.",
  },
  "hi-IN": {
    textOnlyCta: "लिखकर पूछें",
    backgroundPaused: "ऐप बैकग्राउंड में जाने पर लाइव वॉइस बंद हो गई।",
  },
  "kn-IN": {
    textOnlyCta: "ಟೈಪ್ ಮಾಡಿ ಕೇಳಿ",
    backgroundPaused: "ಆ್ಯಪ್ ಹಿನ್ನೆಲೆಗೆ ಹೋದ ಕಾರಣ ಲೈವ್ ಧ್ವನಿ ನಿಲ್ಲಿಸಲಾಗಿದೆ.",
  },
  "ta-IN": {
    textOnlyCta: "டைப் செய்து கேள்",
    backgroundPaused: "செயலி பின்னணிக்கு சென்றதால் நேரடி குரல் நிறுத்தப்பட்டது.",
  },
  "te-IN": {
    textOnlyCta: "టైప్ చేసి అడగండి",
    backgroundPaused: "యాప్ బ్యాక్‌గ్రౌండ్‌కి వెళ్లడంతో లైవ్ వాయిస్ ఆగిపోయింది.",
  },
};

const TEXT_FALLBACK_NOTICE = "Live voice isn't available right now. Type your question below.";

function isStandaloneStopCommand(text: string): boolean {
  const normalized = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return STANDALONE_STOP_COMMANDS.has(normalized);
}

function formatRouteLabel(route: string, isEmergency?: boolean): string {
  if (isEmergency || route === "/sos") {
    return "Open Emergency SOS Support →";
  }
  switch (route) {
    case "/medicines":
      return "Open Medicines →";
    case "/(tabs)/records":
      return "Open Records →";
    case "/(tabs)/appointments":
      return "Open Appointments →";
    case "/discover":
      return "Open Care Directory →";
    default:
      return "Open Screen →";
  }
}

export function VoiceModal({
  visible,
  onClose,
  defaultLanguage = "en-IN",
}: VoiceModalProps) {
  const clinicStore = useContext(ClinicContext);

  const [status, setStatus] = useState<VoicePipelineStatus>("idle");
  const [selectedLanguage, setSelectedLanguage] =
    useState<VoiceLanguage>(defaultLanguage);
  const [prevDefaultLanguage, setPrevDefaultLanguage] =
    useState<VoiceLanguage>(defaultLanguage);
  if (defaultLanguage !== prevDefaultLanguage) {
    setPrevDefaultLanguage(defaultLanguage);
    setSelectedLanguage(defaultLanguage);
  }
  const [transcript, setTranscript] = useState<string>("");
  const [resolution, setResolution] = useState<AdvancedVoiceResponse | null>(
    null,
  );
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [audioNotice, setAudioNotice] = useState<string>("");
  const [micVolume, setMicVolume] = useState<number>(0);
  const [history, setHistory] = useState<ConversationTurn[]>([]);
  const [docked, setDocked] = useState<boolean>(false);
  const [voiceInput, setVoiceInput] = useState<string>("");
  const [largeText, setLargeText] = useState<boolean>(false);
  const [menu, setMenu] = useState(false);
  // Live (hands-free) call: used only when the server offers it and the caller consents.
  const [liveMode, setLiveMode] = useState(false);
  const [liveConsent, setLiveConsent] = useState<LiveConfig | null>(null);
  const liveConsentAcceptedRef = useRef(false);
  const liveOffRef = useRef(false); // live voice stopped for this visit: text only
  const [prevVisible, setPrevVisible] = useState<boolean>(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (!visible) {
      setLiveConsent(null);
      setHistory([]);
      setTranscript("");
      setResolution(null);
      setVoiceInput("");
      setMenu(false);
      setErrorMsg("");
      setAudioNotice("");
    }
  }

  // Live refs so stable callbacks always read current state & history
  const clinicStateRef = useRef(clinicStore?.state);
  const historyRef = useRef<ConversationTurn[]>(history);
  const selectedLanguageRef = useRef<VoiceLanguage>(selectedLanguage);
  const errorMsgRef = useRef<string>(errorMsg);
  const statusRef = useRef<VoicePipelineStatus>(status);

  useEffect(() => {
    clinicStateRef.current = clinicStore?.state;
  }, [clinicStore?.state]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    selectedLanguageRef.current = selectedLanguage;
  }, [selectedLanguage]);

  useEffect(() => {
    errorMsgRef.current = errorMsg;
  }, [errorMsg]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const { height, width } = useWindowDimensions();
  const compact = height < 700;
  // Lifecycle & cancellation tokens
  const navigationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionGenRef = useRef(0);
  const turnGenRef = useRef(0);
  const pendingNavTokenRef = useRef(0);
  const mountedRef = useRef(true);
  const isHandoffNavigationRef = useRef(false);
  const startLiveSessionRef = useRef<() => Promise<void>>(async () => {});
  const live = useLiveVoice({
    getToken: clinicStore?.cloud?.voice?.token,
    space: clinicStore?.cloud?.spaceId ?? "",
    language: selectedLanguage,
    onNavigate: (route) => handleNavigate(route),
    onSos: () => handleNavigate("/sos"),
    onLanguage: (language) => {
      // Only languages the app knows; the worker already switched recognition and voice.
      if (SUPPORTED_VOICE_LANGUAGES.some((l) => l.code === language))
        setSelectedLanguage(language as VoiceLanguage);
    },
    onFallback: () => {
      // Text is the only fallback.
      liveOffRef.current = true;
      setLiveMode(false);
      setStatus("idle");
      setAudioNotice("Live voice has stopped. You can keep going by typing.");
      setDocked(true);
    },
  });
  const endLive = live.end;
  const liveStatusRef = useRef<LiveStatus>(live.status);
  useEffect(() => {
    liveStatusRef.current = live.status;
  }, [live.status]);

  const cancelPendingNavigation = useCallback(() => {
    pendingNavTokenRef.current++;
    if (navigationTimerRef.current) {
      clearTimeout(navigationTimerRef.current);
      navigationTimerRef.current = null;
    }
  }, []);

  const stopAll = useCallback(
    (_keepSpeaking = false) => {
      sessionGenRef.current++;
      turnGenRef.current++;
      cancelPendingNavigation();
      endLive();

      if (mountedRef.current) {
        setStatus("idle");
        setMicVolume(0);
        setLiveMode(false);
      }
    },
    [cancelPendingNavigation, endLive],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (!isHandoffNavigationRef.current) {
        stopAll(false);
      }
    };
  }, [stopAll]);

  // Auto-start listening when opened; clean up when closed externally
  useEffect(() => {
    if (visible) {
      const timer = setTimeout(() => {
        if (mountedRef.current) {
          setDocked(false);
          setVoiceInput("");
          void startLiveSessionRef.current();
        }
      }, 40);
      return () => clearTimeout(timer);
    } else {
      liveConsentAcceptedRef.current = false;
      liveOffRef.current = false;
      historyRef.current = [];
      if (isHandoffNavigationRef.current) {
        isHandoffNavigationRef.current = false;
        return;
      }
      stopAll(false);
    }
  }, [visible, stopAll]);

  // Immediately stop microphone capture and playback if the app moves to background or tab hides
  useEffect(() => {
    if (!visible) return;

    const handleBackgroundInterruption = () => {
      if (isHandoffNavigationRef.current) return;
      const wasActive =
        statusRef.current === "listening" ||
        statusRef.current === "speaking" ||
        statusRef.current === "processing" ||
        statusRef.current === "requesting_permission";
      stopAll(false);
      if (wasActive && mountedRef.current) {
        setAudioNotice(
          VOICE_SAFETY_COPY[selectedLanguageRef.current].backgroundPaused,
        );
      }
    };

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      // The system microphone permission dialog can briefly make iOS inactive.
      if (
        nextState === "inactive" &&
        (statusRef.current === "requesting_permission" ||
          liveStatusRef.current === "connecting")
      )
        return;
      if (nextState !== "active") {
        handleBackgroundInterruption();
      }
    });

    const handleVisibilityChange = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        handleBackgroundInterruption();
      }
    };

    if (Platform.OS === "web" && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.addEventListener("pagehide", handleBackgroundInterruption);
    }

    return () => {
      appStateSub.remove();
      if (Platform.OS === "web" && typeof document !== "undefined") {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange,
        );
      }
      if (Platform.OS === "web" && typeof window !== "undefined") {
        window.removeEventListener("pagehide", handleBackgroundInterruption);
      }
    };
  }, [visible, stopAll]);

  function handleNavigate(route: string) {
    isHandoffNavigationRef.current = false;
    stopAll(false);
    onClose();
    router.push(route as any);
  }

  // Typed questions: answered on device by the patient knowledge engine, no audio.
  async function handleSpokenTranscript(finalText: string) {
    if (!finalText.trim()) return;

    if (isStandaloneStopCommand(finalText)) {
      stopAll(false);
      onClose();
      return;
    }

    const capturedSession = sessionGenRef.current;
    const capturedTurn = ++turnGenRef.current;

    setTranscript(finalText);
    setErrorMsg("");
    errorMsgRef.current = "";
    setAudioNotice("");
    setStatus("processing");

    try {
      const lang = selectedLanguageRef.current;
      const res = evaluatePatientKnowledge(
        finalText,
        lang,
        clinicStateRef.current,
        historyRef.current,
      );

      if (
        !mountedRef.current ||
        capturedSession !== sessionGenRef.current ||
        capturedTurn !== turnGenRef.current
      ) {
        return;
      }

      setResolution(res);

      if (Platform.OS !== "web") {
        Haptics.selectionAsync().catch(() => {});
      }

      const nextTurn: ConversationTurn = {
        user: finalText,
        bloom: res.spokenResponse,
        topic: res.category as ConversationTurn["topic"],
        medicineId: res.medicineId,
      };
      const updatedHistory = [...historyRef.current, nextTurn];
      historyRef.current = updatedHistory;
      setHistory(updatedHistory);

      setStatus("idle");
    } catch {
      if (
        !mountedRef.current ||
        capturedSession !== sessionGenRef.current ||
        capturedTurn !== turnGenRef.current
      ) {
        return;
      }
      setStatus("error");
      setErrorMsg("Error generating voice response.");
    }
  }

  // Returns true when the live (hands-free) path took over or is waiting for consent.
  async function tryStartLive(capturedSession: number) {
    const voice = clinicStore?.cloud?.voice;
    if (!voice?.token || liveOffRef.current) return false;
    let config: LiveConfig;
    try {
      config = await getLiveConfig(await voice.token());
    } catch {
      return false;
    }
    if (!mountedRef.current || capturedSession !== sessionGenRef.current)
      return true;
    if (!config.live || !config.languages.includes(selectedLanguageRef.current))
      return false;
    if (!liveConsentAcceptedRef.current) {
      setLiveConsent(config);
      setStatus("idle");
      return true;
    }
    setLiveConsent(null);
    setLiveMode(true);
    setDocked(false);
    await live.start(config.consentVersion);
    return true;
  }

  async function startLiveSession() {
    isHandoffNavigationRef.current = false;
    stopAll(false);
    const capturedSession = sessionGenRef.current;

    setTranscript("");
    setResolution(null);
    setErrorMsg("");
    errorMsgRef.current = "";
    setAudioNotice("");
    if (await tryStartLive(capturedSession)) return;
    if (!mountedRef.current || capturedSession !== sessionGenRef.current) return;
    // No live voice: open the typing view.
    setStatus("idle");
    setAudioNotice(TEXT_FALLBACK_NOTICE);
    setDocked(true);
  }

  useEffect(() => {
    startLiveSessionRef.current = startLiveSession;
  });

  function handleMicToggle() {
    if (liveMode && live.active) {
      if (live.status === "speaking") live.interrupt();
      else live.mute(!live.muted);
      return;
    }
    void startLiveSession();
  }

  function handleInlineSubmit() {
    const trimmed = voiceInput.trim();
    if (!trimmed) return;
    setVoiceInput("");
    setDocked(true);
    submitText(trimmed);
  }

  function submitText(value: string) {
    if (liveMode && live.active) {
      live.sendText(value);
      return;
    }
    stopAll(false);
    void handleSpokenTranscript(value);
  }
  // In a live call the same visuals are driven by worker events and real audio levels.
  const shownStatus = liveMode ? LIVE_AS_PIPELINE[live.status] : status;
  const shownVolume = liveMode
    ? Math.round(
        (live.status === "speaking" ? live.level.bloom : live.level.mic) * 100,
      )
    : micVolume;
  const shownTranscript = liveMode ? live.interim : transcript;
  const shownHistory: ConversationTurn[] = liveMode
    ? live.turns.reduce<ConversationTurn[]>((turns, t) => {
        if (t.role === "caller") return [...turns, { user: t.text, bloom: "" }];
        const prev = turns[turns.length - 1];
        return prev && !prev.bloom
          ? [...turns.slice(0, -1), { ...prev, bloom: t.text }]
          : [...turns, { user: "", bloom: t.text }];
      }, [])
    : history;
  const stateLabel = liveMode
    ? LIVE_LABEL[live.status]
    : {
        idle: "Mic off",
        requesting_permission: "Connecting",
        listening: "Listening",
        processing: "Thinking",
        speaking: "Speaking",
        error: "Unavailable",
      }[status];
  const action =
    liveMode && live.active
      ? live.status === "speaking"
        ? "Stop"
        : live.muted
          ? "Unmute"
          : "Mute"
      : status === "speaking"
        ? "Stop"
        : status === "listening"
          ? "Mute"
          : status === "processing" || status === "requesting_permission"
            ? "Cancel"
            : status === "error"
              ? "Retry"
              : "Start";
  const last = shownHistory[shownHistory.length - 1];
  const caption =
    shownStatus === "processing" ||
    (shownStatus === "listening" &&
      shownTranscript &&
      last?.user !== shownTranscript)
      ? shownTranscript
      : last?.bloom;
  const disclosing = !!liveConsent;
  const hasVoiceInput = voiceInput.trim().length > 0;

  function closeVoice() {
    stopAll(false);
    onClose();
  }

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={false}
      onRequestClose={closeVoice}
    >
      <SafeAreaView style={localStyles.screen}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ flex: 1, width: "100%", maxWidth: 520, alignSelf: "center" }}
        >
          <View style={[localStyles.topBar, width < 380 && { gap: 5 }]}>
            <Touch
              label="Back to Bloom AI"
              onPress={closeVoice}
              style={styles.iconButton}
            >
              <Icon name="arrow-back" color={theme.ink} />
            </Touch>
            <Text
              style={{
                fontSize: width < 380 ? 17 : 21,
                fontWeight: "700",
                color: theme.ink,
                flex: 1,
              }}
            >
              Bloom Voice
            </Text>
            <Touch
              label="Choose voice language"
              onPress={() => setMenu(!menu)}
              style={localStyles.language}
            >
              <Text style={{ fontSize: 16, color: theme.ink }}>
                {
                  SUPPORTED_VOICE_LANGUAGES.find(
                    (l) => l.code === selectedLanguage,
                  )?.nativeLabel
                }
              </Text>
              <Icon
                name={menu ? "chevron-up" : "chevron-down"}
                size={17}
                color={theme.ink}
              />
            </Touch>
            <Touch
              label={largeText ? "Standard text size" : "Larger text"}
              onPress={() => setLargeText(!largeText)}
              style={{ padding: 8, minHeight: 44, justifyContent: "center" }}
            >
              <Text
                style={{
                  fontSize: 19,
                  fontWeight: "600",
                  color: largeText ? theme.green : theme.ink,
                }}
              >
                Aa
              </Text>
            </Touch>
          </View>
          {menu && (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 6,
                paddingVertical: 8,
              }}
            >
              {SUPPORTED_VOICE_LANGUAGES.map((lang) => (
                <Touch
                  key={lang.code}
                  label={
                    lang.label +
                    (lang.code === selectedLanguage ? ", selected" : "")
                  }
                  style={[
                    localStyles.language,
                    lang.code === selectedLanguage && {
                      backgroundColor: theme.mint,
                    },
                  ]}
                  onPress={() => {
                    setMenu(false);
                    if (lang.code === selectedLanguage) return;
                    selectedLanguageRef.current = lang.code;
                    setSelectedLanguage(lang.code);
                    if (status !== "idle" && status !== "error")
                      void startLiveSession();
                  }}
                >
                  <Text style={{ color: theme.ink }}>{lang.nativeLabel}</Text>
                </Touch>
              ))}
            </View>
          )}
          <ScrollView
            style={{ flex: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: docked ? "flex-start" : "center",
              gap: compact ? 10 : 16,
              paddingVertical: 12,
            }}
          >
            {!disclosing && (
              <>
                {!docked && (
                  <View style={{ alignItems: "center", gap: 12 }}>
                    <View
                      style={[
                        localStyles.ring,
                        {
                          width: compact ? 112 : 152,
                          height: compact ? 112 : 152,
                        },
                      ]}
                    >
                      <View
                        style={[
                          localStyles.ring,
                          { width: "83%", height: "83%" },
                        ]}
                      >
                        <Image
                          source={require("../assets/intro_tile_icon.png")}
                          style={{ width: "78%", height: "78%" }}
                          resizeMode="contain"
                        />
                      </View>
                    </View>
                    <Text
                      style={{
                        color: theme.ink,
                        fontSize: compact ? 24 : 29,
                        fontWeight: "700",
                      }}
                    >
                      MedBloom
                    </Text>
                  </View>
                )}
                <Text
                  accessibilityLiveRegion="polite"
                  style={{
                    textAlign: "center",
                    color: theme.ink,
                    fontSize: largeText ? 26 : 21,
                    fontWeight: "600",
                  }}
                >
                  {stateLabel}
                </Text>
                {!docked && (
                  <>
                    <VoiceWave status={shownStatus} volume={shownVolume} />
                    {!!caption && (
                      <Text
                        style={{
                          textAlign: "center",
                          color: theme.ink,
                          fontSize: largeText ? 21 : 17,
                          lineHeight: largeText ? 30 : 25,
                        }}
                      >
                        {caption}
                      </Text>
                    )}
                  </>
                )}
                {docked && (
                  <View style={localStyles.qaContent}>
                    {shownHistory.length === 0 &&
                      !shownTranscript &&
                      !resolution &&
                      !errorMsg && (
                        <View style={localStyles.emptyQaCard}>
                          <Text
                            style={[
                              localStyles.emptyQaText,
                              largeText && { fontSize: 17, lineHeight: 24 },
                            ]}
                          >
                            Type a question below, or tap Start for a live call.
                          </Text>
                        </View>
                      )}

                    {shownHistory.map((turn, idx) => (
                      <View key={idx} style={localStyles.qaPair}>
                        {!!turn.user && (
                          <View style={localStyles.userBubble}>
                            <Text
                              style={[
                                localStyles.userBubbleText,
                                largeText && { fontSize: 17, lineHeight: 24 },
                              ]}
                            >
                              {turn.user}
                            </Text>
                          </View>
                        )}
                        {!!turn.bloom && (
                          <View style={localStyles.bloomCard}>
                            <Text
                              style={[
                                localStyles.bloomCardText,
                                largeText && { fontSize: 18, lineHeight: 27 },
                              ]}
                            >
                              {turn.bloom}
                            </Text>
                          </View>
                        )}
                      </View>
                    ))}

                    {shownTranscript !== "" &&
                      last?.user !== shownTranscript && (
                        <View style={localStyles.userBubble}>
                          <Text
                            style={[
                              localStyles.userBubbleText,
                              largeText && { fontSize: 17, lineHeight: 24 },
                            ]}
                          >
                            {shownTranscript}
                          </Text>
                        </View>
                      )}
                  </View>
                )}
                {liveMode && live.offer && (
                  <View
                    style={localStyles.disclosureCard}
                    accessibilityLiveRegion="polite"
                  >
                    <Text style={localStyles.disclosureTitle}>
                      Check this appointment request
                    </Text>
                    <Text style={localStyles.disclosureBody}>
                      {[
                        String(live.offer.providerName ?? "") +
                          (live.offer.kind
                            ? " (" + String(live.offer.kind) + ")"
                            : ""),
                        String(live.offer.service ?? ""),
                        String(live.offer.date ?? "") +
                          " at " +
                          String(live.offer.time ?? "") +
                          " (" +
                          String(live.offer.timeZone ?? "") +
                          ")",
                        formatFee(live.offer),
                      ].join("\n")}
                    </Text>
                    <Text style={localStyles.disclosureBody}>
                      Say yes to send the request, or no to change it.
                    </Text>
                    <View style={localStyles.disclosureActions}>
                      <Touch
                        label="Yes, send the request"
                        onPress={() => live.sendText("yes")}
                        style={localStyles.disclosureAllowBtn}
                      >
                        <Text style={localStyles.disclosureAllowText}>
                          Yes, send request
                        </Text>
                      </Touch>
                      <Touch
                        label="No, change it"
                        onPress={() => live.sendText("no")}
                        style={localStyles.disclosureTextBtn}
                      >
                        <Text style={localStyles.disclosureTextBtnLabel}>
                          No, change it
                        </Text>
                      </Touch>
                    </View>
                  </View>
                )}
                {liveMode && live.booking && (
                  <View style={localStyles.noticeBanner}>
                    <Text style={localStyles.noticeBannerText}>
                      {live.booking.status === "Confirmed"
                        ? "Appointment confirmed."
                        : live.booking.status === "Requested"
                          ? "Request sent. Check Appointments for its status."
                          : "The request was not sent. Choose another time."}
                    </Text>
                  </View>
                )}
                {resolution?.targetRoute && (
                  <View style={{ marginTop: 6 }}>
                    <Button
                      title={formatRouteLabel(
                        resolution.targetRoute,
                        resolution.isEmergencyAlert,
                      )}
                      danger={resolution.isEmergencyAlert}
                      onPress={() => handleNavigate(resolution.targetRoute!)}
                    />
                  </View>
                )}

                {resolution?.followUps && resolution.followUps.length > 0 && (
                  <View style={localStyles.followUpRow}>
                    {resolution.followUps.map((chip) => (
                      <Touch
                        key={chip}
                        label={chip}
                        onPress={() => submitText(chip)}
                        style={localStyles.followUpChip}
                      >
                        <Text style={localStyles.followUpChipText}>{chip}</Text>
                      </Touch>
                    ))}
                  </View>
                )}
              </>
            )}
            {liveConsent ? (
              <View style={localStyles.disclosureCard}>
                <Text style={localStyles.disclosureTitle}>
                  Before Bloom listens hands-free
                </Text>
                <Text
                  style={[
                    localStyles.disclosureBody,
                    largeText && { fontSize: 15, lineHeight: 22 },
                  ]}
                >
                  {"In a live call your microphone audio streams to " +
                    (names(liveConsent.processors[selectedLanguage]?.asr) ||
                      "a speech service") +
                    " to turn speech into text, before anything is removed. Replies are written by " +
                    (names(liveConsent.processors[selectedLanguage]?.llm) ||
                      "an AI service") +
                    " and spoken by " +
                    (names(liveConsent.processors[selectedLanguage]?.tts) ||
                      "a voice service") +
                    ". Audio is not recorded. Bloom cannot give medical advice. Keep private medical details out of voice, or type instead."}
                </Text>
                <View style={localStyles.disclosureActions}>
                  <Touch
                    label="Start live call"
                    onPress={() => {
                      liveConsentAcceptedRef.current = true;
                      setLiveConsent(null);
                      void startLiveSession();
                    }}
                    style={localStyles.disclosureAllowBtn}
                  >
                    <Text style={localStyles.disclosureAllowText}>
                      Start live call
                    </Text>
                  </Touch>
                  <Touch
                    label={
                      VOICE_SAFETY_COPY[selectedLanguage].textOnlyCta
                    }
                    onPress={() => {
                      setLiveConsent(null);
                      setDocked(true);
                      setStatus("idle");
                    }}
                    style={localStyles.disclosureTextBtn}
                  >
                    <Text style={localStyles.disclosureTextBtnLabel}>
                      {VOICE_SAFETY_COPY[selectedLanguage].textOnlyCta}
                    </Text>
                  </Touch>
                </View>
              </View>
            ) : errorMsg !== "" ? (
              <View style={localStyles.errorBanner}>
                <Text style={localStyles.errorBannerText}>{errorMsg}</Text>
              </View>
            ) : liveMode && live.notice !== "" ? (
              <View style={localStyles.noticeBanner}>
                <Text style={localStyles.noticeBannerText}>{live.notice}</Text>
              </View>
            ) : audioNotice !== "" ? (
              <View style={localStyles.noticeBanner}>
                <Text style={localStyles.noticeBannerText}>{audioNotice}</Text>
              </View>
            ) : null}
          </ScrollView>
          {docked && !disclosing && (
            <View style={localStyles.miniInputPill}>
              <TextInput
                value={voiceInput}
                onChangeText={setVoiceInput}
                placeholder="Ask Bloom..."
                placeholderTextColor={theme.muted}
                returnKeyType="send"
                onSubmitEditing={handleInlineSubmit}
                underlineColorAndroid="transparent"
                style={[
                  localStyles.miniTextInput,
                  largeText && { fontSize: 16 },
                ]}
                accessibilityLabel="Ask Bloom inside voice mode"
              />
              {hasVoiceInput && (
                <Touch
                  label="Send question"
                  onPress={handleInlineSubmit}
                  style={localStyles.inlineSendBtn}
                >
                  <Icon name="arrow-up" color="white" size={18} />
                </Touch>
              )}
            </View>
          )}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingTop: 10,
            }}
          >
            {!disclosing && (
              <>
                <VoiceControl
                  title={docked ? "Voice" : "Type"}
                  icon={docked ? "radio-outline" : "chatbox-ellipses-outline"}
                  onPress={() => {
                    if (!docked && !(liveMode && live.active)) stopAll(false);
                    setDocked(!docked);
                  }}
                />
                <VoiceControl
                  primary
                  title={action}
                  icon={
                    action === "Mute"
                      ? "mic-off-outline"
                      : action === "Unmute"
                        ? "mic-outline"
                        : action === "Stop" || action === "Cancel"
                          ? "stop-outline"
                          : "mic-outline"
                  }
                  onPress={() => {
                    if (liveMode && live.active) handleMicToggle();
                    else if (status === "requesting_permission") stopAll(false);
                    else {
                      setDocked(false);
                      handleMicToggle();
                    }
                  }}
                />
              </>
            )}
            <VoiceControl title="End" icon="call" onPress={closeVoice} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const localStyles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.bg,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 18,
    justifyContent: "space-between",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },

  language: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    paddingHorizontal: 10,
    minHeight: 44,
    borderRadius: 12,
    borderColor: "#BCCDC9",
    borderWidth: 1,
  },
  ring: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#B4DCD3",
  },
  followUpRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  followUpChip: {
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 20,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
  },
  followUpChipText: { fontSize: 14, fontWeight: "600", color: theme.green },
  qaContent: {
    gap: 12,
    paddingBottom: 12,
  },
  emptyQaCard: {
    backgroundColor: theme.bg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 16,
  },
  emptyQaText: {
    fontSize: 14,
    lineHeight: 20,
    color: theme.muted,
  },
  qaPair: {
    gap: 8,
  },
  userBubble: {
    alignSelf: "flex-end",
    backgroundColor: theme.green,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderBottomRightRadius: 4,
    maxWidth: "84%",
  },
  userBubbleText: {
    color: "white",
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
  },
  bloomCard: {
    alignSelf: "flex-start",
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    borderBottomLeftRadius: 4,
    maxWidth: "90%",
  },
  bloomCardText: {
    color: theme.ink,
    fontSize: 14,
    lineHeight: 21,
  },
  errorBanner: {
    marginTop: 8,
    backgroundColor: "#FDECEC",
    borderColor: "#F5C2C7",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
    maxWidth: "92%",
  },
  errorBannerText: {
    fontSize: 12,
    fontWeight: "600",
    color: theme.red,
    textAlign: "center",
  },
  noticeBanner: {
    marginTop: 8,
    backgroundColor: "#FEF3C7",
    borderColor: "#FDE68A",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
    maxWidth: "92%",
  },
  noticeBannerText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#92400E",
    textAlign: "center",
  },
  disclosureCard: {
    marginTop: 10,
    backgroundColor: theme.bg,
    borderColor: "#CBE7DC",
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    maxWidth: "94%",
    gap: 6,
  },
  disclosureTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: theme.ink,
    textAlign: "center",
  },
  disclosureBody: {
    fontSize: 13,
    lineHeight: 19,
    color: theme.muted,
    textAlign: "center",
  },
  disclosureActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
    marginTop: 4,
  },
  disclosureAllowBtn: {
    backgroundColor: theme.green,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  disclosureAllowText: {
    color: "white",
    fontSize: 13,
    fontWeight: "700",
  },
  disclosureTextBtn: {
    backgroundColor: theme.mint,
    borderWidth: 1,
    borderColor: "#CBE7DC",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  disclosureTextBtnLabel: {
    color: theme.green,
    fontSize: 13,
    fontWeight: "600",
  },
  miniInputPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "white",
    borderRadius: 26,
    borderWidth: 1,
    borderColor: "#DCE7E0",
    paddingLeft: 16,
    paddingRight: 6,
    minHeight: 48,
  },
  miniTextInput: {
    flex: 1,
    fontSize: 14,
    color: theme.ink,
    paddingVertical: 10,
    borderWidth: 0,
    ...(Platform.OS === "web"
      ? ({ outlineStyle: "none", outlineWidth: 0 } as any)
      : {}),
  },
  inlineSendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: theme.green,
    alignItems: "center",
    justifyContent: "center",
  },
});
function VoiceControl({
  title,
  icon,
  onPress,
  primary = false,
}: {
  title: string;
  icon: React.ComponentProps<typeof Icon>["name"];
  onPress: () => void;
  primary?: boolean;
}) {
  const end = title === "End";
  const size = primary ? 68 : 54;
  return (
    <Touch
      label={title}
      onPress={onPress}
      style={{ flex: 1, alignItems: "center", gap: 6 }}
    >
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: primary ? theme.green : theme.bg,
          borderWidth: 1,
          borderColor: end ? theme.red : primary ? theme.green : "#98AAA9",
        }}
      >
        <View style={end ? { transform: [{ rotate: "135deg" }] } : undefined}>
          <Icon
            name={icon}
            size={primary ? 31 : 24}
            color={primary ? "white" : end ? theme.red : theme.ink}
          />
        </View>
      </View>
      <Text style={{ color: theme.ink, fontSize: 15 }}>{title}</Text>
    </Touch>
  );
}
function VoiceWave({
  status,
  volume,
}: {
  status: VoicePipelineStatus;
  volume: number;
}) {
  const reduced = useReducedMotion();
  const [phase] = useState(() => new Animated.Value(0));
  const active =
    status === "listening" || status === "processing" || status === "speaking";
  useEffect(() => {
    phase.setValue(0);
    if (!active || reduced) return;
    const loop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: status === "processing" ? 1600 : 1100,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
        isInteraction: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, status, active, reduced]);
  const speaking = status === "speaking";
  const count = speaking ? 72 : 31;
  const waves = React.useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const samples = Array.from({ length: 13 }, (_, j) =>
          Math.sin(
            2 * Math.PI * ((i / (count - 1)) * (speaking ? 2.5 : 2) - j / 12),
          ),
        );
        return phase.interpolate({
          inputRange: samples.map((_, j) => j / 12),
          outputRange: samples.map((v) =>
            speaking ? v * 14 : 0.64 + v * 0.35,
          ),
        });
      }),
    [count, speaking, phase],
  );
  return (
    <View
      accessible={false}
      style={{
        alignSelf: "center",
        width: "92%",
        maxWidth: 320,
        height: 48,
        flexDirection: "row",
      }}
    >
      {waves.map((motion, i) => {
        const height =
          active && !speaking
            ? 6 +
              Math.sin((Math.PI * i) / (count - 1)) ** 4 *
                (status === "processing" ? 12 : Math.min(38, 14 + volume * 0.4))
            : 4;
        return (
          <View
            key={i}
            style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          >
            <Animated.View
              style={{
                width: speaking ? 5 : 4,
                height,
                borderRadius: 4,
                backgroundColor: theme.green,
                transform: speaking
                  ? [{ translateY: motion }]
                  : [{ scaleY: motion }],
              }}
            />
          </View>
        );
      })}
    </View>
  );
}
