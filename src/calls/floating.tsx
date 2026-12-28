import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Portrait } from "./presentation";
import type { CallPhase } from "./session";

const notes: Partial<Record<CallPhase, string>> = {
  waitingForOther: "Waiting",
  reconnecting: "Reconnecting…",
  otherLeft: "Not in the call",
};
/** Everything in Android's small floating window. It cannot be touched, so it has no controls. */
export function FloatingCall({
  video,
  name,
  phase,
}: {
  video?: React.ReactNode;
  name: string;
  phase: CallPhase;
}) {
  return (
    <View style={s.window}>
      {video ? (
        <View style={StyleSheet.absoluteFill}>{video}</View>
      ) : (
        <View style={s.avatar}>
          <Portrait face={{ id: name ? "peer" : "you", name }} size={26} />
        </View>
      )}
      {notes[phase] && (
        <Text style={s.note} numberOfLines={1} maxFontSizeMultiplier={1}>
          {notes[phase]}
        </Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  window: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#102931",
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: "#245358",
    alignItems: "center",
    justifyContent: "center",
  },
  note: {
    color: "white",
    fontSize: 12,
    fontWeight: "600",
    backgroundColor: "#071921D9",
    borderRadius: 10,
    overflow: "hidden",
    paddingVertical: 3,
    paddingHorizontal: 8,
  },
});
