import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useEventListener } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";

import type { IntroLogoBounds } from "../branding";

const standardMovie = require("../../assets/medbloom-launch.mp4");
const highResolutionMovie = require("../../assets/medbloom-launch-hd.mp4");
const aperture = require("../../assets/medbloom-petal-aperture.png");
const poster = require("../../assets/medbloom-launch-poster.webp");
const endFrame = require("../../assets/medbloom-launch-end.webp");
const paper = "#F9FAF5"; // measured from the launch video; must match theme.bg

// Scale of the 390 Ã— 640 launch artwork on a given screen. Fit the height so the
// vines reach the top edge and the garland the bottom edge; on narrow phones this
// crops the sides, capped at 1.4Ã— so the side vines stay on screen. Wide screens
// get cream side margins, invisible because the page uses the same colour.
export function launchFit(width: number, height: number) {
  return Math.min(height / 640, (width / 390) * 1.4);
}

const loadingMessages = [
  "Your care, your space.",
  "Opening your care space…",
  "Getting things ready for you…",
];

export function StartupLoader({
  logoTarget,
  ready,
  onDismiss,
  complete,
  onIntroComplete,
}: {
  logoTarget?: IntroLogoBounds;
  ready: boolean;
  onDismiss: () => void;
  complete: boolean;
  onIntroComplete: () => void;
}) {
  const overlay = useRef<React.ComponentRef<typeof View>>(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const [motion, setMotion] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [maskLoaded, setMaskLoaded] = useState(false);
  const [messageIndex, setMessageIndex] = useState(0);
  useEffect(() => {
    if (!complete || ready) return;
    const timer = setInterval(() => {
      setMessageIndex((index) => (index + 1) % loadingMessages.length);
    }, 2200);
    return () => clearInterval(timer);
  }, [complete, ready]);
  const canDismiss = ready && complete;
  const usePetal = canDismiss && motion && maskLoaded;
  const [progress] = useState(() => new Animated.Value(0));
  const window = useWindowDimensions();
  const [layout, setLayout] = useState({
    width: window.width,
    height: window.height,
  });
  // Select the launch rendition once. Rotating during playback should continue the same movie.
  const [movie] = useState(() =>
    launchFit(window.width, window.height) * window.scale > 3
      ? highResolutionMovie
      : standardMovie,
  );

  useEffect(() => {
    let active = true;
    let receivedChange = false;
    const applyPreference = (reduced: boolean) => {
      if (!active) return;
      setMotion(!reduced);
      if (reduced) onIntroComplete();
    };
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (reduced) => {
        receivedChange = true;
        applyPreference(reduced);
      },
    );
    AccessibilityInfo.isReduceMotionEnabled().then(
      (reduced) => {
        if (!receivedChange) applyPreference(reduced);
      },
      () => {
        if (!receivedChange) applyPreference(true);
      },
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, [onIntroComplete]);

  // Watchdog, not a deadline: skip the movie only if it never starts (5 s) or
  // stops advancing (2 s), so a slow device still sees the whole animation.
  const lastProgress = useRef(0);
  useEffect(() => {
    if (complete) return;
    if (!lastProgress.current) lastProgress.current = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastProgress.current > (hasFrame ? 2000 : 5000))
        onIntroComplete();
    }, 250);
    return () => clearInterval(watchdog);
  }, [complete, hasFrame, onIntroComplete]);

  useEffect(() => {
    if (!canDismiss) {
      progress.setValue(0);
      return;
    }
    if (!motion) {
      onDismiss();
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: usePetal ? 630 : 200,
      easing: Easing.bezier(0.32, 0, 0.22, 1),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start(({ finished }) => {
      if (finished) onDismiss();
    });
    return () => animation.stop();
  }, [canDismiss, usePetal, motion, progress, onDismiss]);

  const fit = launchFit(layout.width, layout.height);
  const frame = {
    position: "absolute" as const,
    width: 390 * fit,
    height: 640 * fit,
    left: (layout.width - 390 * fit) / 2,
    top: (layout.height - 640 * fit) / 2,
  };

  const coverOpacity = usePetal
    ? progress.interpolate({
        inputRange: [0, 0.24, 1],
        outputRange: [1, 0, 0],
      })
    : progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

  return (
    <View
      ref={overlay}
      collapsable={false}
      style={styles.overlay}
      accessibilityLabel="Opening MedBloom"
      accessibilityViewIsModal
      onLayout={({ nativeEvent }) => {
        const { width, height } = nativeEvent.layout;
        overlay.current?.measureInWindow((x, y) => setOrigin({ x, y }));
        if (width > 0 && height > 0)
          setLayout((current) =>
            current.width === width && current.height === height
              ? current
              : { width, height },
          );
      }}
    >
      {motion && (
        <PetalReveal
          width={layout.width}
          height={layout.height}
          progress={progress}
          showing={usePetal}
          onLoad={() => {
            // If decoding finishes after dismissal starts, finish the existing fade.
            if (!canDismiss) setMaskLoaded(true);
          }}
        />
      )}
      <Animated.View
        style={[styles.media, styles.paper, { opacity: coverOpacity }]}
      >
        <View style={frame}>
          {motion && (
            <Image
              source={endFrame}
              resizeMode="contain"
              fadeDuration={0}
              style={styles.media}
            />
          )}
          {motion && !complete && (
            <IntroMovie
              movie={movie}
              onFirstFrame={(rendered) => {
                lastProgress.current = Date.now();
                setHasFrame(rendered);
              }}
              onProgress={() => (lastProgress.current = Date.now())}
              onComplete={onIntroComplete}
            />
          )}
          {!hasFrame && !(complete && motion) && (
            <Image
              source={poster}
              resizeMode="contain"
              fadeDuration={0}
              style={styles.media}
            />
          )}
        </View>
        {complete && !ready && (
          <View style={styles.progress}>
            {motion && <ActivityIndicator color="#80947e" />}
            <Text style={styles.progressText}>
              {loadingMessages[messageIndex]}
            </Text>
          </View>
        )}
      </Animated.View>
      {canDismiss && motion && logoTarget && (
        <LogoFlight
          width={layout.width}
          height={layout.height}
          target={logoTarget}
          origin={origin}
          progress={progress}
        />
      )}
    </View>
  );
}

function LogoFlight({
  width,
  height,
  target,
  origin,
  progress,
}: {
  width: number;
  height: number;
  target: IntroLogoBounds;
  origin: { x: number; y: number };
  progress: Animated.Value;
}) {
  const fit = launchFit(width, height);
  const size = 116 * fit;
  const centerX = width / 2;
  const centerY = (height - 640 * fit) / 2 + 268 * fit;
  const travelX = target.x - origin.x + target.size / 2 - centerX;
  const travelY = target.y - origin.y + target.size / 2 - centerY;

  return (
    <Animated.Image
      source={require("../../assets/bloom-logo-v2.png")}
      resizeMode="cover"
      fadeDuration={0}
      style={{
        position: "absolute",
        left: centerX - size / 2,
        top: centerY - size / 2,
        width: size,
        height: size,
        borderRadius: size / 4,
        opacity: progress.interpolate({
          inputRange: [0, 0.07, 1],
          outputRange: [0, 1, 1],
        }),
        transform: [
          {
            translateX: progress.interpolate({
              inputRange: [0, 0.08, 1],
              outputRange: [0, 0, travelX],
            }),
          },
          {
            translateY: progress.interpolate({
              inputRange: [0, 0.08, 1],
              outputRange: [0, 0, travelY],
            }),
          },
          {
            scale: progress.interpolate({
              inputRange: [0, 0.08, 1],
              outputRange: [1, 1, target.size / size],
            }),
          },
        ],
      }}
    />
  );
}

function PetalReveal({
  width,
  height,
  progress,
  showing,
  onLoad,
}: {
  width: number;
  height: number;
  progress: Animated.Value;
  showing: boolean;
  onLoad: () => void;
}) {
  const fit = launchFit(width, height);
  const centerX = width / 2;
  // The cross sits at (195, 268) in the 390 Ã— 640 contained movie and end frame.
  const centerY = (height - 640 * fit) / 2 + 268 * fit;
  // A circle with radius 0.26 times the mask side fits inside its clear center.
  const farthestCorner = Math.hypot(
    centerX,
    Math.max(centerY, height - centerY),
  );
  const firstSide = Math.max(2, 36 * fit);
  const lastSide = Math.ceil(farthestCorner / 0.26) + 2;
  const tileSide = 256;
  const scale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [firstSide / tileSide, lastSide / tileSide],
  });
  const inward = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-firstSide / 2 + 1, -lastSide / 2 + 1],
  });
  const outward = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [firstSide / 2 - 1, lastSide / 2 - 1],
  });

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, !showing && styles.hidden]}
    >
      {showing && (
        <>
          <Animated.View
            style={[
              styles.curtain,
              {
                width,
                height,
                left: 0,
                top: centerY - height,
                transform: [{ translateY: inward }],
              },
            ]}
          />
          <Animated.View
            style={[
              styles.curtain,
              {
                width,
                height,
                left: 0,
                top: centerY,
                transform: [{ translateY: outward }],
              },
            ]}
          />
          <Animated.View
            style={[
              styles.curtain,
              {
                width,
                height,
                left: centerX - width,
                top: 0,
                transform: [{ translateX: inward }],
              },
            ]}
          />
          <Animated.View
            style={[
              styles.curtain,
              {
                width,
                height,
                left: centerX,
                top: 0,
                transform: [{ translateX: outward }],
              },
            ]}
          />
        </>
      )}
      <Animated.Image
        source={aperture}
        onLoad={onLoad}
        resizeMode="stretch"
        fadeDuration={0}
        style={{
          position: "absolute",
          left: centerX - tileSide / 2,
          top: centerY - tileSide / 2,
          width: tileSide,
          height: tileSide,
          transform: [{ scale }],
        }}
      />
    </View>
  );
}

function IntroMovie({
  movie,
  onFirstFrame,
  onProgress,
  onComplete,
}: {
  movie: number;
  onFirstFrame: (rendered: boolean) => void;
  onProgress: () => void;
  onComplete: () => void;
}) {
  const player = useVideoPlayer(movie, (instance) => {
    instance.muted = true;
    instance.timeUpdateEventInterval = 0.25;
  });
  const lastTime = useRef(-1);

  useEventListener(player, "playToEnd", onComplete);
  // timeUpdate keeps firing while paused, so only count real forward movement.
  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    if (currentTime > lastTime.current) {
      lastTime.current = currentTime;
      onProgress();
    }
  });
  useEventListener(player, "statusChange", ({ status }) => {
    if (status === "error") onComplete();
  });

  useEffect(() => {
    if (player.status === "error") onComplete();
    else player.play();
  }, [player, onComplete]);

  return (
    <VideoView
      player={player}
      style={styles.media}
      surfaceType="textureView"
      contentFit="contain"
      nativeControls={false}
      onFirstFrameRender={() => onFirstFrame(true)}
    />
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 10, overflow: "hidden" },
  paper: { backgroundColor: paper },
  curtain: { position: "absolute", backgroundColor: paper },
  media: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
  hidden: { opacity: 0 },
  progress: {
    position: "absolute",
    bottom: 44,
    left: 16,
    right: 16,
    alignItems: "center",
    gap: 8,
  },
  progressText: {
    color: "#51665f",
    fontSize: 13,
    textAlign: "center",
    fontWeight: "600",
  },
});
