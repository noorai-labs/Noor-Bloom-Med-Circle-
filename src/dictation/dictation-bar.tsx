import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import type { ChatCopy } from "../chat/copy";
import { Icon, indicLine, theme, Touch, useReducedMotion } from "../components";
import { headerTools, MENU_MOTION } from "../components/header-tools";
import type { DictationState } from "./dictation";
import {
  DICTATION_LANGUAGES,
  languageOf,
  type DictationLanguage,
} from "./packs";

const megabytes = (bytes: number) => Math.round(bytes / 1e6);

/** True until the closing motion is over. */
function useLinger(open: boolean) {
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  useEffect(() => {
    if (open || !kept) return;
    const timer = setTimeout(
      () => setKept(false),
      MENU_MOTION.transitionDuration,
    );
    return () => clearTimeout(timer);
  }, [open, kept]);
  return open || kept;
}

type Props = {
  state: DictationState;
  language: DictationLanguage;
  copy: ChatCopy;
  largeText: boolean;
  onLanguage: (code: DictationLanguage) => void;
  onRetry: () => void;
  onClose: () => void;
};

/** What dictation is doing, above the message box. Closed while it is not in use. */
export function DictationBar(props: Props) {
  const open = props.state.phase !== "idle";
  const shown = useLinger(open);
  // While it closes, it still shows what it showed last.
  const [last, setLast] = useState(props.state);
  if (open && last !== props.state) setLast(props.state);
  return shown ? (
    <Card {...props} state={open ? props.state : last} open={open} />
  ) : null;
}

function Card({
  state,
  open,
  language,
  copy,
  largeText,
  onLanguage,
  onRetry,
  onClose,
}: Props & { open: boolean }) {
  const reduced = useReducedMotion();
  const { phase } = state;
  const [choosing, setChoosing] = useState(false);
  const [before, setBefore] = useState(phase);
  if (before !== phase) {
    setBefore(phase);
    if (phase === "starting") setChoosing(false);
  }
  const grid = useLinger(choosing);
  const [top, setTop] = useState(0);
  const [bottom, setBottom] = useState(0);
  const motion = !reduced && MENU_MOTION;
  const height = open ? top + (choosing ? bottom : 0) : 0;

  const unusable = phase === "error" && state.reason === "device";
  const size = largeText ? 17 : 14;
  const text =
    phase === "downloading"
      ? copy.dictationDownloading(megabytes(state.done), megabytes(state.total))
      : phase === "error"
        ? copy.dictationProblem[state.reason]
        : phase !== "idle"
          ? copy.dictationPhase[phase]
          : "";
  const message = (
    <Text
      // Progress changes too often to read out.
      accessibilityLiveRegion={phase === "downloading" ? "none" : "polite"}
      style={[
        phase === "error" ? styles.problem : styles.message,
        { fontSize: size, lineHeight: size * 1.45 },
        indicLine(text, size),
      ]}
    >
      {text}
    </Text>
  );
  return (
    <Animated.View
      pointerEvents={open ? "auto" : "none"}
      aria-hidden={!open}
      style={[
        styles.card,
        {
          height,
          opacity: height ? 1 : 0,
          marginBottom: height ? 8 : 0,
        },
        motion,
      ]}
    >
      <View style={styles.content}>
        <View onLayout={(e) => setTop(e.nativeEvent.layout.height)}>
          {phase === "error" && message}
          <View style={styles.row}>
            {!unusable && (
              <Touch
                label={
                  copy.dictationLanguage +
                  ": " +
                  languageOf(language).nativeLabel
                }
                selected={choosing}
                disabled={phase === "finishing"}
                onPress={() => setChoosing(!choosing)}
                style={styles.picker}
              >
                <Icon name="language-outline" size={17} color={theme.deep} />
                <Text style={[headerTools.label, { fontSize: size }]}>
                  {languageOf(language).nativeLabel}
                </Text>
                <Animated.View
                  style={[
                    { transform: [{ rotate: choosing ? "180deg" : "0deg" }] },
                    motion,
                  ]}
                >
                  <Icon name="chevron-down" size={14} />
                </Animated.View>
              </Touch>
            )}
            {phase === "error" ? <View style={{ flex: 1 }} /> : message}
            {phase === "error" && !unusable && (
              <Touch
                label={copy.retry}
                onPress={onRetry}
                style={headerTools.tool}
              >
                <Text style={[styles.action, { fontSize: size }]}>
                  {copy.retry}
                </Text>
              </Touch>
            )}
            {(phase === "error" ||
              phase === "ready" ||
              phase === "downloading") && (
              <Touch
                label={copy.cancel}
                onPress={onClose}
                style={headerTools.iconTool}
              >
                <Icon name="close" size={20} color={theme.deep} />
              </Touch>
            )}
          </View>
          {phase === "downloading" && (
            <View
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((100 * state.done) / state.total)}
              style={styles.track}
            >
              <Animated.View
                style={[
                  styles.fill,
                  { width: `${(100 * state.done) / state.total}%` },
                  motion,
                ]}
              />
            </View>
          )}
        </View>
        {grid && (
          <View
            aria-hidden={!choosing}
            pointerEvents={choosing ? "auto" : "none"}
            onLayout={(e) => setBottom(e.nativeEvent.layout.height)}
          >
            <ScrollView
              style={{ maxHeight: 250 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.languages}
            >
              {DICTATION_LANGUAGES.map((l) => {
                const on = l.code === language;
                return (
                  <View key={l.code} style={styles.cell}>
                    <Touch
                      label={l.nativeLabel}
                      selected={on}
                      onPress={() => {
                        setChoosing(false);
                        if (!on) onLanguage(l.code);
                      }}
                      style={[
                        styles.language,
                        on && { backgroundColor: theme.green },
                      ]}
                    >
                      <Text
                        style={[
                          headerTools.label,
                          indicLine(l.nativeLabel, size + 1),
                          { fontSize: size + 1 },
                          on && { color: "white" },
                        ]}
                      >
                        {l.nativeLabel}
                      </Text>
                    </Touch>
                  </View>
                );
              })}
              {/* Keeps the last row as wide as the others. */}
              {[0, 1, 2, 3, 4].map((i) => (
                <View key={i} style={styles.cell} />
              ))}
            </ScrollView>
          </View>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
    overflow: "hidden",
    backgroundColor: theme.mint,
  },
  // Out of the flow, so that its full height is known while the card opens.
  content: { position: "absolute", top: 0, left: 0, right: 0 },
  row: { flexDirection: "row", alignItems: "center", padding: 6, gap: 8 },
  picker: {
    minHeight: 44,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 22,
    backgroundColor: "white",
  },
  message: { flex: 1, minWidth: 0, color: theme.ink },
  problem: { color: theme.ink, paddingHorizontal: 16, paddingTop: 12 },
  action: { fontWeight: "700", color: theme.deep },
  track: {
    height: 5,
    marginHorizontal: 16,
    marginTop: 2,
    marginBottom: 12,
    borderRadius: 3,
    overflow: "hidden",
    backgroundColor: "white",
  },
  fill: { height: 5, borderRadius: 3, backgroundColor: theme.green },
  languages: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 6,
    paddingHorizontal: 6,
  },
  cell: { flexGrow: 1, flexBasis: 84, minWidth: 0 },
  language: {
    width: "100%",
    height: 44,
    marginBottom: 6,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    backgroundColor: "white",
  },
});
