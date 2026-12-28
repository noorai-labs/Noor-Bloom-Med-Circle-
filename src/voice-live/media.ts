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

export async function allowMicrophone(): Promise<boolean> {
  const state = await navigator.permissions
    ?.query({ name: "microphone" as PermissionName })
    .then(
      (s) => s.state,
      () => "prompt",
    );
  if (state === "granted" || state === "denied") return state === "granted";
  try {
    (await getMicrophone()).getTracks().forEach((t) => t.stop());
    return true;
  } catch (e) {
    // Other failures (no device) are left to the call, which reports them.
    return !(
      e instanceof DOMException &&
      (e.name === "NotAllowedError" || e.name === "SecurityError")
    );
  }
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
