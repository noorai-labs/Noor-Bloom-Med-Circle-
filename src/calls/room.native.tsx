import React, { useEffect, useRef, useState } from "react";
import { AppState, Linking } from "react-native";
import {
  RNKeyProvider,
  RNE2EEManager,
  VideoTrack,
  registerGlobals,
} from "@livekit/react-native";
import { Room, Track, type Participant } from "livekit-client";
import type { CallRoomProps } from "../call-types";
import { startAudioRoute } from "./audio-route";
import { CallPresentation } from "./presentation";
import { holdScreen } from "./screen";
import {
  CallFailure,
  initialView,
  startCallSession,
  type CallEngine,
  type CallSession,
} from "./session";
registerGlobals();

function camera(participant: Participant | undefined, mirror: boolean) {
  const publication = participant?.getTrackPublication(Track.Source.Camera);
  if (!participant || !publication?.isEncrypted) return undefined;
  if (!publication.track || publication.isMuted) return undefined;
  return (
    <VideoTrack
      trackRef={{ participant, publication, source: Track.Source.Camera }}
      zOrder={participant.isLocal ? 1 : 0}
      mirror={mirror}
      style={{ height: "100%", width: "100%" }}
    />
  );
}

export default function NativeRoom({
  credentials,
  initialVideo,
  peerName,
  canEnd,
  check,
  onEndForEveryone,
  onExit,
}: CallRoomProps) {
  const callbacks = useRef({ check, onExit });
  useEffect(() => {
    callbacks.current = { check, onExit };
  }, [check, onExit]);
  const session = useRef<CallSession>(undefined);
  const [{ view, room }, setCall] = useState<{
    view: ReturnType<typeof initialView>;
    room?: Room;
  }>(() => ({ view: initialView(credentials.endsAt) }));

  useEffect(() => {
    function open(): CallEngine {
      let keyProvider: RNKeyProvider, room: Room;
      try {
        keyProvider = new RNKeyProvider({ sharedKey: true });
        room = new Room({
          encryption: { e2eeManager: new RNE2EEManager(keyProvider, true) },
          adaptiveStream: { pixelDensity: "screen" },
          dynacast: true,
        });
      } catch {
        throw new CallFailure(
          "encryption",
          "Encrypted calls are not available in this version of the app.",
        );
      }
      return {
        room,
        async connect() {
          await keyProvider.setSharedKey(credentials.sharedKey);
          await room.connect(credentials.serverUrl, credentials.token);
          await room.setE2EEEnabled(true);
        },
        release: () => keyProvider.dispose(),
      };
    }
    const call = startCallSession({
      credentials,
      initialVideo,
      open,
      holdScreen,
      startAudio: startAudioRoute,
      check: () => callbacks.current.check(),
      onChange: (view, room) => setCall({ view, room }),
      onExit: (exit) => callbacks.current.onExit(exit),
    });
    session.current = call;
    const lifecycle = AppState.addEventListener("change", (value) => {
      // "inactive" is only a system sheet or prompt on top.
      if (value !== "inactive") call.setBackground(value === "background");
    });
    return () => {
      lifecycle.remove();
      call.dispose();
    };
  }, [credentials, initialVideo]);

  const [remote] = room?.remoteParticipants.values() ?? [];
  return (
    <CallPresentation
      view={view}
      role={credentials.role}
      peerName={peerName}
      canEnd={canEnd}
      remoteVideo={camera(remote, false)}
      localVideo={camera(room?.localParticipant, view.facing !== "environment")}
      onToggleMic={() => session.current?.toggleMic()}
      onToggleCamera={() => session.current?.toggleCamera()}
      onDismissProblem={(kind) => session.current?.dismissProblem(kind)}
      onSwitchCamera={() => session.current?.switchCamera()}
      onSelectAudio={async (id) => session.current?.selectAudio(id)}
      onOpenSettings={() => void Linking.openSettings()}
      onLeave={() => session.current?.leave()}
      onEndForEveryone={() =>
        void session.current?.endForEveryone(onEndForEveryone)
      }
    />
  );
}
