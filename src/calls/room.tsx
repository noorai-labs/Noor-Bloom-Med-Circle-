import React, { useEffect, useRef, useState } from "react";
import {
  ExternalE2EEKeyProvider,
  isE2EESupported,
  Room,
  RoomEvent,
  Track,
  type Participant,
} from "livekit-client";
import type { CallExit, CallRoomProps } from "../call-types";
import { startAudioRoute } from "./audio-route";
import { CallPresentation } from "./presentation";
import { holdScreen } from "./screen";
import {
  CallFailure,
  encryptionLost,
  initialView,
  startCallSession,
  videoOptions,
  type CallEngine,
  type CallSession,
} from "./session";
import { createVoice } from "./voice";

function Media({ track, mirror }: { track: Track; mirror?: boolean }) {
  const ref = useRef<HTMLMediaElement>(null);
  useEffect(() => {
    const element = ref.current!;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  return track.kind === Track.Kind.Audio ? (
    <audio autoPlay ref={ref as React.RefObject<HTMLAudioElement>} />
  ) : (
    <video
      ref={ref as React.RefObject<HTMLVideoElement>}
      autoPlay
      playsInline
      muted
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        transform: mirror ? "scaleX(-1)" : undefined,
      }}
    />
  );
}

function camera(participant?: Participant, mirror?: boolean) {
  const pub = participant?.getTrackPublication(Track.Source.Camera);
  return pub?.isEncrypted && !pub.isMuted && pub.track ? (
    <Media track={pub.track} mirror={mirror} />
  ) : undefined;
}

export default function WebRoom({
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
  const [voices] = useState(() => ({
    you: createVoice(),
    peer: createVoice(),
  }));
  const [{ view, room }, setCall] = useState<{
    view: ReturnType<typeof initialView>;
    room?: Room;
  }>(() => ({ view: initialView(credentials.endsAt) }));

  useEffect(() => {
    function open(fail: (exit: CallExit) => void): CallEngine {
      if (
        !window.isSecureContext ||
        !window.Worker ||
        !window.crypto?.subtle ||
        !isE2EESupported()
      )
        throw new CallFailure(
          "encryption",
          "This browser cannot make encrypted calls. Use the latest Chrome, Edge, Safari or Firefox, or the MedBloom app.",
        );
      const failed = () => fail(encryptionLost());
      // Keep this classic worker identical to require.resolve("livekit-client/e2ee-worker").
      const worker = new Worker("/livekit-client.e2ee.worker.js");
      worker.addEventListener("error", failed);
      worker.addEventListener("messageerror", failed);
      const keyProvider = new ExternalE2EEKeyProvider();
      const room = new Room({
        ...videoOptions,
        encryption: { worker, keyProvider },
      });
      const ready = new Promise<void>((resolve) => {
        room.on(
          RoomEvent.ParticipantEncryptionStatusChanged,
          (enabled, participant) => {
            if (!enabled) failed();
            else if (participant === room.localParticipant) resolve();
          },
        );
      });
      return {
        room,
        async connect(credentials) {
          await keyProvider.setKey(credentials.sharedKey);
          await room.setE2EEEnabled(true);
          await room.connect(credentials.serverUrl, credentials.token);
          await ready;
        },
        release: () => worker.terminate(),
      };
    }
    const call = startCallSession({
      credentials,
      initialVideo,
      open,
      holdScreen,
      mediaDevices: navigator.mediaDevices,
      startAudio: startAudioRoute,
      check: () => callbacks.current.check(),
      onChange: (view, room) => setCall({ view, room }),
      onVoice(you, peer) {
        voices.you.hear(you);
        voices.peer.hear(peer);
      },
      onExit: (exit) => callbacks.current.onExit(exit),
    });
    session.current = call;
    // Switching tabs keeps the call. Closing or leaving the page releases it.
    const gone = () =>
      call.leave("The consultation closed with its page.", "page");
    window.addEventListener("pagehide", gone);
    return () => {
      window.removeEventListener("pagehide", gone);
      call.dispose();
    };
  }, [credentials, initialVideo, voices]);

  const remote = room?.remoteParticipants.values().next().value;
  const audio = remote?.getTrackPublication(Track.Source.Microphone);
  return (
    <>
      {audio?.isEncrypted && audio.track && <Media track={audio.track} />}
      <CallPresentation
        view={view}
        voices={voices}
        role={credentials.role}
        peerName={peerName}
        canEnd={canEnd}
        remoteVideo={camera(remote)}
        localVideo={camera(
          room?.localParticipant,
          view.facing !== "environment",
        )}
        onToggleMic={() => session.current?.toggleMic()}
        onToggleCamera={() => session.current?.toggleCamera()}
        onDismissProblem={(kind) => session.current?.dismissProblem(kind)}
        // Computers do not report a facing direction and have nothing to flip.
        onSwitchCamera={
          view.facing ? () => session.current?.switchCamera() : undefined
        }
        onSelectAudio={async (id) => session.current?.selectAudio(id)}
        onSelectDevice={async (kind, id) =>
          session.current?.selectDevice(kind, id)
        }
        onSwap={() => session.current?.swap()}
        onStartSound={
          room && !room.canPlaybackAudio
            ? () => void session.current?.startSound()
            : undefined
        }
        onLeave={() => session.current?.leave()}
        onEndForEveryone={() =>
          void session.current?.endForEveryone(onEndForEveryone)
        }
      />
    </>
  );
}
