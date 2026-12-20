import { AudioSession } from "@livekit/react-native";
import {
  RTCPeerConnection as NativePeerConnection,
  mediaDevices,
} from "@livekit/react-native-webrtc";

export const PeerConnection =
  NativePeerConnection as unknown as typeof RTCPeerConnection;

export function getMicrophone(): Promise<MediaStream> {
  const constraints = {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  } as Parameters<typeof mediaDevices.getUserMedia>[0];
  return mediaDevices.getUserMedia(
    constraints,
  ) as unknown as Promise<MediaStream>;
}

export function playRemote(_stream: MediaStream) {}

export const startAudio = () => AudioSession.startAudioSession();
export const stopAudio = () => AudioSession.stopAudioSession();
