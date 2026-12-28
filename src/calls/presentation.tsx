import React, { useEffect, useMemo, useRef, useState } from "react";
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
import { NavigationBar } from "expo-navigation-bar";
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
import type { AudioOutput } from "./audio-route";
import { isSwitchedOutput } from "./audio-route-policy";
import { clockTime, isOver, type CallView, type MediaProblem } from "./session";
import type { Voice } from "./voice";
import { VoiceBars, VoiceEdge, VoiceRings } from "./voice-wave";

type Kind = "mic" | "camera";
export type CallPresentationProps = {
  view: CallView;
  voices: Record<Face["id"], Voice>;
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
  onSelectDevice: (kind: Kind, id: string) => Promise<void>;
  onSwap: () => void;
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
  selected,
  danger,
}: {
  icon: IconName;
  label: string;
  caption: string;
  onPress: () => void;
  disabled?: boolean;
  off?: boolean;
  /** Set only on buttons that are either on or off. Looks inverted when on. */
  selected?: boolean;
  danger?: boolean;
}) {
  const inverted = off || selected;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected }}
      {...(Platform.OS === "web" && { "aria-pressed": selected })}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.control,
        { opacity: disabled ? 0.55 : pressed ? 0.72 : 1 },
      ]}
    >
      <View style={[s.circle, inverted && s.off, danger && s.danger]}>
        <Icon name={icon} color={inverted ? "#102B32" : "white"} size={23} />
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
type Face = {
  id: "you" | "peer";
  name: string;
  video?: React.ReactNode;
  micOn: boolean;
  voice: Voice;
};
export function Portrait({
  face,
  size,
}: {
  face: Pick<Face, "id" | "name">;
  size: number;
}) {
  if (face.id === "you") return <Icon name="person" color={mint} size={size} />;
  return (
    <Text style={[s.initial, { fontSize: size }]} maxFontSizeMultiplier={1}>
      {Array.from(face.name.replace(/^Dr\.?\s+/i, ""))[0]?.toUpperCase()}
    </Text>
  );
}
const corners = [
  ["Move to the top left", false, false],
  ["Move to the top right", true, false],
  ["Move to the bottom left", false, true],
  ["Move to the bottom right", true, true],
] as const;

/**
 * Both people. One fills the screen and the other is the small tile.
 * Each keeps its own view when they swap, so no video has to start again.
 */
function Faces({
  faces,
  small,
  area,
  swapLabel,
  onSwap,
}: {
  faces: Face[];
  small?: Face["id"];
  area: { x: number; y: number; width: number; height: number };
  /** What pressing the tile does. Without it, the tile can only be moved. */
  swapLabel?: string;
  onSwap: () => void;
}) {
  const reduced = useReducedMotion();
  const [corner, setCorner] = useState({ right: true, bottom: true });
  const [droppedAt, setDroppedAt] = useState(0);
  const wide = area.width > area.height;
  const room = area.height - gap * 2;
  const width = Math.max(
    0,
    wide
      ? Math.min(150, room * 1.33)
      : Math.min(150, area.width * 0.28, room * 0.75),
  );
  const height = wide ? width / 1.33 : width / 0.75;
  const minX = area.x + gap,
    minY = area.y + gap,
    maxX = area.x + area.width - width - gap,
    maxY = area.y + area.height - height - gap;
  const x = corner.right ? maxX : minX,
    y = corner.bottom ? maxY : minY;
  const [position] = useState(() => new Animated.ValueXY({ x, y }));
  const placed = useRef(false);
  useEffect(() => {
    if (reduced || !placed.current) position.setValue({ x, y });
    else
      Animated.spring(position, {
        toValue: { x, y },
        speed: 16,
        bounciness: 4,
        useNativeDriver: false,
      }).start();
    placed.current = area.width > 0;
  }, [position, reduced, x, y, corner, area.width]);
  const pan = useMemo(() => {
    const drop = (dx: number, dy: number) => {
      // eslint-disable-next-line react-hooks/purity -- runs when a drag ends, not while rendering
      setDroppedAt(Date.now());
      setCorner({
        right: x + dx > (minX + maxX) / 2,
        bottom: y + dy > (minY + maxY) / 2,
      });
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, { dx, dy }) =>
        Math.hypot(dx, dy) > 6,
      onPanResponderMove: (_, { dx, dy }) =>
        position.setValue({
          x: Math.min(maxX, Math.max(minX, x + dx)),
          y: Math.min(maxY, Math.max(minY, y + dy)),
        }),
      onPanResponderRelease: (_, { dx, dy, vx, vy }) =>
        drop(dx + vx * 120, dy + vy * 120),
      onPanResponderTerminate: () => drop(0, 0),
    });
  }, [position, x, y, minX, minY, maxX, maxY]);
  const keys = {
    onKeyDown: ({ nativeEvent: { key } }: { nativeEvent: { key: string } }) => {
      if (key === "ArrowLeft" || key === "ArrowRight")
        setCorner((now) => ({ ...now, right: key === "ArrowRight" }));
      if (key === "ArrowUp" || key === "ArrowDown")
        setCorner((now) => ({ ...now, bottom: key === "ArrowDown" }));
    },
  };
  return faces.map((face) => {
    const tile = face.id === small;
    if (tile && (height < 44 || width < 44)) return null;
    return (
      <Animated.View
        key={face.id}
        {...(tile ? pan.panHandlers : undefined)}
        style={
          tile
            ? [
                s.tile,
                { width, height, transform: position.getTranslateTransform() },
              ]
            : s.full
        }
      >
        <View key="video" style={StyleSheet.absoluteFill}>
          {face.video}
        </View>
        {tile && !face.video && (
          <View style={[s.fill, s.center]}>
            <VoiceRings
              voice={face.voice}
              size={42}
              reach={12}
              reduced={reduced}
            />
            <Portrait face={face} size={26} />
          </View>
        )}
        {tile && !!face.video && (
          <VoiceEdge voice={face.voice} reduced={reduced} />
        )}
        {tile && (
          <Pressable
            {...(Platform.OS === "web" ? keys : undefined)}
            accessibilityRole={swapLabel ? "button" : "image"}
            accessibilityLabel={swapLabel ?? "Your video"}
            accessibilityHint="Drag it, or use the arrow keys, to move it to another corner"
            accessibilityActions={corners.map(([label]) => ({
              name: label,
              label,
            }))}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              const to = corners.find(([label]) => label === actionName);
              if (to) setCorner({ right: to[1], bottom: to[2] });
            }}
            style={StyleSheet.absoluteFill}
            onPress={() => {
              // Browsers also send a click when a drag ends.
              if (Date.now() - droppedAt >= 300 && swapLabel) onSwap();
            }}
          >
            <View style={s.tileName}>
              {!face.micOn && <Icon name="mic-off" size={12} color="white" />}
              <Text
                style={s.tileNameText}
                numberOfLines={1}
                maxFontSizeMultiplier={1.1}
              >
                {face.name}
              </Text>
            </View>
          </Pressable>
        )}
      </Animated.View>
    );
  });
}

type Section = {
  key: "speaker" | Kind;
  title: string;
  items: { id: string; name: string; icon: IconName }[];
  activeId: string | null;
  canSelect: boolean;
  onSelect: (id: string) => Promise<void>;
};
type Anchor = { x: number; y: number };
/** Microphones, speakers and cameras: a sheet, or a small menu above its button on a wide browser window. */
function DeviceMenu({
  title,
  sections,
  note,
  anchor,
  onClose,
}: {
  title: string;
  sections: Section[];
  note?: string;
  anchor?: Anchor;
  onClose: () => void;
}) {
  const reduced = useReducedMotion();
  const window = useWindowDimensions();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  async function choose(section: Section, item: Section["items"][number]) {
    if (item.id === section.activeId) return onClose();
    setPending(section.key + item.id);
    setError("");
    try {
      await section.onSelect(item.id);
      onClose();
    } catch (reason) {
      // A headset plugged in meanwhile takes the sound, as people expect.
      if ((reason as Error)?.message === "A headset was connected.")
        return onClose();
      setError(`Could not switch to ${item.name}. Try again.`);
    }
    setPending(undefined);
  }
  return (
    <Modal
      visible
      transparent
      animationType={reduced || anchor ? "none" : "slide"}
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
    >
      <View style={anchor ? s.fill : s.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Close ${title}`}
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <SafeAreaView
          edges={anchor ? [] : ["bottom"]}
          style={
            anchor
              ? [
                  s.menu,
                  {
                    left: Math.min(
                      window.width - 372,
                      Math.max(12, anchor.x - 180),
                    ),
                    bottom: window.height - anchor.y + 8,
                    maxHeight: anchor.y - 20,
                  },
                ]
              : s.sheet
          }
        >
          {!anchor && (
            <View style={s.sheetHead}>
              <Title small>{title}</Title>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={onClose}
                style={s.close}
              >
                <Icon name="close" color={theme.ink} />
              </Pressable>
            </View>
          )}
          <ScrollView style={s.shrink} contentContainerStyle={{ gap: 14 }}>
            {sections.map((section) => (
              <View
                key={section.key}
                accessibilityRole={section.canSelect ? "radiogroup" : undefined}
                accessibilityLabel={section.title}
              >
                <Text style={s.sectionTitle}>{section.title}</Text>
                {section.items.map((item) => {
                  const active = item.id === section.activeId,
                    waiting = pending === section.key + item.id;
                  const row = (
                    <>
                      <Icon
                        name={item.icon}
                        size={20}
                        color={active ? theme.deep : theme.ink}
                      />
                      <Text style={s.itemName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      {waiting ? (
                        <ActivityIndicator color={theme.green} />
                      ) : (
                        active && <Icon name="checkmark" size={20} />
                      )}
                    </>
                  );
                  return section.canSelect ? (
                    <Pressable
                      key={item.id}
                      accessibilityRole="radio"
                      accessibilityLabel={item.name}
                      aria-checked={active}
                      accessibilityState={{
                        checked: active,
                        busy: waiting,
                        disabled: !!pending,
                      }}
                      disabled={!!pending}
                      onPress={() => void choose(section, item)}
                      style={[s.item, active && s.itemOn]}
                    >
                      {row}
                    </Pressable>
                  ) : (
                    <View key={item.id} style={s.item}>
                      {row}
                    </View>
                  );
                })}
              </View>
            ))}
            {!!note && <Text style={s.note}>{note}</Text>}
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
function MenuArrow({
  label,
  open,
  onOpen,
}: {
  label: string;
  open: boolean;
  onOpen: (anchor: Anchor) => void;
}) {
  const button = useRef<React.ComponentRef<typeof View>>(null);
  return (
    <Pressable
      ref={button}
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-expanded={open}
      onPress={() =>
        button.current?.measureInWindow((x, y, width) =>
          onOpen({ x: x + width / 2, y }),
        )
      }
      style={({ pressed }) => [s.arrow, pressed && { opacity: 0.7 }]}
    >
      <Icon name="chevron-up" color="white" size={18} />
    </Pressable>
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
    denied: `MedBloom does not have permission to use your ${what}.`,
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
  voices,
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
  onSelectDevice,
  onSwap,
  onStartSound,
  onOpenSettings,
  onLeave,
  onEndForEveryone,
}: CallPresentationProps) {
  const { height, width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [area, setArea] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const [confirming, setConfirming] = useState(false);
  const [menu, setMenu] = useState<{
    keys: Section["key"][];
    title: string;
    anchor?: Anchor;
  }>();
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
  const you: Face = {
    id: "you",
    name: "You",
    video: localVideo,
    micOn: mic.on,
    voice: voices.you,
  };
  const them: Face = {
    id: "peer",
    name: peer,
    video: remoteVideo,
    micOn: remote.micOn,
    voice: voices.peer,
  };
  const [large, small] = view.swapped ? [you, them] : [them, you];
  const canSwap = phase === "inConsultation" && remote.present;
  const showSmall = live && (remote.present || !!small.video);
  const canHide = phase === "inConsultation" && !!large.video && !reader;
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
    connecting: ["Connecting…", "Setting up your private, encrypted call."],
    waitingForOther: [
      `Waiting for ${peer}`,
      `They have not joined yet. The call will stay open until ${until}.`,
    ],
    inConsultation: [large.name, "Camera off"],
    reconnecting: [large.name, "Trying to restore your connection."],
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
  const [audioIcon, audioCaption] = audioIcons[output?.kind ?? "default"];
  const inputSection = (key: Kind, title: string, icon: IconName): Section => ({
    key,
    title,
    items: view.devices[key].options.map((item) => ({ ...item, icon })),
    activeId: view.devices[key].activeId,
    canSelect: view.devices[key].options.length > 1,
    onSelect: (id) => onSelectDevice(key, id),
  });
  const sections = [
    inputSection("mic", "Microphone", "mic-outline"),
    {
      key: "speaker",
      title: "Speakers",
      items: audio.outputs.map(({ id, name, kind }) => ({
        id,
        name,
        icon: audioIcons[kind][0],
      })),
      activeId: audio.activeId,
      canSelect: audio.canSelect && audio.outputs.length > 1,
      onSelect: onSelectAudio,
    } satisfies Section,
    inputSection("camera", "Camera", "videocam-outline"),
  ].filter(({ key, items }) =>
    // Phones flip between front and back instead of naming their cameras.
    key === "camera" ? items.length > 1 && !onSwitchCamera : items.length > 0,
  );
  const has = (key: Section["key"]) =>
    sections.some((section) => section.key === key);
  const canChoose = sections.some((section) => section.canSelect);
  const desktop = Platform.OS === "web" && width >= 768 && !compact;
  // A browser that offers no choice has nothing to show here.
  const onlySystemAudio =
    !canChoose &&
    audio.outputs.length === 1 &&
    audio.outputs[0].kind === "default";
  const headset =
    Platform.OS !== "web" &&
    (output?.kind === "bluetooth" || output?.kind === "wired");

  return (
    <LinearGradient colors={["#163E43", "#102931", "#091920"]} style={s.fill}>
      <StatusBar style="light" />
      <NavigationBar style="light" />
      <Faces
        faces={[them, you]}
        small={showSmall && area.height > 0 ? small.id : undefined}
        area={area}
        swapLabel={
          canSwap
            ? `Show ${small.id === "you" ? "my video" : peer} large`
            : undefined
        }
        onSwap={onSwap}
      />
      {canHide && (
        <View
          style={[StyleSheet.absoluteFill, s.overVideo]}
          onStartShouldSetResponder={() => true}
          onResponderRelease={() => setWantHidden(!hidden)}
        />
      )}
      {large.video && (
        <Animated.View
          pointerEvents="none"
          style={[s.scrim, { opacity: shown }]}
        >
          <LinearGradient colors={["#081920D9", "#08192000"]} style={s.fill} />
        </Animated.View>
      )}
      <SafeAreaView style={[s.fill, s.overVideo]} pointerEvents="box-none">
        <Animated.View {...chrome}>
          <View style={s.header}>
            <View style={s.shrink}>
              <View style={s.row}>
                <Text
                  style={[s.name, s.shrink]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.3}
                >
                  {large.name}
                </Text>
                <VoiceBars voice={large.voice} reduced={reduced} />
              </View>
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
                {live && remote.present && !large.micOn && (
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
            setArea({
              x: layout.x,
              y: layout.y,
              width: layout.width,
              height: layout.height,
            })
          }
        >
          {!large.video && (
            <View style={[s.fill, s.center, compact && s.besidePreview]}>
              {!compact && height >= 640 && (
                <View style={s.avatarSpace}>
                  <VoiceRings
                    voice={large.voice}
                    size={104}
                    reach={32}
                    reduced={reduced}
                  />
                  <View style={s.avatar}>
                    {phase === "connecting" ? (
                      <ActivityIndicator color={mint} size="large" />
                    ) : (
                      <Portrait face={large} size={40} />
                    )}
                  </View>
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
        </View>
        {live &&
          (onStartSound ? (
            <Banner text={`Your browser has blocked the audio from ${peer}.`}>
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
            <View
              style={[s.dock, compact && s.dockWide, desktop && s.dockDesktop]}
            >
              <View style={s.controls}>
                {live && (
                  <>
                    <View style={desktop ? s.group : s.single}>
                      <Control
                        icon={mic.on ? "mic" : "mic-off"}
                        off={!mic.on}
                        caption={mic.on ? "Mute" : "Unmute"}
                        label={mic.on ? "Mute microphone" : "Unmute microphone"}
                        disabled={mic.busy}
                        onPress={onToggleMic}
                      />
                      {desktop && (has("mic") || has("speaker")) && (
                        <MenuArrow
                          label="Choose microphone and speakers"
                          open={!!menu}
                          onOpen={(anchor) =>
                            setMenu({
                              keys: ["mic", "speaker"],
                              title: "Audio",
                              anchor,
                            })
                          }
                        />
                      )}
                    </View>
                    <View style={desktop ? s.group : s.single}>
                      <Control
                        icon={camera.on ? "videocam" : "videocam-off"}
                        off={!camera.on}
                        caption="Camera"
                        label={camera.on ? "Turn camera off" : "Turn camera on"}
                        disabled={camera.busy}
                        onPress={onToggleCamera}
                      />
                      {desktop && has("camera") && (
                        <MenuArrow
                          label="Choose camera"
                          open={!!menu}
                          onOpen={(anchor) =>
                            setMenu({
                              keys: ["camera"],
                              title: "Camera",
                              anchor,
                            })
                          }
                        />
                      )}
                    </View>
                    {!desktop && !onlySystemAudio && (
                      <Control
                        icon={audioIcon}
                        selected={isSwitchedOutput(output)}
                        caption={audioCaption}
                        label={
                          output
                            ? `Audio output: ${output.name}`
                            : "Audio output"
                        }
                        disabled={!canChoose}
                        onPress={() =>
                          setMenu({
                            keys: ["speaker", "mic", "camera"],
                            title: has("camera") ? "Audio and camera" : "Audio",
                          })
                        }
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
                  onPress={() => setConfirming(true)}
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
      {menu && live && (
        <DeviceMenu
          title={menu.title}
          sections={sections.filter(({ key }) => menu.keys.includes(key))}
          note={
            headset
              ? "If this headset has a microphone, the call uses it."
              : undefined
          }
          anchor={desktop ? menu.anchor : undefined}
          onClose={() => setMenu(undefined)}
        />
      )}
      <Confirm
        visible={confirming && live}
        title="End for everyone?"
        body={`This will end the consultation for you and ${peer}, and they will not be able to rejoin. If you plan to come back, choose Leave instead.`}
        confirm="End for everyone"
        cancel="Keep talking"
        danger
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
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
  // Order: full-screen video, then the controls, then the small tile.
  overVideo: { zIndex: 1 },
  full: { ...StyleSheet.absoluteFill, zIndex: 0 },
  scrim: {
    zIndex: 1,
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 150,
  },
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
  // The rings reach 32 and must stay clear of the name.
  avatarSpace: { marginBottom: 34 },
  avatar: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: "#245358",
    borderColor: "#407176",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  initial: { fontWeight: "600", color: mint },
  title: {
    fontSize: 22,
    fontWeight: "600",
    textAlign: "center",
    color: "white",
    marginBottom: 6,
  },
  tile: {
    zIndex: 2,
    position: "absolute",
    top: 0,
    left: 0,
    backgroundColor: "#233F49",
    borderWidth: 1,
    borderColor: "#FFFFFF55",
    borderRadius: 18,
    overflow: "hidden",
  },
  // Far enough in to follow the tile's round corner.
  tileName: {
    maxWidth: "82%",
    position: "absolute",
    bottom: 8,
    left: 8,
    backgroundColor: "#071921D9",
    borderRadius: 12,
    paddingVertical: 3,
    paddingHorizontal: 8,
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
  },
  tileNameText: {
    color: "white",
    fontSize: 12,
    fontWeight: "600",
    flexShrink: 1,
  },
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
    marginTop: 8,
    marginBottom: 12,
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
    marginTop: 4,
  },
  dockDesktop: { maxWidth: 560 },
  single: { flex: 1, minWidth: 44, maxWidth: 84, flexDirection: "row" },
  group: { flexDirection: "row", width: 104 },
  arrow: {
    width: 44,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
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
  menu: {
    position: "absolute",
    width: 360,
    padding: 12,
    gap: 8,
    borderRadius: 20,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
  },
  sectionTitle: {
    color: theme.muted,
    fontSize: 13,
    fontWeight: "700",
    paddingHorizontal: 12,
    paddingBottom: 4,
  },
  item: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  itemOn: { backgroundColor: theme.mint },
  itemName: { flex: 1, color: theme.ink, fontSize: 15, fontWeight: "600" },
  note: { color: theme.muted, fontSize: 13, paddingHorizontal: 12 },
  sheetError: { color: theme.red, fontWeight: "600" },
});
