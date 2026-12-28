import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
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
import { Icon, type IconName, theme, useReducedMotion } from "../components";
import { useClinic } from "../store";
import { COPY } from "../chat/copy";
import { readVoice, saveVoice } from "../chat/voice-choice";
import { getLiveConfig, type LiveConfig } from "../voice-live/api";
import type { VoiceLanguage } from "../voice-types";

const DURATION = 160;
const SHUT = { opacity: 0, transform: [{ scale: 0.92 }] };
const OPEN = { opacity: 1, transform: [{ scale: 1 }] };
const motion = (closing: boolean) =>
  ({
    animationName: closing
      ? { from: OPEN, to: SHUT }
      : { from: SHUT, to: OPEN },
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
  onHistory,
}: {
  language: VoiceLanguage;
  largeText: boolean;
  callActive: boolean;
  onOpen: () => void;
  onHistory?: () => void;
}) {
  const { cloud } = useClinic();
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const copy = COPY[language];
  const userId = cloud?.userId ?? "";
  const token = cloud?.voice?.token;
  const button = useRef<React.ComponentRef<typeof View>>(null);
  const back = useRef<React.ComponentRef<typeof View>>(null);
  const opened = useRef(0);
  const [anchor, setAnchor] = useState({ top: 0, right: 0 });
  const [view, setView] = useState<"menu" | "voices" | null>(null);
  const [closing, setClosing] = useState(false);
  const [config, setConfig] = useState<LiveConfig | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<string>();

  const voices = config?.voices?.[language];
  const options = voices?.options ?? [];
  const picked =
    options.find((v) => v.id === saved)?.id ?? voices?.defaultId ?? "";
  // The published default can be a voice that is not on the list.
  const rows =
    voices && !voices.defaultId
      ? [{ id: "", label: copy.defaultVoice, gender: undefined }, ...options]
      : options;
  const locked = callActive || !!config?.callActive;
  const reason = locked
    ? copy.voiceLocked
    : failed || (config && !options.length)
      ? copy.voiceUnavailable
      : "";
  const choosing = view === "voices" && !reason;
  const expanded = !!view && !closing;

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(
      () => {
        setView(null);
        setClosing(false);
      },
      reduced ? 0 : DURATION,
    );
    return () => clearTimeout(timer);
  }, [closing, reduced]);
  useEffect(() => {
    if (expanded && reason && Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(reason);
  }, [expanded, reason]);
  useEffect(() => {
    if (!choosing || !back.current) return;
    if (Platform.OS === "web") back.current.focus();
    else AccessibilityInfo.sendAccessibilityEvent(back.current, "focus");
  }, [choosing]);

  function open() {
    onOpen();
    button.current?.measureInWindow((x, y, w, h) => {
      setAnchor({ top: y + h + 8, right: Math.max(8, width - x - w) });
      setClosing(false);
      setView("menu");
    });
    const visit = ++opened.current;
    const current = () => visit === opened.current;
    setFailed(false);
    void readVoice(userId, language).then((id) => current() && setSaved(id));
    void token?.()
      .then(getLiveConfig)
      .then((next) => current() && setConfig(next))
      .catch(() => {
        if (!current()) return;
        setConfig(null);
        setFailed(true);
      });
  }
  const close = () => setClosing(true);

  function choose(id: string) {
    opened.current++;
    setSaved(id);
    void saveVoice(userId, language, id);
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
  ) => (
    <Pressable
      role="menuitem"
      accessibilityLabel={detail ? label + ". " + detail : label}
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
        {!!detail && <Text style={note}>{detail}</Text>}
      </View>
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
        style={({ pressed }) => [
          styles.button,
          (pressed || expanded) && styles.pressed,
        ]}
      >
        <Icon name="ellipsis-vertical" size={20} />
      </Pressable>
      <Modal
        visible={!!view}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="none"
        onRequestClose={close}
      >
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
          {choosing ? (
            <>
              <Pressable
                ref={back}
                role="button"
                accessibilityLabel={copy.back + ", " + copy.voiceOption}
                onPress={() => setView("menu")}
                style={({ pressed }) => [
                  styles.row,
                  { minHeight: 48 },
                  pressed && styles.pressed,
                ]}
              >
                <Icon name="chevron-back" size={20} color={theme.deep} />
                <Text style={[title, styles.text]}>{copy.voiceOption}</Text>
              </Pressable>
              {!config && (
                <ActivityIndicator color={theme.green} style={{ margin: 16 }} />
              )}
              <ScrollView style={{ flexGrow: 0, flexShrink: 1 }}>
                <View role="radiogroup" accessibilityLabel={copy.voiceOption}>
                  {rows.map((v) => {
                    const on = v.id === picked;
                    const detail = v.gender ? copy[v.gender] : "";
                    return (
                      <Pressable
                        key={v.id}
                        role="radio"
                        accessibilityLabel={
                          detail ? v.label + ", " + detail : v.label
                        }
                        aria-checked={on}
                        accessibilityState={{ checked: on }}
                        onPress={() => choose(v.id)}
                        // React Native Web only maps Enter to a press on radios.
                        onKeyDown={(e) => {
                          if (Platform.OS !== "web" || e.nativeEvent.key !== " ")
                            return;
                          e.preventDefault();
                          choose(v.id);
                        }}
                        style={({ pressed }) => [
                          styles.row,
                          (on || pressed) && styles.pressed,
                        ]}
                      >
                        <View style={styles.text}>
                          <Text style={title}>{v.label}</Text>
                          {!!detail && <Text style={note}>{detail}</Text>}
                        </View>
                        <Icon
                          name={on ? "radio-button-on" : "radio-button-off"}
                          size={21}
                          color={on ? theme.green : theme.muted}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </>
          ) : (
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
                  () => setView("voices"),
                  !!reason,
                )}
              </View>
            </ScrollView>
          )}
          <Text accessibilityLiveRegion="polite" style={styles.spoken}>
            {Platform.OS === "ios" ? "" : reason}
          </Text>
        </Animated.View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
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
