import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";
import { FocusedFieldContext, theme, useReducedMotion } from "./components";

function useCornerDrift() {
  const reduced = useReducedMotion();
  const [drift] = useState(() => new Animated.Value(0));
  useFocusEffect(
    useCallback(() => {
      if (reduced) return;
      const motion = Animated.loop(
        Animated.timing(drift, {
          toValue: 1,
          duration: 14000,
          // A full cosine cycle returns to rest without a jump at the loop seam.
          easing: (t) => (1 - Math.cos(2 * Math.PI * t)) / 2,
          useNativeDriver: Platform.OS !== "web",
          isInteraction: false,
        }),
      );
      motion.start();
      return () => {
        motion.stop();
        drift.setValue(0);
      };
    }, [drift, reduced]),
  );
  return (distance: number, midpoint = 0.5) =>
    drift.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: [0, distance * midpoint, distance],
    });
}

// Local x, y, diameter and travel relative to the moving circle.
const dots = {
  mint: [
    [28, 143, 4, 5, -5],
    [47, 115, 12, 6, 3],
    [79, 128, 6, -4, 7],
    [104, 103, 3, 7, 4],
  ],
  blue: [
    [106, 152, 3, -3, 5],
    [110, 190, 11, -5, 4],
    [145, 213, 5, -6, -4],
    [170, 202, 3, -4, 4],
  ],
} as const;

function CornerDots({
  tone,
  drift,
}: {
  tone: keyof typeof dots;
  drift: ReturnType<typeof useCornerDrift>;
}) {
  const ink = tone === "mint" ? "#168472" : "#507ABB";
  return dots[tone].map(([left, top, size, dx, dy], index) => (
    <Animated.View
      key={left}
      style={{
        position: "absolute",
        left,
        top,
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: size > 8 ? "#FFFFFF66" : ink,
        borderWidth: size > 8 ? 1 : 0,
        borderColor: ink + "42",
        opacity: size > 8 ? 0.9 : size > 4 ? 0.24 : 0.38,
        transform: [
          { translateX: drift(dx, index % 2 ? 0.25 : 0.75) },
          { translateY: drift(dy, index % 2 ? 0.75 : 0.25) },
        ],
      }}
    />
  ));
}

export const AuthLayoutReadyContext = createContext<(() => void) | undefined>(
  undefined,
);

/** Login uses a bounded native layout with an auto-revealing scrollable container; keyboard resize keeps all controls accessible. */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  const drift = useCornerDrift();
  const onLayoutReady = useContext(AuthLayoutReadyContext);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef<React.ComponentRef<typeof View>>(null);
  const focused = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);
  const retries = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const { height, width } = useWindowDimensions();
  const compact = width < 380 || height < 800;
  const insets = useSafeAreaInsets();

  const clearRetries = useCallback(() => {
    retries.current.forEach(clearTimeout);
    retries.current = [];
  }, []);

  const revealFocused = useCallback(() => {
    const field = focused.current;
    const scroller = scroll.current;
    if (!field || !scroller) return;
    if (Platform.OS === "web") {
      try {
        (
          field as unknown as { scrollIntoView?: (opt: object) => void }
        )?.scrollIntoView?.({
          behavior: "smooth",
          block: "center",
        });
      } catch {}
      return;
    }
    viewport.current?.measureInWindow((_x, top, _width, viewportHeight) => {
      field.measureInWindow((_fieldX, y, _fieldWidth, fieldHeight) => {
        const visibleBottom = Math.min(
          top + viewportHeight,
          keyboardTop.current ?? top + viewportHeight,
        );
        // Leave generous clearance (195px) for the submit/continue button and card padding
        const overlap = y + fieldHeight + 195 - visibleBottom;
        if (y < top + 16) {
          scroller.scrollTo({
            y: Math.max(0, offset.current + y - top - 16),
            animated: true,
          });
        } else if (overlap > 0) {
          const maxScrollUp = Math.max(0, y - (top + 16));
          const scrollDelta = Math.min(overlap + 20, maxScrollUp);
          scroller.scrollTo({
            y: Math.max(0, offset.current + scrollDelta),
            animated: true,
          });
        }
      });
    });
  }, []);

  const scheduleReveal = useCallback(() => {
    clearRetries();
    retries.current.push(setTimeout(revealFocused, 40));
    retries.current.push(setTimeout(revealFocused, 160));
    retries.current.push(setTimeout(revealFocused, 320));
  }, [clearRetries, revealFocused]);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      keyboardTop.current = event.endCoordinates.screenY;
      setKeyboardOpen(true);
      scheduleReveal();
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      keyboardTop.current = null;
      setKeyboardOpen(false);
    });
    return () => {
      show.remove();
      hide.remove();
      clearRetries();
    };
  }, [clearRetries, scheduleReveal]);

  return (
    <SafeAreaView
      onLayout={({ nativeEvent }) => {
        const { width, height } = nativeEvent.layout;
        if (width > 0 && height > 0) onLayoutReady?.();
      }}
      style={{ flex: 1, backgroundColor: theme.bg }}
      edges={["top", "bottom", "left", "right"]}
    >
      {/* Circles live in their own clipped layer: if they widened the page, focusing a
          control would scroll it sideways on web. */}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}
      >
        <Animated.View
          style={{
            position: "absolute",
            top: -90,
            transform: [{ translateX: drift(-10) }, { translateY: drift(14) }],
            right: -90,
            width: 260,
            height: 260,
            borderRadius: 130,
            overflow: "hidden",
            backgroundColor: "#D3EEE2C2",
          }}
        >
          <View style={[StyleSheet.absoluteFill, { left: compact ? 54 : 0 }]}>
            <CornerDots tone="mint" drift={drift} />
          </View>
        </Animated.View>
        <Animated.View
          style={{
            position: "absolute",
            bottom: 10,
            transform: [{ translateX: drift(12) }, { translateY: drift(-8) }],
            left: -100,
            width: 230,
            height: 230,
            borderRadius: 115,
            overflow: "hidden",
            backgroundColor: "#DCE7FBA8",
          }}
        >
          <View style={[StyleSheet.absoluteFill, { left: compact ? -18 : 0 }]}>
            <CornerDots tone="blue" drift={drift} />
          </View>
        </Animated.View>
      </View>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 0}
      >
        <View ref={viewport} collapsable={false} style={{ flex: 1 }}>
          <ScrollView
            ref={scroll}
            onScroll={(event) => {
              offset.current = event.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={16}
            onLayout={(event) => {
              setViewportHeight(Math.round(event.nativeEvent.layout.height));
              scheduleReveal();
            }}
            onContentSizeChange={(_w, h) => {
              setContentHeight(Math.round(h));
              scheduleReveal();
            }}
            // A fitted login screen stays still; scroll only when it cannot fit or the keyboard is up.
            scrollEnabled={keyboardOpen || contentHeight > viewportHeight + 1}
            contentContainerStyle={{
              flexGrow: 1,
              width: "100%",
              maxWidth: 480,
              alignSelf: "center",
              paddingHorizontal: 20,
              paddingTop: keyboardOpen || height < 640 ? 10 : 14,
              paddingBottom: keyboardOpen
                ? 340
                : Math.max(16, insets.bottom + 8),
              gap: keyboardOpen ? 10 : 12,
              justifyContent:
                keyboardOpen || height < 640 ? "flex-start" : "center",
            }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <FocusedFieldContext.Provider
              value={(field) => {
                focused.current = field;
                if (field) scheduleReveal();
              }}
            >
              {children}
            </FocusedFieldContext.Provider>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
