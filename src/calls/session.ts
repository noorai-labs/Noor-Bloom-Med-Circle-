import {
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  RoomEvent,
  Track,
  TrackEvent,
  VideoPresets,
  VideoQuality,
  type LocalVideoTrack,
  type Participant,
  type RemoteParticipant,
  type Room,
  type RoomOptions,
  type TrackPublication,
} from "livekit-client";
import type {
  CallCredentials,
  CallExit,
  CallExitCode,
  CallRoomProps,
} from "../call-types";
import { refusal, watchCallAccess } from "./access";
import type { AudioRoute, AudioRouteState } from "./audio-route";

export type CallPhase =
  | "connecting"
  | "waitingForOther"
  | "inConsultation"
  | "reconnecting"
  | "otherLeft"
  | "ended"
  | "left"
  | "failed";
export type CallState = {
  phase: CallPhase;
  met: boolean;
  startedAt: number | null;
  /** Your own video is the large one. */
  swapped: boolean;
};
export type CallEvent =
  | { type: "connected" | "reconnected"; present: boolean; at: number }
  | { type: "joined"; at: number }
  | { type: "departed" }
  | { type: "reconnecting" }
  | { type: "swap" }
  | { type: "started"; at: number }
  | { type: "exit"; kind: CallExit["kind"] };

const finalPhase: Record<CallExit["kind"], CallPhase> = {
  left: "left",
  lost: "left",
  ended: "ended",
  expired: "ended",
  revoked: "ended",
  failed: "failed",
  encryption: "failed",
};
export const isOver = (phase: CallPhase) =>
  phase === "ended" || phase === "left" || phase === "failed";

/** Two people, or the last picture of them while the network returns. */
const inPair = (phase: CallPhase) =>
  phase === "inConsultation" || phase === "reconnecting";

/** The live states in docs/design/consultation-lifecycle.md. A finished call never comes back. */
export function transition(state: CallState, event: CallEvent): CallState {
  if (isOver(state.phase)) return state;
  const next = move(state, event);
  return next.swapped && !inPair(next.phase)
    ? { ...next, swapped: false }
    : next;
}
function move(state: CallState, event: CallEvent): CallState {
  const together = (at: number): CallState => ({
    ...state,
    phase: "inConsultation",
    met: true,
    startedAt: state.startedAt ?? at,
  });
  switch (event.type) {
    case "connected":
    case "reconnected":
      return event.present
        ? together(event.at)
        : { ...state, phase: state.met ? "otherLeft" : "waitingForOther" };
    case "joined":
      return state.phase === "waitingForOther" || state.phase === "otherLeft"
        ? together(event.at)
        : state;
    case "departed":
      return state.phase === "inConsultation"
        ? { ...state, phase: "otherLeft" }
        : state;
    case "reconnecting":
      return state.phase === "connecting"
        ? state
        : { ...state, phase: "reconnecting" };
    case "swap":
      return state.phase === "inConsultation"
        ? { ...state, swapped: !state.swapped }
        : state;
    case "started":
      return { ...state, startedAt: event.at };
    case "exit":
      return { ...state, phase: finalPhase[event.kind] };
  }
}

export const clockTime = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** What a disconnect means. The room is also deleted when access ends, so `ended` still needs the server's reason. */
export function exitForDisconnect(
  reason: DisconnectReason | undefined,
  { connected, endsAt }: { connected: boolean; endsAt: number },
): CallExit {
  switch (reason) {
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED:
      return {
        kind: "ended",
        message: "The consultation has ended.",
        code: "room",
      };
    case DisconnectReason.PARTICIPANT_REMOVED:
      return {
        kind: "revoked",
        message:
          "You have been removed from this consultation. Please check your appointment details.",
        code: "removed",
      };
    case DisconnectReason.DUPLICATE_IDENTITY:
      return {
        kind: "left",
        message:
          "You joined this consultation from another device or tab, so it closed here.",
        replaced: true,
      };
    default:
      return connected
        ? {
            kind: "lost",
            message: `The connection was lost. You can rejoin until ${clockTime(endsAt)}.`,
            code: "network",
          }
        : {
            kind: "failed",
            message:
              "Could not connect to the consultation. Check your internet connection and try again.",
            code: "connect",
          };
  }
}

export type MediaProblem = "denied" | "missing" | "busy" | "failed";
export function mediaProblem(error: unknown): MediaProblem {
  switch ((error as { name?: string } | null)?.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError": // What Android and iOS WebRTC report for a refused permission.
      return "denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "missing";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "busy";
    default:
      return "failed";
  }
}

export class CallFailure extends Error {
  constructor(
    public kind: CallExit["kind"],
    message: string,
  ) {
    super(message);
  }
}
export const encryptionLost = (): CallExit => ({
  kind: "encryption",
  message:
    "The call was closed because it could not be kept encrypted. Please join again.",
  code: "track",
});

export type Quality = "good" | "poor" | "lost" | "unknown";
const quality = (participant?: Participant): Quality => {
  switch (participant?.connectionQuality) {
    case ConnectionQuality.Excellent:
    case ConnectionQuality.Good:
      return "good";
    case ConnectionQuality.Poor:
      return "poor";
    case ConnectionQuality.Lost:
      return "lost";
    default:
      return "unknown";
  }
};
type Kind = "mic" | "camera";
/** On screen, in the small floating window over other apps, or out of sight. */
export type Place = "front" | "floating" | "hidden";
export type DeviceView = {
  on: boolean;
  busy: boolean;
  problem: MediaProblem | null;
};
export type MediaChoice = {
  /** Real devices only: empty until the browser may name them, and on phones. */
  options: { id: string; name: string }[];
  activeId: string | null;
};
export type CallView = {
  phase: CallPhase;
  startedAt: number | null;
  endsAt: number;
  mic: DeviceView;
  camera: DeviceView;
  /** Undefined when the device does not say which way the camera faces. */
  facing?: string;
  quality: Quality;
  remote: {
    present: boolean;
    micOn: boolean;
    cameraOn: boolean;
    quality: Quality;
    /** They pressed leave, rather than losing their connection. */
    leftOnPurpose: boolean;
  };
  audio: AudioRouteState;
  devices: Record<Kind, MediaChoice>;
  swapped: boolean;
  notice: string;
  ending: boolean;
};
const inputs = { mic: "audioinput", camera: "videoinput" } as const;
const noAudio: AudioRouteState = {
  outputs: [],
  activeId: null,
  canSelect: false,
};
export const initialView = (endsAt: number): CallView => ({
  phase: "connecting",
  startedAt: null,
  endsAt,
  mic: { on: false, busy: false, problem: null },
  camera: { on: false, busy: false, problem: null },
  quality: "unknown",
  remote: {
    present: false,
    micOn: false,
    cameraOn: false,
    quality: "unknown",
    leftOnPurpose: false,
  },
  audio: noAudio,
  devices: {
    mic: { options: [], activeId: null },
    camera: { options: [], activeId: null },
  },
  swapped: false,
  notice: "",
  ending: false,
});

/**
 * Up to 1080p at 30 fps. The sizes are wishes, so a lesser camera still works, and LiveKit
 * picks the bitrate from what the camera really gives. A view gets only the size it can show.
 */
export const videoOptions = {
  videoCaptureDefaults: { resolution: VideoPresets.h1080.resolution },
  // A weak phone or network loses sharpness first, not movement.
  publishDefaults: { degradationPreference: "maintain-framerate" },
  adaptiveStream: { pixelDensity: "screen" },
  dynacast: true,
} satisfies RoomOptions;
const isFullHd = (track: LocalVideoTrack) => {
  const { width = 0, height = 0 } = track.mediaStreamTrack.getSettings();
  return Math.min(width, height) > 720;
};
/** The smaller copies. With 720 among them, a 720p camera would send the same picture twice. */
const smallerLayers = (track: LocalVideoTrack) =>
  isFullHd(track)
    ? [VideoPresets.h360, VideoPresets.h720]
    : [VideoPresets.h180, VideoPresets.h360];

export type CallEngine = {
  room: Room;
  /** Resolves only once the room is joined with encryption on. Called again, with new credentials, after a lost connection. */
  connect: (credentials: CallCredentials) => Promise<void>;
  release: () => void;
};
type SessionOptions = {
  credentials: CallCredentials;
  initialVideo: boolean;
  open: (fail: (exit: CallExit) => void) => CallEngine;
  holdScreen: () => () => void;
  /** Browsers only. On a phone the microphone follows the audio route. */
  mediaDevices?: Pick<MediaDevices, "enumerateDevices">;
  startAudio: (options: { video: boolean; room: Room }) => Promise<AudioRoute>;
  check: CallRoomProps["check"];
  onChange: (view: CallView, room?: Room) => void;
  /** How strongly each person is speaking, 0 to 1. Kept out of the view, which would render on every change. */
  onVoice: (you: number, peer: number) => void;
  onExit: (exit: CallExit) => void;
};
export type CallSession = ReturnType<typeof startCallSession>;

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function within(ms: number, work: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout>;
  await Promise.race([
    work.catch(() => {}),
    new Promise((done) => (timer = setTimeout(done, ms))),
  ]).finally(() => clearTimeout(timer));
}
// Stopping the last call's audio after a quick rejoin would silence the new one, so the next call waits for it.
let releasing: Promise<unknown> = Promise.resolve();

/** Runs one call: connect with encryption, then microphone, then camera, and one clean exit. */
export function startCallSession({
  credentials,
  initialVideo,
  open,
  holdScreen,
  mediaDevices,
  startAudio,
  check,
  onChange,
  onVoice,
  onExit,
}: SessionOptions) {
  const { endsAt } = credentials;
  let state: CallState = {
    phase: "connecting",
    met: false,
    startedAt: credentials.startedAt ?? null,
    swapped: false,
  };
  let closed = false,
    disposed = false,
    connected = false,
    recovering = false,
    place: Place = "front",
    kept = false,
    interrupted = false,
    cameraTaken = false,
    ending = false,
    leftOnPurpose = false,
    notice = "";
  let engine: CallEngine | undefined,
    audio: AudioRoute | undefined,
    startingAudio: Promise<void> | undefined,
    stopChecks = () => {},
    retryNow = () => {},
    unsubscribeAudio = () => {};
  let connectTimer: ReturnType<typeof setTimeout> | undefined,
    noticeTimer: ReturnType<typeof setTimeout> | undefined,
    strainTimer: ReturnType<typeof setTimeout> | undefined;
  const wanted = { mic: true, camera: initialVideo };
  const paused = new Set<Kind>();
  /** The camera is never on where its owner cannot see that it is. */
  const allowed = (kind: Kind) =>
    kind === "mic"
      ? !interrupted && (place === "front" || kept)
      : !cameraTaken && (place === "front" || (place === "floating" && kept));
  const devices: Record<Kind, Omit<DeviceView, "on">> = {
    mic: { busy: false, problem: null },
    camera: { busy: false, problem: null },
  };
  const lists: Record<Kind, MediaChoice["options"]> = { mic: [], camera: [] };
  const chosen: Partial<Record<Kind, { id: string; name: string }>> = {};
  const queues: Record<Kind, Promise<void>> = {
    mic: Promise.resolve(),
    camera: Promise.resolve(),
  };

  const other = (): RemoteParticipant | undefined =>
    engine?.room.remoteParticipants.values().next().value;
  function isOn(kind: Kind) {
    const local = engine?.room.localParticipant;
    return !!(kind === "mic"
      ? local?.isMicrophoneEnabled
      : local?.isCameraEnabled);
  }
  /** While the connection is coming back nothing is sent, so this is what will be. */
  const shown = (kind: Kind) =>
    recovering ? wanted[kind] && allowed(kind) : isOn(kind);
  const cameraTrack = () =>
    engine?.room.localParticipant.getTrackPublication(Track.Source.Camera)
      ?.videoTrack;
  const track = (kind: Kind) =>
    engine?.room.localParticipant.getTrackPublication(
      kind === "mic" ? Track.Source.Microphone : Track.Source.Camera,
    )?.track?.mediaStreamTrack;
  /** What is really in use, or what will be used once it is turned on. */
  function activeId(kind: Kind) {
    const id = isOn(kind)
      ? track(kind)?.getSettings().deviceId
      : engine?.room.getActiveDevice(inputs[kind]);
    return lists[kind].find((device) => device.id === id)?.id ?? null;
  }
  const choice = (kind: Kind): MediaChoice => ({
    options: lists[kind],
    activeId: activeId(kind),
  });
  function view(): CallView {
    const remote = other();
    return {
      phase: state.phase,
      startedAt: state.startedAt,
      endsAt,
      mic: { on: shown("mic"), ...devices.mic },
      camera: { on: shown("camera"), ...devices.camera },
      facing: cameraTrack()?.mediaStreamTrack.getSettings().facingMode,
      quality: quality(engine?.room.localParticipant),
      remote: {
        present: !!remote,
        micOn: !!remote?.isMicrophoneEnabled,
        cameraOn: !!remote?.isCameraEnabled,
        quality: quality(remote),
        leftOnPurpose,
      },
      audio: audio?.state() ?? noAudio,
      devices: { mic: choice("mic"), camera: choice("camera") },
      swapped: state.swapped,
      notice,
      ending,
    };
  }
  /** Silent while muted, gone, reconnecting or off screen, even if the last report from the server says otherwise. */
  function hear() {
    const heard =
      !closed &&
      connected &&
      place === "front" &&
      state.phase !== "reconnecting";
    const strength = (person?: Participant) =>
      heard && person?.isMicrophoneEnabled && person.isSpeaking
        ? Math.min(1, Math.max(0.35, Math.sqrt(person.audioLevel)))
        : 0;
    onVoice(strength(engine?.room.localParticipant), strength(other()));
  }
  /** The small tile and the floating window never need the 1080p copy. */
  function limitVideo() {
    const camera = other()?.getTrackPublication(Track.Source.Camera);
    if (camera?.track)
      camera.setVideoQuality(
        state.swapped || place !== "front"
          ? VideoQuality.MEDIUM
          : VideoQuality.HIGH,
      );
  }
  const emit = () => {
    hear();
    limitVideo();
    if (!disposed) onChange(view(), connected ? engine?.room : undefined);
  };
  function dispatch(event: CallEvent) {
    state = transition(state, event);
    emit();
  }
  function say(message: string) {
    if (closed) return;
    clearTimeout(noticeTimer);
    notice = message;
    if (message) noticeTimer = setTimeout(() => say(""), 6000);
    emit();
  }

  const releaseScreen = holdScreen();
  function stopTracks() {
    engine?.room.localParticipant.trackPublications.forEach((publication) =>
      publication.track?.stop(),
    );
  }
  function close() {
    closed = true;
    hear();
    releaseScreen();
    stopChecks();
    retryNow();
    clearTimeout(connectTimer);
    clearTimeout(noticeTimer);
    clearTimeout(strainTimer);
    unsubscribeAudio();
    stopTracks();
    const current = engine;
    releasing = within(
      8000,
      (async () => {
        if (current) await within(3000, current.room.disconnect());
        await startingAudio;
        await audio?.stop().catch(() => {});
        current?.room.removeAllListeners();
        current?.release();
      })(),
    );
  }
  function finish(exit: CallExit) {
    if (closed) return;
    credentials.closing?.(`${exit.kind}.${exit.code ?? "refused"}`);
    close();
    dispatch({ type: "exit", kind: exit.kind });
    if (!disposed) onExit(exit);
  }

  async function disconnected(reason?: DisconnectReason) {
    if (closed) return;
    const exit = exitForDisconnect(reason, { connected, endsAt });
    // The next try is already planned.
    if (recovering && exit.kind === "failed") return;
    if (ending && exit.kind === "ended") return endedByMe();
    if (exit.kind === "lost" && credentials.renew)
      return recover(credentials.renew);
    if (exit.kind === "ended" || exit.kind === "revoked") {
      dispatch({ type: "exit", kind: exit.kind });
      const answer = { exit };
      await within(
        4000,
        Promise.resolve()
          .then(check)
          .catch((error) => {
            answer.exit = refusal(error) ?? exit;
          }),
      );
      return finish(
        answer.exit.kind === "ended"
          ? {
              ...answer.exit,
              message:
                credentials.role === "Patient"
                  ? "The doctor ended the consultation."
                  : "The consultation was ended for everyone.",
            }
          : answer.exit,
      );
    }
    finish(exit);
  }
  const endedByMe = () =>
    finish({
      kind: "ended",
      message: "You ended the consultation for everyone.",
      code: "button",
    });
  /** Joins the room and trusts it only when everything in it is encrypted. False when that closed the call. */
  async function enter(using: CallCredentials) {
    const { room, connect } = engine!;
    await connect(using);
    if (closed) return false;
    const published = [...room.remoteParticipants.values()].flatMap(
      (person) => [...person.trackPublications.values()],
    );
    if (room.isE2EEEnabled && published.every((item) => item.isEncrypted))
      return true;
    finish(encryptionLost());
    return false;
  }
  /** LiveKit gave up, which it does after about a minute. Keeps trying until the person leaves, the server refuses or the time is over. */
  async function recover(renew: () => Promise<CallCredentials>) {
    connected = false;
    recovering = true;
    dispatch({ type: "reconnecting" });
    for (let wait = 1000; ; wait = Math.min(wait * 2, 15000)) {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, wait);
        retryNow = () => {
          clearTimeout(timer);
          done();
        };
      });
      if (closed) return;
      try {
        // Before joining: a doctor's join would open a call again that was ended meanwhile.
        await check();
      } catch (error) {
        const refused = refusal(error);
        if (refused) return finish(refused);
        continue;
      }
      if (closed) return;
      try {
        const fresh = await renew();
        if (closed || !(await enter(fresh))) return;
        if (engine!.room.state !== ConnectionState.Connected) continue;
      } catch {
        if (closed) return;
        continue;
      }
      recovering = false;
      connected = true;
      dispatch({ type: "reconnected", present: !!other(), at: Date.now() });
      void sync("mic");
      void sync("camera");
      return;
    }
  }

  function listen(room: Room) {
    const encryptionFailed = () => finish(encryptionLost());
    const validate = (publication: TrackPublication) => {
      if (closed) return;
      if (!publication.isEncrypted) encryptionFailed();
      else emit();
    };
    const changed = () => {
      if (!closed) emit();
    };
    const dropped = () => {
      if (!closed) dispatch({ type: "reconnecting" });
    };
    room
      .on(RoomEvent.EncryptionError, encryptionFailed)
      .on(RoomEvent.TrackPublished, validate)
      .on(RoomEvent.TrackSubscribed, (_, publication, person) => {
        // Someone who joins during a phone call must not talk over it.
        if (interrupted) person.setVolume(0);
        validate(publication);
      })
      .on(RoomEvent.LocalTrackPublished, (publication) => {
        validate(publication);
        // The first permission is what lets the browser name its devices.
        void listDevices();
      })
      .on(RoomEvent.MediaDevicesChanged, () => void listDevices())
      .on(RoomEvent.ActiveDeviceChanged, changed)
      .on(RoomEvent.Disconnected, (reason) => void disconnected(reason))
      .on(RoomEvent.Reconnecting, dropped)
      .on(RoomEvent.SignalReconnecting, dropped)
      .on(RoomEvent.Reconnected, () => {
        if (closed || !connected) return;
        if (!room.isE2EEEnabled) return encryptionFailed();
        dispatch({ type: "reconnected", present: !!other(), at: Date.now() });
      })
      .on(RoomEvent.ParticipantConnected, () => {
        if (!closed) dispatch({ type: "joined", at: Date.now() });
      })
      .on(RoomEvent.ParticipantDisconnected, (_, reason) => {
        if (closed) return;
        leftOnPurpose =
          reason === DisconnectReason.CLIENT_INITIATED ||
          reason === DisconnectReason.PARTICIPANT_REMOVED;
        dispatch({ type: "departed" });
      })
      .on(RoomEvent.ActiveSpeakersChanged, hear)
      .on(RoomEvent.TrackUnsubscribed, changed)
      .on(RoomEvent.LocalTrackUnpublished, changed)
      .on(RoomEvent.TrackMuted, changed)
      .on(RoomEvent.TrackUnmuted, changed)
      .on(RoomEvent.ConnectionQualityChanged, changed)
      .on(RoomEvent.AudioPlaybackStatusChanged, changed);
  }

  const captureLess = () => {
    engine!.room.options.videoCaptureDefaults!.resolution =
      VideoPresets.h720.resolution;
  };
  async function startCamera(room: Room) {
    const local = room.localParticipant;
    const open = async () =>
      (await local.createTracks({ video: true }))[0] as LocalVideoTrack;
    const track = await open().catch((error) => {
      // Some cameras cannot run at 1080p although they offer it.
      if (closed || !["busy", "failed"].includes(mediaProblem(error)))
        throw error;
      captureLess();
      return open();
    });
    if (closed) return track.stop();
    // The other camera may be a lesser one. LiveKit reads this right after a restart.
    track.on(TrackEvent.Restarted, () => {
      if (track.publishOptions)
        track.publishOptions.videoSimulcastLayers = smallerLayers(track);
    });
    try {
      await local.publishTrack(track, {
        videoSimulcastLayers: smallerLayers(track),
      });
    } catch (error) {
      track.stop();
      throw error;
    }
  }
  /** WebRTC adapts by itself. If 1080p stays too much for 15 seconds, capture 720p for the rest of the call. */
  function watchStrain(strained = 0) {
    strainTimer = setTimeout(async () => {
      const track = isOn("camera") ? cameraTrack() : undefined;
      const layers =
        track && isFullHd(track)
          ? await track.getSenderStats().catch(() => [])
          : [];
      if (closed) return;
      // Layers that nobody watches report no frames. A slow network is not the phone's fault.
      const top = layers.find((layer) => layer.framesPerSecond);
      const slow =
        top?.qualityLimitationReason === "cpu" ||
        (top?.qualityLimitationReason !== "bandwidth" &&
          (top?.framesPerSecond ?? 30) < 12);
      if (!slow || strained < 2) return watchStrain(slow ? strained + 1 : 0);
      captureLess();
      queues.camera = queues.camera.then(async () => {
        const current = cameraTrack();
        // Turning it off and on again would bring 1080p back, so keep watching.
        if (closed || !current || !isOn("camera"))
          return closed ? undefined : watchStrain();
        const { deviceId, facingMode } = current.constraints;
        try {
          await current.restartTrack({
            deviceId,
            facingMode: facingMode as "user" | "environment" | undefined,
            resolution: VideoPresets.h720.resolution,
          });
        } catch (error) {
          await giveUp("camera", error);
        }
        if (closed) stopTracks();
        else emit();
      });
    }, 5000);
  }

  /** Brings one device in line with what the person wants and whether the app is in front. Never ends the call. */
  function sync(kind: Kind, settle = 0) {
    return (queues[kind] = queues[kind].then(async () => {
      if (settle) await delay(settle);
      const on = wanted[kind] && allowed(kind);
      if (closed || !connected || !engine || on === isOn(kind)) return;
      const local = engine.room.localParticipant,
        device = devices[kind];
      device.busy = true;
      emit();
      try {
        await (kind === "mic"
          ? local.setMicrophoneEnabled(on)
          : on && !cameraTrack()
            ? startCamera(engine.room)
            : local.setCameraEnabled(on));
        if (on) device.problem = null;
        else if (wanted[kind] && place !== "front") paused.add(kind);
      } catch (error) {
        if (!connected) {
          // The connection went away meanwhile. It is tried again once that is back.
        } else if (on) {
          wanted[kind] = false;
          device.problem = mediaProblem(error);
        } else
          say(
            `Could not turn off your ${kind === "mic" ? "microphone" : "camera"}. Leave the call if you need it off now.`,
          );
      }
      device.busy = false;
      // Leaving while a permission prompt was open must not leave the device running.
      if (closed) stopTracks();
      else emit();
    }));
  }
  /** The device is gone for good: carry on without it and say why. */
  async function giveUp(kind: Kind, error: unknown) {
    wanted[kind] = false;
    devices[kind].problem = mediaProblem(error);
    const local = engine!.room.localParticipant;
    await (
      kind === "mic"
        ? local.setMicrophoneEnabled(false)
        : local.setCameraEnabled(false)
    ).catch(() => {});
  }
  /** Moves to another microphone or camera. One that is off stays off. */
  async function moveTo(kind: Kind, id: string) {
    const { room } = engine!;
    const moved = await room.switchActiveDevice(inputs[kind], id);
    if (closed) return;
    const publication = room.localParticipant.getTrackPublication(
      kind === "mic" ? Track.Source.Microphone : Track.Source.Camera,
    );
    if (!room.isE2EEEnabled || (publication && !publication.isEncrypted))
      return finish(encryptionLost());
    if (!moved || activeId(kind) !== id)
      throw new Error("The device did not change.");
  }
  function pick(kind: Kind, id: string) {
    const task = queues[kind].then(async () => {
      const device = lists[kind].find((item) => item.id === id);
      if (closed || !connected || !device)
        throw new Error("That device is not available.");
      const before = activeId(kind);
      if (before === id) return;
      devices[kind].busy = true;
      emit();
      try {
        await moveTo(kind, id);
        chosen[kind] = device;
        devices[kind].problem = null;
      } catch (error) {
        // The first device was already released, so it has to be started again.
        if (before && !closed)
          await moveTo(kind, before).catch((lost) => giveUp(kind, lost));
        throw error;
      } finally {
        devices[kind].busy = false;
        if (closed) stopTracks();
        else emit();
      }
    });
    queues[kind] = task.catch(() => {});
    return task;
  }
  async function listDevices() {
    const all = await mediaDevices?.enumerateDevices().catch(() => undefined);
    if (!all || closed) return;
    for (const kind of ["mic", "camera"] as const)
      lists[kind] = all
        .filter((d) => d.kind === inputs[kind] && d.deviceId && d.label)
        .map((d) => ({ id: d.deviceId, name: d.label }));
    emit();
    for (const kind of ["mic", "camera"] as const)
      queues[kind] = queues[kind].then(async () => {
        const lost = chosen[kind],
          next = lists[kind].find((d) => d.id === "default") ?? lists[kind][0];
        if (closed || !lost || !next) return;
        if (lists[kind].some((d) => d.id === lost.id)) return;
        try {
          await moveTo(kind, next.id);
          delete chosen[kind];
          say(`${lost.name} was disconnected. Now using ${next.name}.`);
        } catch (error) {
          if (!closed && isOn(kind)) await giveUp(kind, error);
        }
        if (closed) stopTracks();
        else emit();
      });
  }
  function set(kind: Kind, on: boolean) {
    wanted[kind] = on;
    devices[kind].problem = null;
    emit();
    void sync(kind);
  }

  void (async () => {
    await releasing;
    if (closed) return;
    if (credentials.encryption !== "required" || !credentials.sharedKey)
      return finish(encryptionLost());
    if (!Number.isFinite(endsAt) || endsAt <= Date.now())
      return finish({
        kind: "expired",
        message: "The appointment time is over, so the call cannot start.",
        code: "time",
      });
    // Only encryption trouble is reported this way.
    engine = open((exit) => finish({ ...exit, code: "engine" }));
    const { room } = engine;
    listen(room);
    connectTimer = setTimeout(
      () =>
        finish(
          room.state === ConnectionState.Connected
            ? encryptionLost()
            : {
                kind: "failed",
                message:
                  "Connecting took too long. Check your internet connection and try again.",
                code: "timeout",
              },
        ),
      30000,
    );
    startingAudio = startAudio({ video: initialVideo, room }).then(
      (route) => {
        audio = route;
        if (closed) return;
        unsubscribeAudio = route.subscribe(emit);
        emit();
      },
      () => {}, // Without a route the device plays through its default output.
    );
    await startingAudio;
    if (closed) return;
    if (!(await enter(credentials))) return;
    clearTimeout(connectTimer);
    connected = true;
    dispatch({ type: "connected", present: !!other(), at: Date.now() });
    stopChecks = watchCallAccess(
      async () => {
        const result = (await check()) as
          { startedAt?: number | null } | undefined;
        if (!closed && result?.startedAt)
          dispatch({ type: "started", at: result.startedAt });
      },
      endsAt,
      finish,
    );
    await sync("mic");
    await sync("camera");
    if (!closed) watchStrain();
  })().catch((error) =>
    finish(
      error instanceof CallFailure
        ? { kind: error.kind, message: error.message, code: "setup" }
        : exitForDisconnect(undefined, { connected: false, endsAt }),
    ),
  );

  return {
    toggleMic: () => set("mic", !shown("mic")),
    toggleCamera: () => set("camera", !shown("camera")),
    /** Clears the message about a device that would not start; the call goes on without it. */
    dismissProblem(kind: Kind) {
      devices[kind].problem = null;
      emit();
    },
    switchCamera() {
      queues.camera = queues.camera.then(async () => {
        const track = cameraTrack();
        if (closed || !track || !isOn("camera")) return;
        const current = track.mediaStreamTrack.getSettings().facingMode,
          resolution = engine!.room.options.videoCaptureDefaults?.resolution;
        const face = (facingMode: "user" | "environment") =>
          track.restartTrack({ facingMode, resolution });
        const back = current === "environment";
        devices.camera.busy = true;
        emit();
        try {
          await face(back ? "user" : "environment");
        } catch {
          // The first camera was already released, so it has to be started again.
          try {
            await face(back ? "environment" : "user");
            say("Could not switch camera.");
          } catch (error) {
            await giveUp("camera", error);
          }
        }
        devices.camera.busy = false;
        if (closed) stopTracks();
        else emit();
      });
    },
    selectDevice: pick,
    /** Which video is large. Only while both people are in the call. */
    swap: () => dispatch({ type: "swap" }),
    async selectAudio(id: string) {
      if (!audio) throw new Error("Audio routing is not available.");
      await audio.select(id);
      if (!closed) emit();
    },
    startSound: () =>
      engine?.room
        .startAudio()
        .catch(() => say("Could not start the audio. Please try again.")),
    /** The app went behind another one, or came back. `mayStay` means the phone lets the call go on there. The room stays open either way. */
    setPlace(next: Place, mayStay: boolean) {
      if (closed || (place === next && kept === mayStay)) return;
      const returned = place !== "front" && next === "front";
      place = next;
      kept = mayStay;
      if (returned) {
        retryNow();
        cameraTaken = false;
        const names = [
          paused.has("mic") && "microphone",
          paused.has("camera") && "camera",
        ].filter(Boolean);
        paused.clear();
        if (names.length)
          say(
            `Your ${names.join(" and ")} ${names.length > 1 ? "were" : "was"} paused while MedBloom was in the background.`,
          );
      }
      emit();
      for (const kind of ["mic", "camera"] as const)
        // Without the call service, Android's own permission prompt looks "hidden", so give the answer time to arrive.
        void sync(kind, next === "hidden" && devices[kind].busy ? 500 : 0);
    },
    /** A phone call took over the sound, or gave it back. */
    setInterrupted(value: boolean) {
      if (closed || interrupted === value) return;
      interrupted = value;
      other()?.setVolume(value ? 0 : 1);
      say(
        value
          ? "Another call is using the audio, so this call is muted for now."
          : "The audio for this call is back.",
      );
      void sync("mic");
    },
    /** A camera was released. If this call did not do that, another app took it. */
    cameraFreed() {
      if (place !== "floating" || !isOn("camera") || devices.camera.busy)
        return;
      cameraTaken = true;
      void sync("camera");
    },
    leave: (
      message = "You left the consultation.",
      code: CallExitCode = "button",
    ) => finish({ kind: "left", message, code }),
    async endForEveryone(end: () => Promise<void>) {
      if (closed || ending) return;
      ending = true;
      emit();
      try {
        await end();
        endedByMe();
      } catch {
        ending = false;
        say("Could not end the consultation. Check your connection and retry.");
      }
    },
    /** The screen went away. Releases everything without reporting an exit. */
    dispose() {
      disposed = true;
      if (closed) return;
      credentials.closing?.("left.unmounted");
      close();
    },
  };
}
