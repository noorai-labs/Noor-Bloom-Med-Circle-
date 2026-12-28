import React, { useEffect, useReducer, useRef } from "react";
import {
  Platform,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import { RemoteVideoTrack, TrackEvent, type Track } from "livekit-client";

type NativeProps = {
  trackId: string;
  connection: number;
  mirror: boolean;
  style: StyleProp<ViewStyle>;
  onLayout: (event: {
    nativeEvent: { layout: { width: number; height: number } };
  }) => void;
};
// Missing in app builds from before it existed, and on iOS, where the usual view is clipped correctly.
const NativeTile =
  Platform.OS === "android" && requireOptionalNativeModule("CallTile")
    ? requireNativeView<NativeProps>("CallTile")
    : undefined;
export const hasTileVideo = !!NativeTile;

/** The small video on Android, with corners that are really round. */
export function TileVideo({
  track,
  mirror = false,
}: {
  track: Track;
  mirror?: boolean;
}) {
  // Turning the camera around or on again replaces the media track inside.
  const [, restarted] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    track.on(TrackEvent.Restarted, restarted);
    return () => {
      track.off(TrackEvent.Restarted, restarted);
    };
  }, [track]);

  const size = useRef({ width: 0, height: 0 });
  const resized = useRef<() => void>(undefined);
  useEffect(() => {
    if (!(track instanceof RemoteVideoTrack) || !track.isAdaptiveStream) return;
    // LiveKit sends the other person's video only while it knows a visible view and its size.
    const view: Parameters<typeof track.observeElementInfo>[0] = {
      element: {},
      width: () => size.current.width,
      height: () => size.current.height,
      visible: true,
      visibilityChangedAt: undefined,
      pictureInPicture: false,
      observe() {},
      stopObserving() {},
    };
    track.observeElementInfo(view);
    resized.current = () => view.handleResize?.();
    return () => track.stopObservingElementInfo(view);
  }, [track]);

  if (!NativeTile) return null;
  const media = track.mediaStreamTrack as MediaStreamTrack & {
    remote: boolean;
    _peerConnectionId: number;
  };
  return (
    <NativeTile
      trackId={media.id}
      connection={media.remote ? media._peerConnectionId : -1}
      mirror={mirror}
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent: { layout } }) => {
        size.current = layout;
        resized.current?.();
      }}
    />
  );
}
