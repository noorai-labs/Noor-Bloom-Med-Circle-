import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AppState,
  Modal,
  KeyboardAvoidingView,
  useWindowDimensions,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import { useSharedValue } from "react-native-reanimated";
import { Button, Icon, Touch, styles, theme } from "./components";
import { VoiceStage } from "./components/voice-stage";
import { ClinicContext } from "./store";
import { COPY } from "./chat/copy";
import { readChoice, saveChoice, type ConsentChoice } from "./chat/consent";
import { SUPPORTED_VOICE_LANGUAGES } from "./voice-adapter";
import { VoiceLanguage, VoicePipelineStatus } from "./voice-types";
import {
  AdvancedVoiceResponse,
  ConversationTurn,
  evaluatePatientKnowledge,
} from "./voice-context-engine";
import { getLiveConfig, LiveError, type LiveConfig } from "./voice-live/api";
import {
  RESUME_WINDOW_MS,
  useLiveVoice,
  type LiveStatus,
} from "./voice-live/use-live-voice";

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
  sarvam: "Sarvam",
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
  conversationId?: string | null;
  retentionDays?: number;
  onTextSaving?: (conversationId: string) => void;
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

const VOICE_SAFETY_COPY: Record<VoiceLanguage, { backgroundPaused: string }> = {
  "en-IN": {
    backgroundPaused:
      "Live voice ended because the app moved to the background.",
  },
  "hi-IN": {
    backgroundPaused: "ऐप बैकग्राउंड में जाने पर लाइव वॉइस बंद हो गई।",
  },
  "kn-IN": {
    backgroundPaused: "ಆ್ಯಪ್ ಹಿನ್ನೆಲೆಗೆ ಹೋದ ಕಾರಣ ಲೈವ್ ಧ್ವನಿ ನಿಲ್ಲಿಸಲಾಗಿದೆ.",
  },
  "ta-IN": {
    backgroundPaused:
      "செயலி பின்னணிக்கு சென்றதால் நேரடி குரல் நிறுத்தப்பட்டது.",
  },
  "te-IN": {
    backgroundPaused:
      "యాప్ బ్యాక్‌గ్రౌండ్‌కి వెళ్లడంతో లైవ్ వాయిస్ ఆగిపోయింది.",
  },
};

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
  conversationId,
  retentionDays,
  onTextSaving,
}: VoiceModalProps) {
  const clinicStore = useContext(ClinicContext);
  const userId = clinicStore?.cloud?.userId ?? "";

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
  const levels = useSharedValue({ mic: 0, bloom: 0 });
  const [history, setHistory] = useState<ConversationTurn[]>([]);
  const [docked, setDocked] = useState<boolean>(false);
  const [voiceInput, setVoiceInput] = useState<string>("");
  const [largeText, setLargeText] = useState<boolean>(false);
  const [menu, setMenu] = useState(false);
  const [liveMode, setLiveMode] = useState(false);
  const [liveConsent, setLiveConsent] = useState<LiveConfig | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [textChoice, setTextChoice] = useState<ConsentChoice | null>(null);
  const [askText, setAskText] = useState<"start" | "change" | null>(null);
  const chatCopy = COPY[selectedLanguage];
  const [prevVisible, setPrevVisible] = useState<boolean>(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (!visible) {
      setLiveConsent(null);
      setAskText(null);
      setHistory([]);
      setTranscript("");
      setResolution(null);
      setVoiceInput("");
      setMenu(false);
      setErrorMsg("");
      setAudioNotice("");
    }
  }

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
    conversationId,
    onConversation: onTextSaving,
    onLevel: (mic, bloom) => {
      levels.set({ mic, bloom });
    },
    onNavigate: (route) => handleNavigate(route),
    onCallerEnded: closeVoice,
    onSos: () => handleNavigate("/sos"),
    onLanguage: (language) => {
      if (SUPPORTED_VOICE_LANGUAGES.some((l) => l.code === language))
        setSelectedLanguage(language as VoiceLanguage);
    },
    onFallback: () => {
      stopAll();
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
        levels.set({ mic: 0, bloom: 0 });
        setLiveMode(false);
      }
    },
    [cancelPendingNavigation, endLive, levels],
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
      historyRef.current = [];
      if (isHandoffNavigationRef.current) {
        isHandoffNavigationRef.current = false;
        return;
      }
      stopAll(false);
    }
  }, [visible, stopAll]);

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

  async function handleSpokenTranscript(finalText: string) {
    if (!finalText.trim()) return;

    if (isStandaloneStopCommand(finalText)) {
      stopAll(false);
      onClose();
      return;
    }

    const capturedSession = sessionGenRef.current;
    const capturedTurn = ++turnGenRef.current;

    setResolution(null);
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

  async function tryStartLive(
    capturedSession: number,
    accepted: LiveConfig | null,
  ) {
    const voice = clinicStore?.cloud?.voice;
    if (!voice?.token) return "Sign in to use live voice.";
    let config: LiveConfig;
    try {
      config = await getLiveConfig(await voice.token());
    } catch (error) {
      if (error instanceof LiveError && error.status === 401)
        return "Sign in again to use live voice.";
      return "Could not reach the voice service. Check your connection and retry.";
    }
    if (!mountedRef.current || capturedSession !== sessionGenRef.current)
      return;
    if (config.routeVersion === null)
      return "Live voice isn't configured on this server yet. You can type below.";
    if (!config.languages.includes(selectedLanguageRef.current))
      return "Live voice isn't available in this language. Choose another language.";
    if (!config.live)
      return "The voice service isn't ready. Tap Start to retry or type below.";
    const textVersion = config.textConsentVersion;
    const choice = textVersion
      ? await readChoice("voice-text", userId, textVersion)
      : null;
    if (!mountedRef.current || capturedSession !== sessionGenRef.current)
      return;
    setTextChoice(choice);
    if (
      !accepted ||
      accepted.consentVersion !== config.consentVersion ||
      accepted.routeVersion !== config.routeVersion
    ) {
      setLiveConsent(config);
      setStatus("idle");
      return;
    }
    if (textVersion && !choice) {
      setAskText("start");
      setDetailsOpen(true);
      setStatus("idle");
      return;
    }
    setAskText(null);
    setDetailsOpen(false);
    setLiveConsent(null);
    setStatus("idle");
    setLiveMode(true);
    setDocked(false);
    await live.start(
      config.consentVersion,
      selectedLanguageRef.current,
      choice === "yes" ? textVersion : undefined,
    );
  }

  async function chooseText(choice: ConsentChoice) {
    const version = liveConsent?.textConsentVersion;
    if (!version) return;
    const starting = askText === "start";
    setAskText(null);
    setTextChoice(choice);
    const saved = saveChoice("voice-text", userId, version, choice);
    if (starting) await startLiveSession(liveConsent);
    await saved;
  }

  async function turnOffText() {
    setAudioNotice(
      (await live.stopSaving())
        ? chatCopy.voiceTurnedOff
        : chatCopy.voiceTurnOffFailed,
    );
  }

  async function startLiveSession(accepted: LiveConfig | null = null) {
    isHandoffNavigationRef.current = false;
    stopAll(false);
    const capturedSession = sessionGenRef.current;

    setTranscript("");
    setResolution(null);
    setErrorMsg("");
    errorMsgRef.current = "";
    setAudioNotice("");
    setStatus("requesting_permission");
    const notice = await tryStartLive(capturedSession, accepted);
    if (!notice) return;
    if (!mountedRef.current || capturedSession !== sessionGenRef.current)
      return;
    setStatus("idle");
    setAudioNotice(notice);
    setDocked(true);
  }

  useEffect(() => {
    startLiveSessionRef.current = startLiveSession;
  });

  function handleMicToggle() {
    if (liveMode && live.active) {
      live.mute(!live.muted);
      return;
    }
    void startLiveSession(liveConsent);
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
  const shownStatus = liveMode ? LIVE_AS_PIPELINE[live.status] : status;
  const connecting = shownStatus === "requesting_permission";
  const reconnecting = liveMode && live.status === "reconnecting";
  useEffect(() => {
    if (!visible || !connecting) return;
    const timeout = setTimeout(
      () => {
        stopAll();
        setStatus("error");
        setAudioNotice(
          "The connection timed out. Retry or type your question.",
        );
        setDocked(true);
      },
      reconnecting ? RESUME_WINDOW_MS : 30_000,
    );
    return () => clearTimeout(timeout);
  }, [visible, connecting, reconnecting, stopAll]);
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
  const action = connecting
    ? "Cancel"
    : liveMode && live.active
      ? live.muted
        ? "Unmute"
        : "Mute"
      : status === "processing"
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
  const disclosing = !!liveConsent && detailsOpen;
  const [bodyHeight, setBodyHeight] = useState(0);
  const mini =
    !disclosing &&
    !!(
      (liveMode && live.active && live.offer) ||
      resolution?.targetRoute ||
      resolution?.followUps?.length
    );
  const available = bodyHeight || Math.max(0, height - 230);
  const editing = docked || disclosing;
  const faceSize = Math.max(
    56,
    Math.min(
      editing ? 100 : compact ? 216 : 274,
      Math.floor(available * (editing ? 0.28 : 0.47)),
    ),
  );
  const canInterrupt = liveMode && live.status === "speaking";
  const guide = canInterrupt
    ? "Tap to interrupt Bloom"
    : liveMode && live.muted
      ? "Unmute to speak, or type a message."
      : "";
  const hasVoiceInput = voiceInput.trim().length > 0;

  function closeVoice() {
    setDetailsOpen(false);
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
                    if (live.active && live.switchLanguage(lang.code)) return;
                    selectedLanguageRef.current = lang.code;
                    setSelectedLanguage(lang.code);
                    if (
                      live.active ||
                      (status !== "idle" && status !== "error")
                    )
                      void startLiveSession();
                  }}
                >
                  <Text style={{ color: theme.ink }}>{lang.nativeLabel}</Text>
                </Touch>
              ))}
            </View>
          )}
          <View
            style={{ flex: 1, minHeight: 0 }}
            onLayout={(e) =>
              setBodyHeight(Math.round(e.nativeEvent.layout.height))
            }
          >
            {(mini || available >= 150) && (
              <View
                style={[
                  localStyles.pinned,
                  !mini &&
                    !editing && {
                      paddingTop: Math.max(6, (available - faceSize - 270) / 2),
                    },
                ]}
              >
                <Pressable
                  accessibilityRole={canInterrupt ? "button" : "text"}
                  accessibilityLabel={
                    canInterrupt ? "Interrupt Bloom" : stateLabel
                  }
                  disabled={!canInterrupt}
                  onPress={live.interrupt}
                  style={mini ? localStyles.pod : { alignItems: "center" }}
                >
                  <VoiceStage
                    status={shownStatus}
                    label={stateLabel}
                    levels={levels}
                    compact={compact}
                    largeText={largeText}
                    mini={mini}
                    faceSize={faceSize}
                  />
                  {canInterrupt && mini && (
                    <Icon name="stop-circle" color={theme.green} size={26} />
                  )}
                </Pressable>
                {!!guide && !editing && available > 350 && (
                  <Text style={localStyles.guide}>{guide}</Text>
                )}
              </View>
            )}
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{
                flexGrow: 1,
                gap: compact ? 10 : 16,
                paddingVertical: 12,
              }}
            >
              {!disclosing && (
                <>
                  {!docked && !!caption && (
                    <Text
                      selectable
                      style={{
                        textAlign: mini ? "left" : "center",
                        color: theme.ink,
                        fontSize: largeText ? 21 : 18,
                        lineHeight: largeText ? 31 : 27,
                        paddingHorizontal: 4,
                      }}
                    >
                      {caption}
                    </Text>
                  )}
                  {docked && (
                    <View style={localStyles.qaContent}>
                      {shownHistory.length === 0 &&
                        !shownTranscript &&
                        !resolution &&
                        !audioNotice &&
                        !errorMsg && (
                          <View style={localStyles.emptyQaCard}>
                            <Text
                              style={[
                                localStyles.emptyQaText,
                                largeText && { fontSize: 17, lineHeight: 24 },
                              ]}
                            >
                              Type a question below, or tap Start for a live
                              call.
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
                  {liveMode && live.active && live.offer && (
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
                          <Text style={localStyles.followUpChipText}>
                            {chip}
                          </Text>
                        </Touch>
                      ))}
                    </View>
                  )}
                </>
              )}
              {liveConsent && disclosing && askText ? (
                <View style={localStyles.disclosureCard}>
                  <Text
                    accessibilityRole="header"
                    style={localStyles.disclosureTitle}
                  >
                    {chatCopy.voiceTitle}
                  </Text>
                  <Text
                    style={[
                      localStyles.disclosureBody,
                      largeText && { fontSize: 18, lineHeight: 27 },
                    ]}
                  >
                    {chatCopy.voiceBody(retentionDays)}
                  </Text>
                  <Button
                    secondary
                    title={chatCopy.voiceSave}
                    onPress={() => void chooseText("yes")}
                  />
                  <Button
                    secondary
                    title={chatCopy.voiceSkip}
                    onPress={() => void chooseText("no")}
                  />
                </View>
              ) : liveConsent && disclosing ? (
                <View style={localStyles.disclosureCard}>
                  <Text style={localStyles.disclosureTitle}>Voice privacy</Text>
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
                      ". Audio is not recorded. " +
                      (textChoice === "yes"
                        ? "You chose to save the conversation text in your chat history. "
                        : "Conversation text is saved only if you choose to save it. ") +
                      "Bloom cannot give medical advice. Keep private medical details out of voice, or type instead."}
                  </Text>
                  {textChoice && (
                    <>
                      <Text style={localStyles.disclosureBody}>
                        {textChoice === "yes"
                          ? chatCopy.voiceOn
                          : chatCopy.voiceOff}
                      </Text>
                      <View style={localStyles.disclosureActions}>
                        <Touch
                          label={chatCopy.change}
                          onPress={() => setAskText("change")}
                          style={localStyles.disclosureTextBtn}
                        >
                          <Text style={localStyles.disclosureTextBtnLabel}>
                            {chatCopy.change}
                          </Text>
                        </Touch>
                      </View>
                    </>
                  )}
                </View>
              ) : errorMsg !== "" ? (
                <View style={localStyles.errorBanner}>
                  <Text style={localStyles.errorBannerText}>{errorMsg}</Text>
                </View>
              ) : liveMode && live.notice !== "" ? (
                <View style={localStyles.noticeBanner}>
                  <Text style={localStyles.noticeBannerText}>
                    {live.notice}
                  </Text>
                </View>
              ) : audioNotice !== "" ? (
                <View style={localStyles.noticeBanner}>
                  <Text style={localStyles.noticeBannerText}>
                    {audioNotice}
                  </Text>
                </View>
              ) : null}
            </ScrollView>
          </View>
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
          {liveConsent && (
            <Touch
              label={
                disclosing ? "Close voice details" : "Voice privacy details"
              }
              onPress={() => {
                setAskText(null);
                setDetailsOpen(!detailsOpen);
              }}
              style={{
                minHeight: 44,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Text style={localStyles.guide}>
                {!disclosing && "Start shares mic audio with voice providers. "}
                <Text style={localStyles.followUpChipText}>
                  {disclosing ? "Close details" : "Details"}
                </Text>
              </Text>
            </Touch>
          )}
          {liveMode && live.active && live.savingText && (
            <Touch
              label={chatCopy.voiceSaving + " " + chatCopy.turnOff}
              onPress={() => void turnOffText()}
              style={{
                minHeight: 44,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Text style={localStyles.guide}>
                {chatCopy.voiceSaving + " "}
                <Text style={localStyles.followUpChipText}>
                  {chatCopy.turnOff}
                </Text>
              </Text>
            </Touch>
          )}
          <View style={localStyles.controls}>
            <VoiceControl
              title={docked ? "Voice" : "Type"}
              icon={docked ? "radio-outline" : "chatbox-ellipses-outline"}
              onPress={() => {
                setDetailsOpen(false);
                if (!docked && (connecting || !(liveMode && live.active)))
                  stopAll(false);
                setDocked(!docked);
              }}
            />
            <VoiceControl
              primary
              title={action}
              icon={
                action === "Cancel"
                  ? "stop-outline"
                  : action === "Unmute"
                    ? "mic-off-outline"
                    : "mic-outline"
              }
              onPress={() => {
                if (action === "Cancel") stopAll(false);
                else if (liveMode && live.active) handleMicToggle();
                else {
                  setDocked(false);
                  handleMicToggle();
                }
              }}
            />
            <VoiceControl title="End call" icon="call" onPress={closeVoice} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const localStyles = StyleSheet.create({
  pinned: { alignItems: "center", paddingTop: 12, gap: 8 },
  pod: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    maxWidth: "100%",
    backgroundColor: "white",
    borderRadius: 36,
    paddingLeft: 6,
    paddingRight: 14,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: "#CBE7DC",
    boxShadow: "0 4px 14px rgba(20,94,81,0.09)",
  },
  guide: { fontSize: 14, color: theme.muted, textAlign: "center" },
  controls: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: "white",
    borderRadius: 30,
    borderWidth: 1,
    borderColor: theme.border,
    paddingVertical: 10,
    marginTop: 8,
  },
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
    backgroundColor: "white",
    borderColor: "#CBE7DC",
    borderWidth: 1,
    borderRadius: 22,
    padding: 16,
    gap: 12,
  },
  disclosureTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: theme.ink,
    textAlign: "center",
  },
  disclosureBody: {
    fontSize: 15,
    lineHeight: 22,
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
    minHeight: 44,
    justifyContent: "center",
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
    minHeight: 44,
    justifyContent: "center",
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
  const end = title === "End call";
  const size = 48;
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
          backgroundColor: end ? theme.red : primary ? theme.green : "#EFF6F3",
        }}
      >
        <View style={end ? { transform: [{ rotate: "135deg" }] } : undefined}>
          <Icon
            name={icon}
            size={24}
            color={primary || end ? "white" : theme.ink}
          />
        </View>
      </View>
      <Text style={{ color: theme.ink, fontSize: 13, fontWeight: "600" }}>
        {title}
      </Text>
    </Touch>
  );
}
