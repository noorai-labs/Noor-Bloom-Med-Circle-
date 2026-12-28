import React, { useEffect, useMemo, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { LinearGradient } from "expo-linear-gradient";
import {
  Confirm,
  Icon,
  theme,
  Title,
  useReducedMotion,
  type IconName,
} from "../components";
import type { AudioOutput, AudioRouteState } from "./audio-route";
import { clockTime, isOver, type CallView, type MediaProblem } from "./session";

type Kind = "mic" | "camera";
export type CallPresentationProps = {
  view: CallView;
  role: "Patient" | "Doctor";
  peerName: string;
  canEnd: boolean;
  remoteVideo?: React.ReactNode;
  localVideo?: React.ReactNode;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onDismissProblem: (kind: Kind) => void;
  onSwitchCamera?: () => void;
  onSelectAudio: (id: string) => Promise<void>;
  /** Set only while the browser is holding sound back until a tap. */
  onStartSound?: () => void;
  onOpenSettings?: () => void;
  onLeave: () => void;
  onEndForEveryone: () => void;
};

const mint = "#96F3D4";
const audioIcons: Record<AudioOutput["kind"], [IconName, string]> = {
  speaker: ["volume-high", "Speaker"],
  earpiece: ["ear-outline", "Earpiece"],
  wired: ["headset", "Wired"],
  bluetooth: ["bluetooth", "Bluetooth"],
  default: ["volume-medium", "Audio"],
};

function Control({
  icon,
  label,
  caption,
  onPress,
  disabled,
  off,
  danger,
}: {
  icon: IconName;
  label: string;
  caption: string;
  onPress: () => void;
  disabled?: boolean;
  off?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.control,
        { opacity: disabled ? 0.55 : pressed ? 0.72 : 1 },
      ]}
    >
      <View style={[s.circle, off && s.off, danger && s.danger]}>
        <Icon name={icon} color={off ? "#102B32" : "white"} size={23} />
      </View>
      <Text style={s.caption} numberOfLines={1} maxFontSizeMultiplier={1.1}>
        {caption}
      </Text>
    </Pressable>
  );
}

function Duration({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // shortcut: uses the phone's clock, so a wrong clock shifts the timer; use serverNow if that matters.
  const total = Math.max(0, Math.floor((now - startedAt) / 1000)),
    hours = Math.floor(total / 3600),
    minutes = Math.floor(total / 60) % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return (
    <Text
      style={[s.detail, { fontVariant: ["tabular-nums"] }]}
      maxFontSizeMultiplier={1.3}
      accessibilityLabel={`Consultation time ${hours * 60 + minutes} minutes`}
    >
      {hours ? `${hours}:${two(minutes)}` : minutes}:{two(total % 60)}
    </Text>
  );
}

const gap = 12;
/** Your own video. Drag it to any corner, or press it to send it to the next one. */
function SelfPreview({
  area,
  micOn,
  children,
}: {
  area: { width: number; height: number };
  micOn: boolean;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  const [corner, setCorner] = useState({ right: true, bottom: true });
  const wide = area.width > area.height;
  const room = area.height - gap * 2;
  const width = wide
    ? Math.min(150, room * 1.33)
    : Math.min(150, area.width * 0.28, room * 0.75);
  const height = wide ? width / 1.33 : width / 0.75;
  const maxX = area.width - width - gap,
    maxY = area.height - height - gap;
  const x = corner.right ? maxX : gap,
    y = corner.bottom ? maxY : gap;
  const [position] = useState(() => new Animated.ValueXY({ x, y }));
  useEffect(() => {
    if (reduced) position.setValue({ x, y });
    else
      Animated.spring(position, {
        toValue: { x, y },
        speed: 16,
        bounciness: 4,
        useNativeDriver: false,
      }).start();
  }, [position, reduced, x, y, corner]);
  const [droppedAt, setDroppedAt] = useState(0);
  const pan = useMemo(() => {
    const drop = (dx: number, dy: number) => {
      // eslint-disable-next-line react-hooks/purity -- runs when a drag ends, not while rendering
      setDroppedAt(Date.now());
      setCorner({
        right: x + dx > (gap + maxX) / 2,
        bottom: y + dy > (gap + maxY) / 2,
      });
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, { dx, dy }) =>
        Math.hypot(dx, dy) > 6,
      onPanResponderMove: (_, { dx, dy }) =>
        position.setValue({
          x: Math.min(maxX, Math.max(gap, x + dx)),
          y: Math.min(maxY, Math.max(gap, y + dy)),
        }),
      onPanResponderRelease: (_, { dx, dy, vx, vy }) =>
        drop(dx + vx * 120, dy + vy * 120),
      onPanResponderTerminate: () => drop(0, 0),
    });
  }, [position, x, y, maxX, maxY]);
  if (height < 44 || width < 44) return null;
  return (
    <Animated.View
      {...pan.panHandlers}
      style={[
        s.preview,
        { width, height, transform: position.getTranslateTransform() },
      ]}
    >
      {children}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Your video. Move it to another corner"
        style={StyleSheet.absoluteFill}
        onPress={() => {
          // Browsers also send a click when a drag ends.
          if (Date.now() - droppedAt < 300) return;
          setCorner(({ right, bottom }) => ({
            right: bottom ? right : !right,
            bottom: !bottom,
          }));
        }}
      >
        <View style={s.you}>
          {!micOn && <Icon name="mic-off" size={12} color="white" />}
          <Text style={s.youText} maxFontSizeMultiplier={1.1}>
            You
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

function AudioSheet({
  audio,
  onSelect,
  onClose,
}: {
  audio: AudioRouteState;
  onSelect: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const reduced = useReducedMotion();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  async function choose(output: AudioOutput) {
    if (output.id === audio.activeId) return onClose();
    setPending(output.id);
    setError("");
    try {
      await onSelect(output.id);
      onClose();
    } catch (reason) {
      // A headset plugged in meanwhile takes the sound, as people expect.
      if ((reason as Error)?.message === "A headset was connected.")
        return onClose();
      setError(
        `Could not switch to ${output.name}. The sound has not moved. Try again.`,
      );
    }
    setPending(undefined);
  }
  return (
    <Modal
      visible
      transparent
      animationType={reduced ? "none" : "slide"}
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
    >
      <View style={s.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close audio output"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <SafeAreaView edges={["bottom"]} style={s.sheet}>
          <View style={s.sheetHead}>
            <Title small>Audio output</Title>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              style={s.close}
            >
              <Icon name="close" color={theme.ink} />
            </Pressable>
          </View>
          <ScrollView
            style={s.shrink}
            accessibilityRole="radiogroup"
            contentContainerStyle={{ gap: 8 }}
          >
            {audio.outputs.map((output) => {
              const active = output.id === audio.activeId;
              return (
                <Pressable
                  key={output.id}
                  accessibilityRole="radio"
                  accessibilityLabel={output.name}
                  aria-checked={active}
                  accessibilityState={{
                    checked: active,
                    busy: pending === output.id,
                    disabled: !!pending,
                  }}
                  disabled={!!pending}
                  onPress={() => void choose(output)}
                  style={[s.output, active && s.outputOn]}
                >
                  <Icon
                    name={audioIcons[output.kind][0]}
                    color={active ? theme.deep : theme.ink}
                  />
                  <Text style={s.outputName}>{output.name}</Text>
                  {pending === output.id ? (
                    <ActivityIndicator color={theme.green} />
                  ) : (
                    active && <Icon name="checkmark-circle" />
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
          {!!error && (
            <Text accessibilityRole="alert" style={s.sheetError}>
              {error}
            </Text>
          )}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function Banner({
  text,
  onDismiss,
  children,
}: React.PropsWithChildren<{ text: string; onDismiss?: () => void }>) {
  return (
    <View style={s.banner}>
      <View style={s.bannerRow}>
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={s.bannerText}
          maxFontSizeMultiplier={1.3}
        >
          {text}
        </Text>
        {onDismiss && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            onPress={onDismiss}
            style={s.close}
          >
            <Icon name="close" color="white" size={20} />
          </Pressable>
        )}
      </View>
      {children && <View style={s.bannerActions}>{children}</View>}
    </View>
  );
}
function BannerAction({
  title,
  onPress,
}: {
  title: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.bannerAction, pressed && { opacity: 0.7 }]}
    >
      <Text style={s.bannerActionText} maxFontSizeMultiplier={1.2}>
        {title}
      </Text>
    </Pressable>
  );
}

function problemText(kinds: Kind[], problem: MediaProblem, peer: string) {
  const what = kinds
    .map((kind) => (kind === "mic" ? "microphone" : "camera"))
    .join(" and ");
  const cause = {
    denied: `MedBloom is not allowed to use your ${what}.`,
    missing: `No ${what} was found.`,
    busy: `Your ${what} is being used by another app.`,
    failed: `Your ${what} could not start.`,
  }[problem];
  return (
    cause +
    (kinds.includes("mic")
      ? ` You can listen, but ${peer} cannot hear you.`
      : " The call continues with audio only.") +
    (problem === "denied" && Platform.OS === "web"
      ? " Allow it from the address bar, then try again."
      : "")
  );
}

export function CallPresentation({
  view,
  role,
  peerName,
  canEnd,
  remoteVideo,
  localVideo,
  onToggleMic,
  onToggleCamera,
  onDismissProblem,
  onSwitchCamera,
  onSelectAudio,
  onStartSound,
  onOpenSettings,
  onLeave,
  onEndForEveryone,
}: CallPresentationProps) {
  const { height, width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [sheet, setSheet] = useState<"audio" | "end">();
  const [wantHidden, setWantHidden] = useState(false);
  const [reader, setReader] = useState(false);
  useEffect(() => {
    // Browsers cannot tell; there, moving focus to a hidden control brings the controls back.
    if (Platform.OS === "web") return;
    void AccessibilityInfo.isScreenReaderEnabled().then(setReader);
    const listener = AccessibilityInfo.addEventListener(
      "screenReaderChanged",
      setReader,
    );
    return () => listener.remove();
  }, []);

  const { phase, mic, camera, remote, audio } = view;
  const peer = peerName || (role === "Doctor" ? "Your patient" : "Your doctor");
  const compact = height < 500;
  const over = isOver(phase),
    live = !over && phase !== "connecting";
  const canHide = phase === "inConsultation" && !!remoteVideo && !reader;
  const hidden = canHide && wantHidden;
  const [shown] = useState(() => new Animated.Value(1));
  useEffect(() => {
    Animated.timing(shown, {
      toValue: hidden ? 0 : 1,
      duration: reduced ? 0 : 180,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [shown, hidden, reduced]);
  const chrome = {
    style: { opacity: shown },
    pointerEvents: hidden ? ("none" as const) : ("box-none" as const),
    onFocus: () => setWantHidden(false),
  };

  const until = clockTime(view.endsAt);
  const [title, detail] = {
    connecting: ["Connecting…", "Setting up a private, encrypted call."],
    waitingForOther: [
      `Waiting for ${peer}`,
      `They have not joined yet. This call stays open until ${until}.`,
    ],
    inConsultation: [peer, "Camera off"],
    reconnecting: [peer, "Trying to restore your connection."],
    otherLeft: [
      remote.leftOnPurpose ? `${peer} left` : `${peer} lost connection`,
      `They can rejoin until ${until}.`,
    ],
    ended: ["Consultation ended", "Closing the call."],
    left: ["You left the call", "Closing the call."],
    failed: ["Call closed", "Closing the call."],
  }[phase];
  const headline = {
    connecting: "Connecting",
    waitingForOther: "Not here yet",
    inConsultation: "",
    reconnecting: "",
    otherLeft: "Not in the call",
    ended: "Ended",
    left: "Ended",
    failed: "Ended",
  }[phase];

  const weak = (quality: CallView["quality"]) =>
    quality === "poor" || quality === "lost";
  const status =
    phase === "reconnecting"
      ? "Reconnecting…"
      : live && weak(view.quality)
        ? "Your connection is weak"
        : remote.present && weak(remote.quality)
          ? `${peer} has a weak connection`
          : "";

  const problem = mic.problem ?? camera.problem;
  const problemKinds = (["mic", "camera"] as const).filter(
    (kind) => problem && view[kind].problem === problem,
  );
  const output = audio.outputs.find((item) => item.id === audio.activeId);
  // A browser that offers no choice has nothing to show here.
  const onlySystemAudio =
    audio.outputs.length === 1 && audio.outputs[0].kind === "default";
  const [audioIcon, audioCaption] = audioIcons[output?.kind ?? "default"];

  return (
    <LinearGradient colors={["#163E43", "#102931", "#091920"]} style={s.fill}>
      <StatusBar style="light" />
      {remoteVideo && (
        <View style={StyleSheet.absoluteFill}>{remoteVideo}</View>
      )}
      {canHide && (
        <View
          style={StyleSheet.absoluteFill}
          onStartShouldSetResponder={() => true}
          onResponderRelease={() => setWantHidden(!hidden)}
        />
      )}
      {remoteVideo && (
        <Animated.View
          pointerEvents="none"
          style={[s.scrim, { opacity: shown }]}
        >
          <LinearGradient colors={["#081920D9", "#08192000"]} style={s.fill} />
        </Animated.View>
      )}
      <SafeAreaView style={s.fill} pointerEvents="box-none">
        <Animated.View {...chrome}>
          <View style={s.header}>
            <View style={s.shrink}>
              <Text
                style={s.name}
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
              >
                {peer}
              </Text>
              <View style={s.row}>
                {headline ? (
                  <Text style={s.detail} maxFontSizeMultiplier={1.3}>
                    {headline}
                  </Text>
                ) : (
                  view.startedAt !== null && (
                    <Duration startedAt={view.startedAt} />
                  )
                )}
                {live && remote.present && !remote.micOn && (
                  <View style={s.row} accessibilityLiveRegion="polite">
                    <Icon name="mic-off" color={mint} size={15} />
                    <Text style={s.detail} maxFontSizeMultiplier={1.3}>
                      Muted
                    </Text>
                  </View>
                )}
              </View>
            </View>
            {live && (
              <View
                style={s.lock}
                accessible
                accessibilityLabel="End-to-end encrypted"
              >
                <Icon name="lock-closed" color={mint} size={14} />
                {width >= 360 && (
                  <Text style={s.lockText} maxFontSizeMultiplier={1.2}>
                    Encrypted
                  </Text>
                )}
              </View>
            )}
          </View>
        </Animated.View>
        {!!status && (
          <View
            style={s.status}
            accessibilityLiveRegion="polite"
            pointerEvents="none"
          >
            {phase === "reconnecting" ? (
              <ActivityIndicator color={mint} size="small" />
            ) : (
              <Icon name="cellular-outline" color={mint} size={16} />
            )}
            <Text
              style={s.statusText}
              numberOfLines={2}
              maxFontSizeMultiplier={1.3}
            >
              {status}
            </Text>
          </View>
        )}
        <View
          style={s.middle}
          pointerEvents="box-none"
          onLayout={({ nativeEvent: { layout } }) =>
            setArea({ width: layout.width, height: layout.height })
          }
        >
          {!remoteVideo && (
            <View style={[s.fill, s.center, compact && s.besidePreview]}>
              {!compact && height >= 640 && (
                <View style={s.avatar}>
                  {phase === "connecting" ? (
                    <ActivityIndicator color={mint} size="large" />
                  ) : (
                    <Text style={s.initial} maxFontSizeMultiplier={1}>
                      {Array.from(
                        peer.replace(/^Dr\.?\s+/i, ""),
                      )[0]?.toUpperCase()}
                    </Text>
                  )}
                </View>
              )}
              <View
                accessibilityLiveRegion="polite"
                style={!compact && { paddingHorizontal: 24 }}
              >
                <Text
                  style={[s.title, compact && { fontSize: 18 }]}
                  numberOfLines={compact ? 1 : 3}
                  maxFontSizeMultiplier={1.3}
                >
                  {title}
                </Text>
                <Text
                  style={[s.detail, s.centerText]}
                  maxFontSizeMultiplier={1.3}
                >
                  {detail}
                </Text>
              </View>
            </View>
          )}
          {live && localVideo && area.height > 0 && (
            <SelfPreview area={area} micOn={mic.on}>
              {localVideo}
            </SelfPreview>
          )}
        </View>
        {live &&
          (onStartSound ? (
            <Banner text={`Your browser is holding back ${peer}'s sound.`}>
              <BannerAction title="Turn on sound" onPress={onStartSound} />
            </Banner>
          ) : view.notice ? (
            <Banner text={view.notice} />
          ) : (
            problem && (
              <Banner
                text={problemText(problemKinds, problem, peer)}
                onDismiss={() => problemKinds.forEach(onDismissProblem)}
              >
                <BannerAction
                  title="Try again"
                  onPress={() =>
                    problemKinds.forEach((kind) =>
                      kind === "mic" ? onToggleMic() : onToggleCamera(),
                    )
                  }
                />
                {problem === "denied" && onOpenSettings && (
                  <BannerAction
                    title="Open settings"
                    onPress={onOpenSettings}
                  />
                )}
              </Banner>
            )
          ))}
        {!over && (
          <Animated.View {...chrome}>
            <View style={[s.dock, compact && s.dockWide]}>
              <View style={s.controls}>
                {live && (
                  <>
                    <Control
                      icon={mic.on ? "mic" : "mic-off"}
                      off={!mic.on}
                      caption={mic.on ? "Mute" : "Unmute"}
                      label={mic.on ? "Mute microphone" : "Unmute microphone"}
                      disabled={mic.busy}
                      onPress={onToggleMic}
                    />
                    <Control
                      icon={camera.on ? "videocam" : "videocam-off"}
                      off={!camera.on}
                      caption="Camera"
                      label={camera.on ? "Turn camera off" : "Turn camera on"}
                      disabled={camera.busy}
                      onPress={onToggleCamera}
                    />
                    {!onlySystemAudio && (
                      <Control
                        icon={audioIcon}
                        caption={audioCaption}
                        label={
                          output
                            ? `Audio output: ${output.name}`
                            : "Audio output"
                        }
                        disabled={!audio.canSelect || audio.outputs.length < 2}
                        onPress={() => setSheet("audio")}
                      />
                    )}
                    {camera.on && onSwitchCamera && (
                      <Control
                        icon="camera-reverse-outline"
                        caption="Flip"
                        label="Switch between front and back camera"
                        disabled={camera.busy}
                        onPress={onSwitchCamera}
                      />
                    )}
                  </>
                )}
                <Control
                  icon="call"
                  caption={live ? "Leave" : "Cancel"}
                  label={live ? "Leave consultation" : "Cancel joining"}
                  danger
                  onPress={onLeave}
                />
              </View>
              {live && canEnd && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: view.ending }}
                  disabled={view.ending}
                  onPress={() => setSheet("end")}
                  style={({ pressed }) => [s.end, pressed && { opacity: 0.7 }]}
                >
                  <Text style={s.endText} maxFontSizeMultiplier={1.2}>
                    {view.ending ? "Ending…" : "End for everyone"}
                  </Text>
                </Pressable>
              )}
            </View>
          </Animated.View>
        )}
      </SafeAreaView>
      {sheet === "audio" && live && (
        <AudioSheet
          audio={audio}
          onSelect={onSelectAudio}
          onClose={() => setSheet(undefined)}
        />
      )}
      <Confirm
        visible={sheet === "end" && live}
        title="End for everyone?"
        body={`This closes the consultation for you and ${peer}, and they cannot rejoin. To step out and come back, choose Leave instead.`}
        confirm="End for everyone"
        cancel="Keep talking"
        danger
        onClose={() => setSheet(undefined)}
        onConfirm={() => {
          setSheet(undefined);
          onEndForEveryone();
        }}
      />
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  center: { alignItems: "center", justifyContent: "center" },
  centerText: { textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  scrim: { position: "absolute", top: 0, left: 0, right: 0, height: 150 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  name: { fontSize: 18, fontWeight: "700", color: "white" },
  detail: { color: "#D3E2E4", fontSize: 14, lineHeight: 20 },
  lock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#081D24B8",
    borderRadius: 14,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  lockText: { color: mint, fontSize: 12, fontWeight: "600" },
  status: {
    alignSelf: "center",
    maxWidth: "90%",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#081D24E6",
    borderRadius: 18,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  statusText: { color: mint, fontWeight: "600", flexShrink: 1 },
  middle: { flex: 1, minHeight: 0, overflow: "hidden" },
  besidePreview: { paddingHorizontal: 170 },
  avatar: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: "#245358",
    borderColor: "#407176",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 20,
  },
  initial: { fontSize: 40, fontWeight: "600", color: mint },
  title: {
    fontSize: 22,
    fontWeight: "600",
    textAlign: "center",
    color: "white",
    marginBottom: 6,
  },
  preview: {
    position: "absolute",
    top: 0,
    left: 0,
    backgroundColor: "#233F49",
    borderWidth: 1,
    borderColor: "#FFFFFF55",
    borderRadius: 18,
    overflow: "hidden",
  },
  you: {
    position: "absolute",
    bottom: 6,
    left: 6,
    backgroundColor: "#071921D9",
    borderRadius: 12,
    paddingVertical: 3,
    paddingHorizontal: 8,
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
  },
  youText: { color: "white", fontSize: 12, fontWeight: "600" },
  banner: {
    alignSelf: "center",
    width: "94%",
    maxWidth: 520,
    borderRadius: 18,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
    backgroundColor: "#12333CF2",
    borderWidth: 1,
    borderColor: "#407176",
  },
  bannerRow: { flexDirection: "row", alignItems: "center", minHeight: 44 },
  bannerText: { color: "white", flex: 1, lineHeight: 20 },
  bannerActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  bannerAction: {
    minHeight: 44,
    justifyContent: "center",
    paddingRight: 14,
  },
  bannerActionText: { color: mint, fontWeight: "700" },
  dock: {
    alignSelf: "center",
    width: "96%",
    maxWidth: 440,
    marginVertical: 8,
    paddingVertical: 10,
    paddingHorizontal: 6,
    backgroundColor: "#081920CC",
    borderRadius: 28,
  },
  dockWide: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: 620,
    paddingVertical: 6,
    marginVertical: 4,
  },
  controls: {
    flexDirection: "row",
    justifyContent: "space-evenly",
    flexGrow: 1,
    flexShrink: 1,
  },
  control: {
    flex: 1,
    minWidth: 44,
    maxWidth: 84,
    alignItems: "center",
  },
  circle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#35525CD9",
    alignItems: "center",
    justifyContent: "center",
  },
  off: { backgroundColor: "#ECF6F4" },
  danger: { backgroundColor: "#DB374F", transform: [{ rotate: "135deg" }] },
  caption: { color: "white", fontSize: 11, fontWeight: "500", marginTop: 5 },
  end: {
    minHeight: 44,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  endText: { color: "#FFB3BE", fontWeight: "700" },
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    backgroundColor: "#142A3866",
  },
  sheet: {
    backgroundColor: theme.bg,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    width: "100%",
    maxWidth: 600,
    maxHeight: "90%",
    padding: 20,
    gap: 12,
  },
  sheetHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  close: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  output: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: "white",
  },
  outputOn: { borderColor: theme.green, backgroundColor: theme.mint },
  outputName: {
    flex: 1,
    color: theme.ink,
    fontSize: 16,
    fontWeight: "600",
    paddingVertical: 12,
  },
  sheetError: { color: theme.red, fontWeight: "600" },
});
