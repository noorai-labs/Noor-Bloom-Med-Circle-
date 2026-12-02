/**
 * Multilingual Voice Assistant Modal for BLOOM MED
 * Style 2 (Calm Daylight) + Orb B (Living Drop)
 * - Draggable / touchable Living Drop Orb: drag down to shrink & reveal live Q&A transcript, drag up to center
 * - Auto-starts listening when opened, with Mute/Unmute toggle & close control
 * - Authenticated Backend Speech Proxy (Deepgram Nova-3 + Cartesia Sonic-3) with Web Speech fallback in Demo Mode
 * - Unified Patient Knowledge Engine, Sustained-Speech Barge-In, "Stop" Command & 60s Auto-Release
 */

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import { Button, Icon, Touch, theme } from "./components";
import { deepgramCartesiaAdapter } from "./deepgram-cartesia-adapter";
import { ClinicContext } from "./store";
import {
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  speechAdapter,
  SUPPORTED_VOICE_LANGUAGES,
} from "./voice-adapter";
import { VoiceLanguage, VoicePipelineStatus } from "./voice-types";
import {
  AdvancedVoiceResponse,
  ConversationTurn,
  evaluatePatientKnowledge,
} from "./voice-context-engine";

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

  // Live refs so stable callbacks always read current state & history
  const clinicStateRef = useRef(clinicStore?.state);
  const historyRef = useRef<ConversationTurn[]>(history);
  const selectedLanguageRef = useRef<VoiceLanguage>(selectedLanguage);
  const errorMsgRef = useRef<string>(errorMsg);
  const dockedRef = useRef<boolean>(docked);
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
    selectedLanguageRef.current = defaultLanguage;
    setSelectedLanguage(defaultLanguage);
  }, [defaultLanguage]);

  useEffect(() => {
    errorMsgRef.current = errorMsg;
  }, [errorMsg]);

  useEffect(() => {
    dockedRef.current = docked;
  }, [docked]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    deepgramCartesiaAdapter.setBackendClient(clinicStore?.cloud?.voice ?? null);
  }, [clinicStore?.cloud?.voice]);

  // Living Drop Orb & Drag Animations
  const [breathAnim] = useState(() => new Animated.Value(1));
  const [morphAnim] = useState(() => new Animated.Value(0));
  const [rippleAnim] = useState(() => new Animated.Value(0));
  const [dockAnim] = useState(() => new Animated.Value(0));
  const [dragY] = useState(() => new Animated.Value(0));
  const [touchScale] = useState(() => new Animated.Value(1));

  // Lifecycle & cancellation tokens
  const inactivityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionGenRef = useRef(0);
  const turnGenRef = useRef(0);
  const pendingNavTokenRef = useRef(0);
  const mountedRef = useRef(true);
  const isHandoffNavigationRef = useRef(false);
  const startLiveSessionRef = useRef<() => Promise<void>>(async () => {});

  const cancelPendingNavigation = useCallback(() => {
    pendingNavTokenRef.current++;
    if (navigationTimerRef.current) {
      clearTimeout(navigationTimerRef.current);
      navigationTimerRef.current = null;
    }
  }, []);

  const clearInactivityTimer = useCallback(() => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
  }, []);

  const stopAll = useCallback(
    (keepSpeaking = false) => {
      sessionGenRef.current++;
      turnGenRef.current++;
      cancelPendingNavigation();
      clearInactivityTimer();

      if (keepSpeaking) {
        deepgramCartesiaAdapter.stopLiveWebSocketSession(true);
        speechAdapter.stopLiveListening();
      } else {
        deepgramCartesiaAdapter.stopSpeaking();
        speechAdapter.stopSpeaking();
        deepgramCartesiaAdapter.stopLiveWebSocketSession(false);
        speechAdapter.stopLiveListening();
      }

      if (mountedRef.current) {
        setStatus("idle");
        setMicVolume(0);
      }
    },
    [cancelPendingNavigation, clearInactivityTimer],
  );

  function resetInactivityTimer() {
    clearInactivityTimer();
    const capturedSession = sessionGenRef.current;
    inactivityTimerRef.current = setTimeout(() => {
      if (!mountedRef.current || capturedSession !== sessionGenRef.current) {
        return;
      }
      stopAll(false);
      onClose();
    }, 60000);
  }

  // Smooth transition between Centered Orb (0) and Docked Mini Orb (1)
  useEffect(() => {
    Animated.spring(dockAnim, {
      toValue: docked ? 1 : 0,
      friction: 8,
      tension: 65,
      useNativeDriver: false,
    }).start();
  }, [docked, dockAnim]);

  // Organic Living Drop Breathing, Morphing & Speaking Ripple
  useEffect(() => {
    const morphLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(morphAnim, {
          toValue: 1,
          duration: 2400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: false,
        }),
        Animated.timing(morphAnim, {
          toValue: 0,
          duration: 2400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: false,
        }),
      ]),
    );
    morphLoop.start();

    if (
      status === "listening" ||
      status === "speaking" ||
      status === "processing"
    ) {
      const breathLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(breathAnim, {
            toValue: status === "speaking" ? 1.1 : 1.05,
            duration: status === "speaking" ? 480 : 1200,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: false,
          }),
          Animated.timing(breathAnim, {
            toValue: 0.97,
            duration: status === "speaking" ? 480 : 1200,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: false,
          }),
        ]),
      );

      const rippleLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(rippleAnim, {
            toValue: 1,
            duration: status === "speaking" ? 1100 : 2000,
            easing: Easing.out(Easing.ease),
            useNativeDriver: false,
          }),
          Animated.timing(rippleAnim, {
            toValue: 0,
            duration: 0,
            useNativeDriver: false,
          }),
        ]),
      );

      breathLoop.start();
      rippleLoop.start();

      return () => {
        morphLoop.stop();
        breathLoop.stop();
        rippleLoop.stop();
      };
    } else {
      breathAnim.setValue(1);
      rippleAnim.setValue(0);
      return () => {
        morphLoop.stop();
      };
    }
  }, [status, breathAnim, morphAnim, rippleAnim]);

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
      setDocked(false);
      setVoiceInput("");
      const timer = setTimeout(() => {
        if (mountedRef.current) {
          void startLiveSessionRef.current();
        }
      }, 40);
      return () => clearTimeout(timer);
    } else {
      if (isHandoffNavigationRef.current) {
        isHandoffNavigationRef.current = false;
        return;
      }
      stopAll(false);
    }
  }, [visible, stopAll]);

  function handleNavigate(route: string) {
    isHandoffNavigationRef.current = false;
    stopAll(false);
    onClose();
    router.push(route as any);
  }

  function createLiveCallbacks(capturedSession: number) {
    return {
      onSpeechStarted: () => {
        if (capturedSession === sessionGenRef.current) {
          resetInactivityTimer();
        }
      },
      onInterimTranscript: (interim: string) => {
        if (capturedSession === sessionGenRef.current) {
          setTranscript(interim);
        }
      },
      onFinalTranscript: (finalText: string) => {
        if (capturedSession === sessionGenRef.current) {
          void handleSpokenTranscript(finalText);
        }
      },
      onVolumeChange: (vol: number) => {
        if (capturedSession === sessionGenRef.current) {
          setMicVolume(vol);
        }
      },
      onBargeIn: () => {
        if (capturedSession !== sessionGenRef.current) return;
        cancelPendingNavigation();
        turnGenRef.current++;
        setStatus("listening");
        setTranscript("");
        resetInactivityTimer();
      },
      onError: (err: string) => {
        if (capturedSession !== sessionGenRef.current) return;
        cancelPendingNavigation();
        errorMsgRef.current = err;
        setStatus("error");
        setErrorMsg(err);
      },
    };
  }

  function startLocalListening(capturedSession: number) {
    const callbacks = createLiveCallbacks(capturedSession);
    speechAdapter.startLiveListening(selectedLanguageRef.current, {
      ...callbacks,
      onListeningStart: () => {
        if (mountedRef.current && capturedSession === sessionGenRef.current) {
          setStatus("listening");
        }
      },
    });
  }

  function resumeListening(capturedSession: number, hasCloudVoice: boolean) {
    setStatus("listening");
    if (!hasCloudVoice) {
      startLocalListening(capturedSession);
    }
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

    resetInactivityTimer();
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
      setDocked(true);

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

      const hasCloudVoice = deepgramCartesiaAdapter.isConfigured();
      let ttsAvailable = false;
      if (hasCloudVoice) {
        const availability = await deepgramCartesiaAdapter.checkAvailability();
        ttsAvailable = availability.ttsAvailable;
      } else {
        ttsAvailable = isSpeechSynthesisSupported();
      }

      if (
        !mountedRef.current ||
        capturedSession !== sessionGenRef.current ||
        capturedTurn !== turnGenRef.current
      ) {
        return;
      }

      if (!ttsAvailable) {
        setAudioNotice(
          "Voice playback is unavailable; view response in Q&A.",
        );
        resumeListening(capturedSession, hasCloudVoice);
        return;
      }

      setStatus("speaking");

      const isEmergencyAutoNav = Boolean(
        res.targetRoute &&
          !res.requiresConfirmation &&
          (res.isEmergencyAlert || res.targetRoute === "/sos"),
      );

      if (isEmergencyAutoNav && res.targetRoute) {
        const navToken = ++pendingNavTokenRef.current;
        const target = res.targetRoute;

        const onPlaybackStart = () => {
          if (
            !mountedRef.current ||
            capturedSession !== sessionGenRef.current ||
            navToken !== pendingNavTokenRef.current
          ) {
            return;
          }
          if (navigationTimerRef.current) {
            clearTimeout(navigationTimerRef.current);
          }
          navigationTimerRef.current = setTimeout(() => {
            if (
              !mountedRef.current ||
              capturedSession !== sessionGenRef.current ||
              navToken !== pendingNavTokenRef.current
            ) {
              return;
            }
            navigationTimerRef.current = null;
            isHandoffNavigationRef.current = true;
            stopAll(true);
            onClose();
            router.push(target as any);
          }, 300);
        };

        const speechResult = hasCloudVoice
          ? await deepgramCartesiaAdapter.speakScreenPrompt(lang, onPlaybackStart)
          : await speechAdapter.speakScreenPrompt(
              lang,
              onPlaybackStart,
              res.promptGroup || "emergency",
            );

        if (
          !mountedRef.current ||
          capturedSession !== sessionGenRef.current ||
          capturedTurn !== turnGenRef.current
        ) {
          return;
        }

        if (!speechResult.synthesized) {
          cancelPendingNavigation();
          setAudioNotice(
            "Voice playback could not play; tap the button in Q&A to continue.",
          );
          resumeListening(capturedSession, hasCloudVoice);
        }
        return;
      }

      // Non-emergency queries stay in Q&A view so seniors can read text & tap the green arrow button themselves
      const speechResult = hasCloudVoice
        ? await deepgramCartesiaAdapter.speakScreenPrompt(lang)
        : await speechAdapter.speakScreenPrompt(
            lang,
            undefined,
            res.promptGroup || "general",
          );

      if (
        !mountedRef.current ||
        capturedSession !== sessionGenRef.current ||
        capturedTurn !== turnGenRef.current
      ) {
        return;
      }

      if (!speechResult.synthesized) {
        setAudioNotice(
          "Voice playback could not play; drag orb down to read response.",
        );
      }

      resumeListening(capturedSession, hasCloudVoice);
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

  async function startLiveSession() {
    isHandoffNavigationRef.current = false;
    stopAll(false);
    const capturedSession = sessionGenRef.current;

    setTranscript("");
    setResolution(null);
    setErrorMsg("");
    errorMsgRef.current = "";
    setAudioNotice("");
    setStatus("processing");

    if (Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }

    if (typeof window !== "undefined") {
      const AudioCtxClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtxClass) {
        let testCtx: AudioContext | null = null;
        try {
          testCtx = new AudioCtxClass();
          if (testCtx.state === "suspended") {
            await testCtx.resume();
          }
        } catch {
          // ignore
        } finally {
          if (testCtx) {
            await testCtx.close().catch(() => {});
          }
        }
      }
    }

    if (!mountedRef.current || capturedSession !== sessionGenRef.current) {
      return;
    }

    const hasCloudVoice = deepgramCartesiaAdapter.isConfigured();
    const hasLocalSpeech = isSpeechRecognitionSupported();

    if (!hasCloudVoice && !hasLocalSpeech) {
      setStatus("error");
      setErrorMsg(
        "Live voice requires Chrome or Edge, or cloud mode connection.",
      );
      return;
    }

    resetInactivityTimer();

    const callbacks = createLiveCallbacks(capturedSession);

    if (hasCloudVoice) {
      const started = await deepgramCartesiaAdapter.startLiveWebSocketSession(
        selectedLanguageRef.current,
        callbacks,
      );

      if (
        started &&
        mountedRef.current &&
        capturedSession === sessionGenRef.current
      ) {
        setStatus("listening");
      } else if (
        !started &&
        mountedRef.current &&
        capturedSession === sessionGenRef.current
      ) {
        setStatus("error");
        if (!errorMsgRef.current) {
          setErrorMsg("Could not connect to live voice session.");
        }
      }
    } else {
      startLocalListening(capturedSession);

      if (mountedRef.current && capturedSession === sessionGenRef.current) {
        setStatus("listening");
      }
    }
  }

  startLiveSessionRef.current = startLiveSession;

  function handleMicToggle() {
    if (status === "speaking") {
      cancelPendingNavigation();
      turnGenRef.current++;
      deepgramCartesiaAdapter.stopSpeaking();
      speechAdapter.stopSpeaking();
      setStatus("listening");
      if (!deepgramCartesiaAdapter.isConfigured()) {
        startLocalListening(sessionGenRef.current);
      }
      return;
    }

    if (status === "listening" || status === "processing") {
      stopAll(false);
      return;
    }

    void startLiveSession();
  }

  function handleInlineSubmit() {
    const trimmed = voiceInput.trim();
    if (!trimmed) return;
    setVoiceInput("");
    setDocked(true);
    void handleSpokenTranscript(trimmed);
  }

  // Tactile Playable & Draggable Orb PanResponder
  const orbPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          Animated.spring(touchScale, {
            toValue: 1.07,
            friction: 5,
            useNativeDriver: false,
          }).start();
        },
        onPanResponderMove: (_evt, gesture) => {
          const clampedY = Math.max(-75, Math.min(75, gesture.dy));
          dragY.setValue(clampedY);
        },
        onPanResponderRelease: (_evt, gesture) => {
          Animated.spring(touchScale, {
            toValue: 1,
            friction: 5,
            useNativeDriver: false,
          }).start();
          Animated.spring(dragY, {
            toValue: 0,
            friction: 6,
            tension: 70,
            useNativeDriver: false,
          }).start();

          const isTap = Math.abs(gesture.dx) < 8 && Math.abs(gesture.dy) < 8;
          if (isTap) {
            if (statusRef.current === "error" || statusRef.current === "idle") {
              void startLiveSessionRef.current();
            } else {
              setDocked((prev) => !prev);
            }
            return;
          }

          if (gesture.dy > 40 && !dockedRef.current) {
            setDocked(true);
          } else if (gesture.dy < -40 && dockedRef.current) {
            setDocked(false);
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(touchScale, {
            toValue: 1,
            useNativeDriver: false,
          }).start();
          Animated.spring(dragY, {
            toValue: 0,
            useNativeDriver: false,
          }).start();
        },
      }),
    [dragY, touchScale],
  );

  // Interpolated Living Drop dimensions & organic morphing radii
  const orbSize = dockAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [172, 74],
  });
  const rippleSize = dockAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [218, 96],
  });
  const topLeftRadius = Animated.multiply(
    orbSize,
    morphAnim.interpolate({ inputRange: [0, 1], outputRange: [0.54, 0.46] }),
  );
  const topRightRadius = Animated.multiply(
    orbSize,
    morphAnim.interpolate({ inputRange: [0, 1], outputRange: [0.46, 0.54] }),
  );
  const bottomLeftRadius = Animated.multiply(
    orbSize,
    morphAnim.interpolate({ inputRange: [0, 1], outputRange: [0.48, 0.55] }),
  );
  const bottomRightRadius = Animated.multiply(
    orbSize,
    morphAnim.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0.47] }),
  );

  const volumeScale = Math.min(1.18, 1.0 + (micVolume / 100) * 0.25);
  const isMutedOrPaused = status === "idle" || status === "error";
  const hasVoiceInput = voiceInput.trim().length > 0;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={false}
      onRequestClose={() => {
        stopAll(false);
        onClose();
      }}
    >
      <SafeAreaView style={localStyles.screen}>
        {/* Top Bar: Language Pills & Live Status Badge */}
        <View style={localStyles.topBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={localStyles.langStrip}
          >
            {SUPPORTED_VOICE_LANGUAGES.map((lang) => {
              const active = selectedLanguage === lang.code;
              return (
                <Touch
                  key={lang.code}
                  label={`Voice language ${lang.label}`}
                  onPress={() => {
                    selectedLanguageRef.current = lang.code;
                    setSelectedLanguage(lang.code);
                    if (status !== "idle") {
                      void startLiveSession();
                    }
                  }}
                  style={
                    active
                      ? [localStyles.langChip, localStyles.langChipActive]
                      : localStyles.langChip
                  }
                >
                  <Text
                    style={[
                      localStyles.langChipText,
                      active && localStyles.langChipTextActive,
                    ]}
                  >
                    {lang.nativeLabel}
                  </Text>
                </Touch>
              );
            })}
          </ScrollView>

          <View style={localStyles.topRightGroup}>
            <Touch
              label={largeText ? "Standard text size" : "Larger readable text"}
              onPress={() => setLargeText((prev) => !prev)}
              style={[
                localStyles.textSizePill,
                largeText && localStyles.textSizePillActive,
              ]}
            >
              <Text
                style={[
                  localStyles.textSizePillText,
                  largeText && localStyles.textSizePillTextActive,
                ]}
              >
                A+
              </Text>
            </Touch>

            <View
              style={[
                localStyles.statusPill,
                status === "error" && { backgroundColor: "#FDECEC" },
              ]}
            >
              <View
                style={[
                  localStyles.statusDot,
                  status === "listening" && { backgroundColor: "#147D68" },
                  status === "processing" && { backgroundColor: "#0EA5E9" },
                  status === "speaking" && { backgroundColor: "#0D9488" },
                  status === "error" && { backgroundColor: theme.red },
                ]}
              />
              <Text
                style={[
                  localStyles.statusPillText,
                  status === "error" && { color: theme.red },
                ]}
              >
                {status === "idle" && "Paused"}
                {status === "listening" && "Listening..."}
                {status === "processing" && "Thinking..."}
                {status === "speaking" && "Speaking..."}
                {status === "error" && "Unavailable"}
              </Text>
            </View>
          </View>
        </View>

        {/* Live Q&A Transcript Panel (Reveals when Orb is dragged down / docked) */}
        {docked && (
          <ScrollView
            style={localStyles.qaScroll}
            contentContainerStyle={localStyles.qaContent}
            showsVerticalScrollIndicator={false}
          >
            {history.length === 0 && !transcript && !resolution && (
              <View style={localStyles.emptyQaCard}>
                <Text
                  style={[
                    localStyles.emptyQaText,
                    largeText && { fontSize: 17, lineHeight: 24 },
                  ]}
                >
                  Speak naturally or type below — your live questions and Bloom’s answers will appear here.
                </Text>
              </View>
            )}

            {history.map((turn, idx) => (
              <View key={idx} style={localStyles.qaPair}>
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
              </View>
            ))}

            {transcript !== "" &&
              history[history.length - 1]?.user !== transcript && (
                <View style={localStyles.userBubble}>
                  <Text
                    style={[
                      localStyles.userBubbleText,
                      largeText && { fontSize: 17, lineHeight: 24 },
                    ]}
                  >
                    {transcript}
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
                    onPress={() => void handleSpokenTranscript(chip)}
                    style={localStyles.followUpChip}
                  >
                    <Text style={localStyles.followUpChipText}>{chip}</Text>
                  </Touch>
                ))}
              </View>
            )}
          </ScrollView>
        )}

        {/* Playable & Draggable Living Drop Orb Stage */}
        <View
          style={[
            localStyles.orbStage,
            docked ? localStyles.orbStageDocked : localStyles.orbStageCenter,
          ]}
        >
          <Animated.View
            {...orbPanResponder.panHandlers}
            accessibilityRole="button"
            accessibilityLabel={
              docked
                ? "Voice orb minimized. Drag up or tap to expand."
                : "Bloom Living Drop orb. Drag down or tap to view live Q&A."
            }
            style={[
              localStyles.orbTouchable,
              {
                transform: [
                  { translateY: dragY },
                  { scale: touchScale },
                  { scale: breathAnim },
                ],
              },
            ]}
          >
            {/* Outer expanding ripple ring */}
            <Animated.View
              pointerEvents="none"
              style={[
                localStyles.rippleRing,
                {
                  width: rippleSize,
                  height: rippleSize,
                  borderRadius: 120,
                  opacity: rippleAnim.interpolate({
                    inputRange: [0, 0.7, 1],
                    outputRange: [0.45, 0.16, 0],
                  }),
                  transform: [
                    {
                      scale: Animated.multiply(
                        rippleAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.92, 1.32],
                        }),
                        volumeScale,
                      ),
                    },
                  ],
                },
              ]}
            />

            {/* Orb B: Morphing Living Waterdrop */}
            <Animated.View
              style={[
                localStyles.dropShell,
                {
                  width: orbSize,
                  height: orbSize,
                  borderTopLeftRadius: topLeftRadius,
                  borderTopRightRadius: topRightRadius,
                  borderBottomLeftRadius: bottomLeftRadius,
                  borderBottomRightRadius: bottomRightRadius,
                  opacity: isMutedOrPaused ? 0.68 : 1,
                },
              ]}
            >
              <LinearGradient
                colors={
                  status === "error"
                    ? ["#FEE2E2", "#FCA5A5", "#C44C5C"]
                    : status === "speaking"
                      ? ["#ECFEFF", "#2DD4BF", "#0F766E"]
                      : ["#ECFEFF", "#5EEAD4", "#147D68"]
                }
                start={{ x: 0.2, y: 0.15 }}
                end={{ x: 0.85, y: 0.9 }}
                style={localStyles.dropGradient}
              >
                {/* Specular water highlight */}
                <View style={localStyles.dropHighlight} />
              </LinearGradient>
            </Animated.View>
          </Animated.View>

          {/* Subtle contextual feedback below orb */}
          {errorMsg !== "" ? (
            <View style={localStyles.errorBanner}>
              <Text style={localStyles.errorBannerText}>{errorMsg}</Text>
            </View>
          ) : audioNotice !== "" ? (
            <View style={localStyles.noticeBanner}>
              <Text style={localStyles.noticeBannerText}>{audioNotice}</Text>
            </View>
          ) : (
            <Text style={localStyles.dragHint}>
              {docked
                ? "Drag orb up or tap to expand"
                : status === "idle"
                  ? "Tap orb or mic to resume"
                  : "Drag orb down for live Q&A · Say “Stop” to exit"}
            </Text>
          )}
        </View>

        {/* Bottom Dock: Mini Ask Pill (expands cleanly while hiding Mute & Close when typing) */}
        <View style={localStyles.bottomDock}>
          <View style={localStyles.miniInputPill}>
            <TextInput
              value={voiceInput}
              onChangeText={setVoiceInput}
              placeholder="Ask Bloom..."
              placeholderTextColor={theme.muted}
              returnKeyType="send"
              onSubmitEditing={handleInlineSubmit}
              underlineColorAndroid="transparent"
              style={[localStyles.miniTextInput, largeText && { fontSize: 16 }]}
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

          {!hasVoiceInput && (
            <>
              <Touch
                label={
                  status === "speaking"
                    ? "Interrupt and listen"
                    : isMutedOrPaused
                      ? "Unmute microphone"
                      : "Mute microphone"
                }
                onPress={handleMicToggle}
                style={[
                  localStyles.micDockBtn,
                  isMutedOrPaused && localStyles.micDockBtnMuted,
                ]}
              >
                <Icon
                  name={isMutedOrPaused ? "mic-off" : "mic"}
                  color={isMutedOrPaused ? theme.red : theme.green}
                  size={22}
                />
              </Touch>

              <Touch
                label="Close voice assistant"
                onPress={() => {
                  stopAll(false);
                  onClose();
                }}
                style={localStyles.closeDockBtn}
              >
                <Icon name="close" color="#FFFFFF" size={22} />
              </Touch>
            </>
          )}
        </View>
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
  langStrip: {
    flexDirection: "row",
    gap: 6,
    paddingVertical: 4,
  },
  langChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
  },
  langChipActive: {
    backgroundColor: theme.green,
    borderColor: theme.green,
  },
  langChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: theme.muted,
  },
  langChipTextActive: {
    color: "white",
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: theme.mint,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.muted,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: "600",
    color: theme.green,
  },
  topRightGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  textSizePill: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
  },
  textSizePillActive: {
    backgroundColor: theme.mint,
    borderColor: theme.green,
  },
  textSizePillText: {
    fontSize: 12,
    fontWeight: "700",
    color: theme.muted,
  },
  textSizePillTextActive: {
    color: theme.green,
  },
  followUpRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 4,
  },
  followUpChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
  },
  followUpChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: theme.green,
  },
  qaScroll: {
    flex: 1,
    marginTop: 12,
  },
  qaContent: {
    gap: 12,
    paddingBottom: 12,
  },
  emptyQaCard: {
    backgroundColor: "white",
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
    backgroundColor: "white",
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
  orbStage: {
    alignItems: "center",
    justifyContent: "center",
  },
  orbStageCenter: {
    flex: 1,
  },
  orbStageDocked: {
    paddingVertical: 10,
  },
  orbTouchable: {
    alignItems: "center",
    justifyContent: "center",
    padding: 12,
  },
  rippleRing: {
    position: "absolute",
    borderWidth: 2,
    borderColor: "rgba(20, 125, 104, 0.35)",
  },
  dropShell: {
    overflow: "hidden",
    shadowColor: "#147D68",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.24,
    shadowRadius: 24,
    elevation: 10,
  },
  dropGradient: {
    flex: 1,
    width: "100%",
    height: "100%",
    alignItems: "center",
  },
  dropHighlight: {
    width: "52%",
    height: "30%",
    marginTop: "14%",
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.45)",
  },
  dragHint: {
    marginTop: 10,
    fontSize: 12,
    fontWeight: "500",
    color: theme.muted,
    textAlign: "center",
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
  bottomDock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 8,
  },
  miniInputPill: {
    flex: 1,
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
  micDockBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.mint,
    borderWidth: 1,
    borderColor: "#CBE7DC",
    alignItems: "center",
    justifyContent: "center",
  },
  micDockBtnMuted: {
    backgroundColor: "#FDECEC",
    borderColor: "#F5C2C7",
  },
  closeDockBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.ink,
    alignItems: "center",
    justifyContent: "center",
  },
});
