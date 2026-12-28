import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

export type CallPresentationProps = {
  status: string;
  connected: boolean;
  busy: boolean;
  micOn: boolean;
  cameraOn: boolean;
  error?: string;
  remoteName?: string;
  remoteMicOn?: boolean;
  remoteVideo?: React.ReactNode;
  localVideo?: React.ReactNode;
  extraControls?: React.ReactNode;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onSpeaker?: () => void;
  onEarpiece?: () => void;
  onSwitchCamera?: () => void;
  onLeave: () => void;
};

const mint = "#96F3D4";
function Control({
  icon,
  label,
  caption,
  onPress,
  disabled,
  off,
  danger,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  caption?: string;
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
        s.center,
        { opacity: disabled ? 0.55 : pressed ? 0.72 : 1 },
      ]}
    >
      <View style={[s.circle, off && s.off, danger && s.danger]}>
        <Ionicons name={icon} color={off ? "#102B32" : "white"} size={23} />
      </View>
      {caption && <Text style={s.caption}>{caption}</Text>}
    </Pressable>
  );
}

export function CallPresentation({
  status,
  connected,
  busy,
  micOn,
  cameraOn,
  error,
  remoteName,
  remoteMicOn,
  remoteVideo,
  localVideo,
  extraControls,
  onToggleMic,
  onToggleCamera,
  onSpeaker,
  onEarpiece,
  onSwitchCamera,
  onLeave,
}: CallPresentationProps) {
  const { height, width } = useWindowDimensions();
  const compact = height < 500;
  const previewWidth = compact ? 84 : Math.min(160, width * 0.28);
  const pending = !connected || /reconnect/i.test(status);
  return (
    <LinearGradient colors={["#163E43", "#102931", "#091920"]} style={s.fill}>
      <StatusBar style="light" />
      {remoteVideo && (
        <View style={StyleSheet.absoluteFill}>{remoteVideo}</View>
      )}
      <SafeAreaView style={s.fill}>
        <View style={s.header}>
          <View style={s.badge} accessibilityLiveRegion="polite">
            {pending ? (
              <ActivityIndicator color={mint} />
            ) : (
              <Ionicons name="lock-closed" color={mint} size={15} />
            )}
            <Text style={s.status}>{status}</Text>
          </View>
        </View>
        <View style={s.fill}>
          {!remoteVideo && (
            <View
              style={[
                s.fill,
                s.center,
                connected &&
                  (compact
                    ? { paddingRight: 104 }
                    : { paddingBottom: previewWidth / 0.76 }),
              ]}
            >
              {!compact && height >= 680 && (
                <View style={s.avatar}>
                  {remoteName ? (
                    <Text style={s.initial}>
                      {Array.from(remoteName.trim())[0]?.toUpperCase()}
                    </Text>
                  ) : (
                    <Ionicons name="people-outline" size={42} color={mint} />
                  )}
                </View>
              )}
              <Text style={s.name} numberOfLines={2}>
                {remoteName ||
                  (connected
                    ? "Waiting for the other participant…"
                    : "Joining consultation")}
              </Text>
              <Text style={s.detail}>
                {remoteName
                  ? "Camera off"
                  : "Private consultation · No recording"}
              </Text>
            </View>
          )}
          {connected && (
            <View
              style={[
                s.preview,
                {
                  width: previewWidth,
                  maxHeight: "100%",
                },
              ]}
            >
              {localVideo || (
                <Ionicons
                  name="videocam-off-outline"
                  color="#C2D6D9"
                  size={24}
                />
              )}
              {cameraOn && onSwitchCamera && (
                <View style={s.flip}>
                  <Control
                    icon="camera-reverse-outline"
                    label="Switch camera"
                    disabled={busy}
                    onPress={onSwitchCamera}
                  />
                </View>
              )}
              <View style={s.you}>
                {!micOn && <Ionicons name="mic-off" size={14} color="white" />}
                <Text style={s.white}>You</Text>
              </View>
            </View>
          )}
        </View>
        {remoteName && (
          <View style={s.identity}>
            {remoteMicOn !== undefined && (
              <Ionicons
                name={remoteMicOn ? "mic" : "mic-off"}
                color={mint}
                size={16}
                accessibilityLabel={
                  remoteMicOn ? "Microphone on" : "Microphone muted"
                }
              />
            )}
            <Text style={[s.white, { flexShrink: 1 }]} numberOfLines={1}>
              {remoteName}
            </Text>
          </View>
        )}
        {!!error && (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={s.error}
          >
            {error}
          </Text>
        )}
        <View style={s.dock}>
          {connected && (
            <>
              <Control
                icon={micOn ? "mic" : "mic-off"}
                off={!micOn}
                caption={micOn ? "Mute" : "Unmute"}
                label={micOn ? "Mute microphone" : "Unmute microphone"}
                disabled={busy}
                onPress={onToggleMic}
              />
              <Control
                icon={cameraOn ? "videocam" : "videocam-off"}
                off={!cameraOn}
                caption={cameraOn ? "Stop video" : "Video"}
                label={cameraOn ? "Turn camera off" : "Turn camera on"}
                disabled={busy}
                onPress={onToggleCamera}
              />
              {onSpeaker && (
                <Control
                  icon="volume-high"
                  caption="Speaker"
                  label="Use speaker"
                  disabled={busy}
                  onPress={onSpeaker}
                />
              )}
              {onEarpiece && (
                <Control
                  icon="ear-outline"
                  caption="Default"
                  label="Use earpiece / default audio"
                  disabled={busy}
                  onPress={onEarpiece}
                />
              )}
              {extraControls}
            </>
          )}
          <Control
            icon="call"
            caption="Leave"
            label="Leave consultation"
            danger
            onPress={onLeave}
          />
        </View>
      </SafeAreaView>
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: "center", justifyContent: "center" },
  header: { alignItems: "center", padding: 10 },
  badge: {
    backgroundColor: "#081D24ED",
    paddingVertical: 9,
    paddingHorizontal: 15,
    borderRadius: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  status: { color: mint, fontWeight: "600", flexShrink: 1 },
  avatar: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: "#245358",
    borderColor: "#407176",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 20,
  },
  initial: { fontSize: 42, fontWeight: "600", color: mint },
  name: {
    fontSize: 22,
    fontWeight: "600",
    textAlign: "center",
    color: "white",
    paddingHorizontal: 24,
  },
  detail: { color: "#BDD1D5", marginTop: 8, textAlign: "center" },
  preview: {
    position: "absolute",
    right: 16,
    bottom: 8,
    aspectRatio: 0.76,
    backgroundColor: "#233F49",
    borderWidth: 1,
    borderColor: "#FFFFFF55",
    borderRadius: 20,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  flip: { position: "absolute", top: 4, right: 4 },
  you: {
    position: "absolute",
    bottom: 6,
    left: 6,
    backgroundColor: "#071921D9",
    borderRadius: 14,
    paddingVertical: 4,
    paddingHorizontal: 9,
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
  },
  white: { color: "white", fontWeight: "600" },
  identity: {
    alignSelf: "flex-start",
    marginHorizontal: 16,
    backgroundColor: "#081D24DE",
    padding: 9,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  error: {
    marginHorizontal: 12,
    padding: 10,
    borderRadius: 12,
    color: "white",
    backgroundColor: "#822F40",
    textAlign: "center",
  },
  dock: {
    alignSelf: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-evenly",
    width: "96%",
    maxWidth: 470,
    paddingVertical: 12,
    marginVertical: 8,
    backgroundColor: "#081920F5",
    borderRadius: 28,
    gap: 4,
  },
  circle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#28414B",
    alignItems: "center",
    justifyContent: "center",
  },
  off: { backgroundColor: "#ECF6F4" },
  danger: { backgroundColor: "#DB374F", transform: [{ rotate: "135deg" }] },
  caption: { color: "white", fontSize: 11, fontWeight: "500", marginTop: 5 },
});
