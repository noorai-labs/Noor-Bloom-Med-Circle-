import React, { useEffect, useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { useIsFocused } from "expo-router";
import {
  RNKeyProvider,
  RNE2EEManager,
  VideoTrack,
  registerGlobals,
} from "@livekit/react-native";
import { Room, Track, type Participant } from "livekit-client";
import { setCallFloating } from "../call-floating";
import type { CallRoomProps } from "../call-types";
import { startAudioRoute } from "./audio-route";
import { keepCall } from "./background";
import { FloatingCall } from "./floating";
import { CallPresentation } from "./presentation";
import { holdScreen } from "./screen";
import {
  CallFailure,
  initialView,
  startCallSession,
  type CallEngine,
  type CallSession,
  type Place,
} from "./session";
import { hasTileVideo, TileVideo } from "./tile-video";
import { createVoice } from "./voice";
registerGlobals();

function camera(
  participant: Participant | undefined,
  {
    small = false,
    mirror,
    floating = false,
  }: { small?: boolean; mirror?: boolean; floating?: boolean },
) {
  const publication = participant?.getTrackPublication(Track.Source.Camera);
  if (!participant || !publication?.isEncrypted) return undefined;
  if (!publication.track || publication.isMuted) return undefined;
  if (small && hasTileVideo)
    return <TileVideo track={publication.track} mirror={mirror} />;
  return (
    <VideoTrack
      // Android only stacks a video when its view is created, so a swap needs a new view (not a new track).
      key={Platform.OS === "android" && small ? "small" : "large"}
      trackRef={{ participant, publication, source: Track.Source.Camera }}
      zOrder={small ? 1 : 0}
      mirror={mirror}
      // On Android this only stops LiveKit from holding back video while the app is not in front.
      iosPIP={
        floating
          ? { enabled: true, preferredSize: { width: 3, height: 4 } }
          : undefined
      }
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
  const background = useRef<ReturnType<typeof keepCall>>(undefined);
  const focused = useIsFocused();
  const [voices] = useState(() => ({
    you: createVoice(),
    peer: createVoice(),
  }));
  const [{ view, room }, setCall] = useState<{
    view: ReturnType<typeof initialView>;
    room?: Room;
  }>(() => ({ view: initialView(credentials.endsAt) }));
  const [place, setPlace] = useState<Place>("front");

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
      holdScreen() {
        const releaseScreen = holdScreen();
        const keeper = keepCall({
          place(next, kept) {
            setPlace(next);
            session.current?.setPlace(next, kept);
          },
          hangUp: () => session.current?.leave(),
          cameraFreed: () => session.current?.cameraFreed(),
          interrupted: (value) => session.current?.setInterrupted(value),
        });
        background.current = keeper;
        return () => {
          releaseScreen();
          keeper.stop();
        };
      },
      startAudio: startAudioRoute,
      check: () => callbacks.current.check(),
      onChange(view, room) {
        setCall({ view, room });
        background.current?.update(view);
      },
      onVoice(you, peer) {
        voices.you.hear(you);
        voices.peer.hear(peer);
      },
      onExit: (exit) => callbacks.current.onExit(exit),
    });
    session.current = call;
    return () => call.dispose();
  }, [credentials, initialVideo, voices]);
  // After the call has started, so a new call also learns it.
  useEffect(() => {
    background.current?.focus(focused);
  }, [focused, credentials, initialVideo]);
  useEffect(() => {
    setCallFloating(place === "floating");
    return () => setCallFloating(false);
  }, [place]);

  const [remote] = room?.remoteParticipants.values() ?? [];
  if (place === "floating")
    return (
      <FloatingCall
        video={camera(remote, { floating: true })}
        name={peerName}
        phase={view.phase}
      />
    );
  return (
    <CallPresentation
      view={view}
      voices={voices}
      role={credentials.role}
      peerName={peerName}
      canEnd={canEnd}
      // Out of sight, so nothing is downloaded.
      remoteVideo={
        place === "hidden" ? undefined : camera(remote, { small: view.swapped })
      }
      localVideo={camera(room?.localParticipant, {
        small: !view.swapped,
        mirror: view.facing !== "environment",
      })}
      onToggleMic={() => session.current?.toggleMic()}
      onToggleCamera={() => session.current?.toggleCamera()}
      onDismissProblem={(kind) => session.current?.dismissProblem(kind)}
      onSwitchCamera={() => session.current?.switchCamera()}
      onSelectAudio={async (id) => session.current?.selectAudio(id)}
      onSelectDevice={async (kind, id) =>
        session.current?.selectDevice(kind, id)
      }
      onSwap={() => session.current?.swap()}
      onOpenSettings={() => void Linking.openSettings()}
      onLeave={() => session.current?.leave()}
      onEndForEveryone={() =>
        void session.current?.endForEveryone(onEndForEveryone)
      }
    />
  );
}
