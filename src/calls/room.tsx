import React, { useEffect, useRef, useState } from "react";
import {
  ExternalE2EEKeyProvider,
  isE2EESupported,
  Room,
  RoomEvent,
  Track,
  type Participant,
  type TrackPublication,
} from "livekit-client";
import type { CallCredentials } from "../call-types";
import { Button } from "../components";
import { CallPresentation } from "./presentation";

function Media({ track, local }: { track: Track; local?: boolean }) {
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
        transform: local ? "scaleX(-1)" : undefined,
      }}
    />
  );
}

function camera(participant?: Participant) {
  const pub = participant?.getTrackPublication(Track.Source.Camera);
  return pub?.isEncrypted && !pub.isMuted && pub.track ? (
    <Media track={pub.track} local={participant?.isLocal} />
  ) : undefined;
}

export default function WebRoom({
  credentials,
  initialVideo,
  check,
  onExit,
}: {
  credentials: CallCredentials;
  initialVideo: boolean;
  check: () => Promise<void>;
  onExit: (message: string) => void;
}) {
  const callbacks = useRef({ check, onExit });
  useEffect(() => {
    callbacks.current = { check, onExit };
  }, [check, onExit]);
  const [room, setRoom] = useState<Room>();
  const [status, setStatus] = useState("Connecting securely…");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [, redraw] = useState(0);
  const leave = useRef(() => {});

  useEffect(() => {
    let closed = false;
    let worker: Worker | undefined;
    let engine: Room | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let timeout: ReturnType<typeof setTimeout>;
    const denied =
      "Call access expired or could not be confirmed. Refresh the appointment to rejoin.";
    function close(message?: string) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearTimeout(timeout);
      void engine?.disconnect().catch(() => {});
      worker?.terminate();
      if (message) callbacks.current.onExit(message);
    }
    leave.current = () => close("You left the consultation.");
    const background = () =>
      close("The consultation ended when you left the page.");
    const visibility = () => {
      if (document.hidden) background();
    };
    const failed = () =>
      close("Encryption could not be maintained. The consultation was closed.");
    const changed = () => {
      if (!closed) redraw((v) => v + 1);
    };
    function validate(pub: TrackPublication) {
      if (!pub.isEncrypted) failed();
      else changed();
    }
    async function heartbeat() {
      if (closed) return;
      try {
        await callbacks.current.check();
        if (!closed) timer = setTimeout(heartbeat, 15000);
      } catch {
        close(denied);
      }
    }

    async function start() {
      if (
        !window.isSecureContext ||
        !window.Worker ||
        !window.crypto?.subtle ||
        !isE2EESupported()
      )
        return close("Use an E2EE-compatible browser on HTTPS or localhost.");
      if (
        credentials.encryption !== "required" ||
        !credentials.sharedKey ||
        !Number.isFinite(credentials.endsAt) ||
        credentials.endsAt <= Date.now()
      )
        return close(denied);
      visibility();
      if (closed) return;
      await heartbeat();
      if (closed) return;
      // Keep this classic worker identical to require.resolve("livekit-client/e2ee-worker").
      worker = new Worker("/livekit-client.e2ee.worker.js");
      worker.addEventListener("error", failed);
      worker.addEventListener("messageerror", failed);
      const keyProvider = new ExternalE2EEKeyProvider();
      const session = new Room({ encryption: { worker, keyProvider } });
      engine = session;
      session
        .on(RoomEvent.EncryptionError, failed)
        .on(RoomEvent.Disconnected, () =>
          close(
            "The consultation disconnected. You can rejoin while the appointment is active.",
          ),
        )
        .on(RoomEvent.Reconnecting, () => setStatus("Reconnecting…"))
        .on(RoomEvent.Reconnected, () => {
          if (!session.isE2EEEnabled) failed();
          else setStatus("Encrypted consultation");
        })
        .on(RoomEvent.TrackPublished, validate)
        .on(RoomEvent.TrackSubscribed, (_, pub) => validate(pub))
        .on(RoomEvent.LocalTrackPublished, validate)
        .on(RoomEvent.TrackUnsubscribed, changed)
        .on(RoomEvent.LocalTrackUnpublished, changed)
        .on(RoomEvent.TrackMuted, changed)
        .on(RoomEvent.TrackUnmuted, changed)
        .on(RoomEvent.ParticipantConnected, changed)
        .on(RoomEvent.ParticipantDisconnected, changed)
        .on(RoomEvent.AudioPlaybackStatusChanged, changed);
      const ready = new Promise<void>((resolve) => {
        session.on(
          RoomEvent.ParticipantEncryptionStatusChanged,
          (enabled, participant) => {
            if (!enabled) failed();
            else if (participant === session.localParticipant) resolve();
          },
        );
      });
      timeout = setTimeout(failed, 30000);
      await keyProvider.setKey(credentials.sharedKey);
      if (closed) return;
      await session.setE2EEEnabled(true);
      if (closed) return;
      await session.connect(credentials.serverUrl, credentials.token);
      if (closed) return session.disconnect();
      await ready;
      clearTimeout(timeout);
      if (closed) return;
      if (Date.now() >= credentials.endsAt) return close(denied);
      if (!session.isE2EEEnabled) return failed();
      for (const participant of session.remoteParticipants.values())
        for (const pub of participant.trackPublications.values())
          if (!pub.isEncrypted) return failed();
      await session.localParticipant.setMicrophoneEnabled(true);
      if (!closed && initialVideo)
        await session.localParticipant.setCameraEnabled(true);
      if (closed) return session.disconnect();
      setRoom(session);
      setStatus("Encrypted consultation");
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", background);
    const expiry = setTimeout(
      () => close(denied),
      credentials.endsAt - Date.now(),
    );
    void Promise.resolve()
      .then(() => {
        if (!closed) return start();
      })
      .catch(() =>
        close(
          "Could not start the encrypted call. Check permissions and your connection, then retry.",
        ),
      );
    return () => {
      clearTimeout(expiry);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", background);
      close();
    };
  }, [credentials, initialVideo]);

  async function control(action: () => Promise<unknown>) {
    if (!room?.isE2EEEnabled) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch {
      setError("Check browser permissions and try again.");
    } finally {
      setBusy(false);
    }
  }
  const local = room?.localParticipant;
  const remote = room?.remoteParticipants.values().next().value;
  const audio = remote?.getTrackPublication(Track.Source.Microphone);
  return (
    <>
      {audio?.isEncrypted && audio.track && <Media track={audio.track} />}
      <CallPresentation
        status={status}
        connected={!!room}
        busy={busy}
        error={error}
        micOn={!!local?.isMicrophoneEnabled}
        cameraOn={!!local?.isCameraEnabled}
        remoteName={remote && (remote.name || "Participant")}
        remoteMicOn={remote?.isMicrophoneEnabled}
        remoteVideo={camera(remote)}
        localVideo={camera(local)}
        onToggleMic={() =>
          local &&
          void control(() =>
            local.setMicrophoneEnabled(!local.isMicrophoneEnabled),
          )
        }
        onToggleCamera={() =>
          local &&
          void control(() => local.setCameraEnabled(!local.isCameraEnabled))
        }
        onLeave={() => leave.current()}
        extraControls={
          room &&
          !room.canPlaybackAudio && (
            <Button
              title="Enable audio"
              onPress={() => void control(() => room.startAudio())}
            />
          )
        }
      />
    </>
  );
}
