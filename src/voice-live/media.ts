// Web: the browser's own WebRTC. Remote audio plays through a hidden <audio> element.
export const PeerConnection: typeof RTCPeerConnection | undefined =
  typeof RTCPeerConnection === "undefined" ? undefined : RTCPeerConnection;

export function getMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
    video: false,
  });
}

let player: HTMLAudioElement | null = null;

export function playRemote(stream: MediaStream) {
  player ??= new Audio();
  player.autoplay = true;
  player.srcObject = stream;
  void player.play().catch(() => {});
}

export async function startAudio() {}

export async function stopAudio() {
  if (player) {
    player.pause();
    player.srcObject = null;
  }
}
