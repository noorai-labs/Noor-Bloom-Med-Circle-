import React, { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import {
  Icon,
  type IconName,
  indicLine,
  theme,
  useReducedMotion,
} from "../components";
import { useClinic } from "../store";
import { COPY } from "../chat/copy";
import { readVoice, saveVoice, voiceFor } from "../chat/voice-choice";
import {
  getLiveConfig,
  type LiveConfig,
  type VoiceChoice,
} from "../voice-live/api";
import type { VoiceLanguage } from "../voice-types";
import { headerTools, ToolDisc } from "./header-tools";
import { VoicePicker } from "./voice-picker";

const DURATION = 160;
const SHUT = { opacity: 0, transform: [{ scale: 0.92 }] };
const OPEN = { opacity: 1, transform: [{ scale: 1 }] };
const motion = (closing: boolean, shut: object = SHUT, open: object = OPEN) =>
  ({
    animationName: closing
      ? { from: open, to: shut }
      : { from: shut, to: open },
    animationDuration: DURATION,
    animationTimingFunction: "ease-out",
    animationFillMode: "forwards",
  }) as const;

/** The three-dots button in the chat header: past chats and Bloom's voice. */
export function ChatMenu({
  language,
  largeText,
  callActive,
  onOpen,
  voiceLanguage,
  onVoiceLanguage,
  onHistory,
}: {
  language: VoiceLanguage;
  largeText: boolean;
  callActive: boolean;
  onOpen: () => void;
  voiceLanguage: VoiceLanguage;
  onVoiceLanguage: (language: VoiceLanguage) => void;
  onHistory?: () => void;
}) {
  const { cloud } = useClinic();
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const copy = COPY[language];
  const userId = cloud?.userId ?? "";
  const token = cloud?.voice?.token;
  const button = useRef<React.ComponentRef<typeof View>>(null);
  const [loads, setLoads] = useState(0);
  const [anchor, setAnchor] = useState({ top: 0, right: 0 });
  const [view, setView] = useState<"menu" | "voices" | null>(null);
  const [closing, setClosing] = useState(false);
  const [config, setConfig] = useState<LiveConfig | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<string>();
  // The voice screen can look at another language; voice calls follow only on confirm.
  const [shownLanguage, setShownLanguage] = useState(voiceLanguage);
  // The voice the person went to last. It goes along to the next language.
  const [heard, setHeard] = useState<VoiceChoice>();

  const voices = config?.voices?.[shownLanguage];
  const options = voices?.options ?? [];
  const picked = voiceFor(options, saved, heard)?.id ?? voices?.defaultId ?? "";
  // The published default can be a voice that is not on the list.
  const rows =
    voices && !voices.defaultId
      ? [
          {
            id: "",
            label: copy.defaultVoice,
            gender: undefined,
          },
          ...options,
        ]
      : options;
  const reason = callActive
    ? copy.voiceLocked
    : (failed && !config) || (config && !options.length)
      ? copy.voiceUnavailable
      : "";
  const retry = failed && !config && !callActive;
  const choosing = view === "voices" && !reason;
  const expanded = !!view && !closing;

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(
      () => {
        setView(null);
        setClosing(false);
        // On web the Modal gives focus back by itself.
        if (Platform.OS !== "web" && button.current)
          AccessibilityInfo.sendAccessibilityEvent(button.current, "focus");
      },
      reduced ? 0 : DURATION,
    );
    return () => clearTimeout(timer);
  }, [closing, reduced]);
  useEffect(() => {
    if (expanded && reason && Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(reason);
  }, [expanded, reason]);

  // Ready before the menu is opened, so the menu never waits for the network.
  const startLoad = useEffectEvent(load);
  useEffect(() => {
    let live = true;
    startLoad(() => live);
    return () => {
      live = false;
    };
  }, [userId, voiceLanguage, loads]);

  function open() {
    onOpen();
    button.current?.measureInWindow((x, y, w, h) => {
      setAnchor({ top: y + h + 8, right: Math.max(8, width - x - w) });
      setClosing(false);
      setView("menu");
    });
    setHeard(undefined);
    reload();
  }
  const reload = () => setLoads((n) => n + 1);
  function load(current: () => boolean) {
    setFailed(false);
    void showLanguage(voiceLanguage, current);
    void token?.()
      .then(getLiveConfig)
      .then((next) => current() && setConfig(next))
      // A list that loaded before still works when a refresh fails.
      .catch(() => current() && setFailed(true));
  }
  async function showLanguage(next: VoiceLanguage, current = () => true) {
    const id = await readVoice(userId, next);
    if (!current()) return;
    setSaved(id);
    setShownLanguage(next);
  }
  const close = () => setClosing(true);

  function choose(id: string) {
    setSaved(id);
    void saveVoice(userId, shownLanguage, id);
    if (shownLanguage !== voiceLanguage) onVoiceLanguage(shownLanguage);
    close();
  }

  const title = [styles.title, largeText && styles.titleLarge];
  const note = [styles.note, largeText && styles.noteLarge];
  const row = (
    icon: IconName,
    label: string,
    detail: string,
    onPress: () => void,
    disabled = false,
    trailing?: React.ReactNode,
  ) => (
    <Pressable
      role="menuitem"
      accessibilityLabel={
        (detail ? label + ". " + detail : label) +
        (retry && detail ? " " + copy.retry : "")
      }
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.icon, disabled && styles.dim]}>
        <Icon name={icon} size={19} color={theme.deep} />
      </View>
      <View style={styles.text}>
        <Text style={[title, disabled && { color: theme.muted }]}>{label}</Text>
        {!!detail && (
          <Text style={[note, indicLine(detail, largeText ? 16 : 13)]}>
            {detail}
          </Text>
        )}
      </View>
      {trailing}
    </Pressable>
  );

  return (
    <>
      <Pressable
        ref={button}
        role="button"
        accessibilityLabel={copy.moreOptions}
        aria-haspopup="menu"
        aria-expanded={expanded}
        accessibilityState={{ expanded }}
        onPress={open}
        style={headerTools.iconTool}
      >
        {({ pressed }) => (
          <ToolDisc on={pressed || expanded}>
            <Icon name="ellipsis-vertical" size={20} />
          </ToolDisc>
        )}
      </Pressable>
      <Modal
        visible={!!view}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="none"
        onRequestClose={close}
      >
        {choosing ? (
          <Animated.View
            style={[
              { flex: 1 },
              !reduced && motion(closing, { opacity: 0 }, { opacity: 1 }),
            ]}
          >
            <VoicePicker
              copy={copy}
              language={shownLanguage}
              languages={(config?.languages ?? []).filter(
                (l): l is VoiceLanguage =>
                  !!config?.voices?.[l]?.options.length,
              )}
              onLanguage={(next) => {
                setHeard(heard ?? rows.find((v) => v.id === picked));
                void showLanguage(next);
              }}
              onVoice={setHeard}
              largeText={largeText}
              voices={rows}
              current={picked}
              onConfirm={choose}
              onClose={close}
            />
          </Animated.View>
        ) : (
          <>
            <Pressable
              accessible={false}
              tabIndex={-1}
              aria-hidden
              onPress={close}
              style={StyleSheet.absoluteFill}
            />
            <Animated.View
              pointerEvents={closing ? "none" : "auto"}
              style={[
                styles.card,
                {
                  top: anchor.top,
                  right: anchor.right,
                  width: Math.min(largeText ? 304 : 272, width - 16),
                  maxHeight: Math.max(160, height - anchor.top - 16),
                },
                !reduced && motion(closing),
              ]}
            >
              <ScrollView style={{ flexGrow: 0, flexShrink: 1 }}>
                <View role="menu" accessibilityLabel={copy.moreOptions}>
                  {onHistory &&
                    row("time-outline", copy.history, "", () => {
                      setView(null);
                      onHistory();
                    })}
                  {row(
                    "volume-medium-outline",
                    copy.voiceOption,
                    reason || (rows.find((v) => v.id === picked)?.label ?? ""),
                    retry ? reload : () => setView("voices"),
                    !!reason && !retry,
                    retry && (
                      <Text style={[title, { color: theme.green }]}>
                        {copy.retry}
                      </Text>
                    ),
                  )}
                </View>
              </ScrollView>
              <Text accessibilityLiveRegion="polite" style={styles.spoken}>
                {Platform.OS === "ios" ? "" : reason}
              </Text>
            </Animated.View>
          </>
        )}
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "absolute",
    padding: 6,
    backgroundColor: "white",
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.border,
    boxShadow: "0 2px 6px #0F2A2214, 0 12px 32px #0F2A2224",
    transformOrigin: "top right",
  },
  row: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 16,
  },
  pressed: { backgroundColor: theme.mint },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.mint,
  },
  dim: { opacity: 0.5 },
  text: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: "600", color: theme.ink },
  titleLarge: { fontSize: 19 },
  note: { marginTop: 1, fontSize: 13, lineHeight: 18, color: theme.muted },
  noteLarge: { fontSize: 16, lineHeight: 23 },
  spoken: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    opacity: 0,
  },
});
