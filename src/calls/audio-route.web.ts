import {
  RoomEvent,
  supportsAudioOutputSelection,
  type Room,
} from "livekit-client";
import type { AudioOutput, AudioRoute, AudioRouteOptions } from "./audio-route";
import { createAudioRoute, type RouteSnapshot } from "./audio-route-policy";

const system: AudioOutput = {
  id: "default",
  kind: "default",
  name: "System default",
};

// Browsers give a label and no device type.
function kindOf({ deviceId, label }: MediaDeviceInfo): AudioOutput["kind"] {
  if (deviceId === "default" || deviceId === "communications") return "default";
  if (/bluetooth|airpods/i.test(label)) return "bluetooth";
  if (/head(set|phone)|earphone/i.test(label)) return "wired";
  return /speaker/i.test(label) ? "speaker" : "default";
}

async function read(room: Room): Promise<RouteSnapshot> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const outputs = devices
    // Until the microphone is allowed, browsers return devices with no ID or label.
    .filter((d) => d.kind === "audiooutput" && d.deviceId && d.label)
    .map((d) => ({ id: d.deviceId, kind: kindOf(d), name: d.label }));
  if (!outputs.some((output) => output.id === system.id))
    outputs.unshift(system);
  return {
    outputs,
    activeId: room.getActiveDevice("audiooutput") || system.id,
    canSelect: outputs.length > 1,
  };
}

export async function startAudioRoute({
  room,
}: AudioRouteOptions): Promise<AudioRoute> {
  const fixed: RouteSnapshot = {
    outputs: [system],
    activeId: system.id,
    canSelect: false,
  };
  const media = globalThis.navigator?.mediaDevices;
  if (!room || !media?.enumerateDevices || !supportsAudioOutputSelection()) {
    return createAudioRoute(
      {
        pick: () => system.id,
        apply: async () => fixed,
        read: async () => fixed,
        stop: async () => {},
      },
      fixed,
    ).route;
  }
  const refresh = () => void read(room).then(update, () => {});
  const events = [
    RoomEvent.MediaDevicesChanged,
    RoomEvent.ActiveDeviceChanged,
    // The microphone permission is what reveals the device list.
    RoomEvent.LocalTrackPublished,
  ] as const;
  const { route, update } = createAudioRoute(
    {
      // The operating system moves its default to a new headset by itself.
      pick: () => system.id,
      async apply(id) {
        const { outputs } = await read(room);
        // An empty sink ID is the system default in browsers that do not list one.
        const listed = outputs.find((output) => output.id === id) !== system;
        await room.switchActiveDevice("audiooutput", listed ? id : "");
        return read(room);
      },
      read: () => read(room),
      async stop() {
        events.forEach((event) => room.off(event, refresh));
        media.removeEventListener("devicechange", refresh);
      },
    },
    await read(room).catch(() => fixed),
  );
  events.forEach((event) => room.on(event, refresh));
  media.addEventListener("devicechange", refresh);
  return route;
}
