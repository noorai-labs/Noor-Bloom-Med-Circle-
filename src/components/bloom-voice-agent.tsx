import React, { createContext, useContext, useEffect, useState } from "react";
import {
  Animated,
  Easing,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";

// Context to trigger the Bloom AI Voice Agent overlay from anywhere in the app
interface VoiceAgentContextType {
  isVoiceActive: boolean;
  openVoiceAgent: () => void;
  closeVoiceAgent: () => void;
  toggleVoiceAgent: () => void;
}

const VoiceAgentContext = createContext<VoiceAgentContextType>({
  isVoiceActive: false,
  openVoiceAgent: () => {},
  closeVoiceAgent: () => {},
  toggleVoiceAgent: () => {},
});

export const useVoiceAgent = () => useContext(VoiceAgentContext);

export function VoiceAgentProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isVoiceActive, setIsVoiceActive] = useState(false);

  return (
    <VoiceAgentContext.Provider
      value={{
        isVoiceActive,
        openVoiceAgent: () => setIsVoiceActive(true),
        closeVoiceAgent: () => setIsVoiceActive(false),
        toggleVoiceAgent: () => setIsVoiceActive((v) => !v),
      }}
    >
      {children}
      <BloomVoiceAgentOverlay
        visible={isVoiceActive}
        onClose={() => setIsVoiceActive(false)}
      />
    </VoiceAgentContext.Provider>
  );
}

// Main Bloom AI Voice Agent Overlay Component (matches reference video 00:10-00:19)
export function BloomVoiceAgentOverlay({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const useNative = Platform.OS !== "web";

  // Opening & idle animations
  const [fadeAnim] = useState(() => new Animated.Value(0));
  const [burstScale] = useState(() => new Animated.Value(0.35));
  const [burstOpacity] = useState(() => new Animated.Value(0));
  const [borderGlow] = useState(() => new Animated.Value(0.85));
  const [leftGlowY] = useState(() => new Animated.Value(0));
  const [rightGlowY] = useState(() => new Animated.Value(0));
  const [waveA] = useState(() => new Animated.Value(0));
  const [waveB] = useState(() => new Animated.Value(0));
  const [orbPulse] = useState(() => new Animated.Value(1));
  const [sparkleAnim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!visible) {
      fadeAnim.setValue(0);
      burstScale.setValue(0.35);
      burstOpacity.setValue(0);
      return;
    }

    // 1. Backdrop + border fade in, paired with teal-mint petal burst (00:11)
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.ease),
        useNativeDriver: useNative,
      }),
      Animated.sequence([
        Animated.parallel([
          Animated.timing(burstOpacity, {
            toValue: 0.92,
            duration: 180,
            easing: Easing.out(Easing.quad),
            useNativeDriver: useNative,
          }),
          Animated.timing(burstScale, {
            toValue: 1.28,
            duration: 520,
            easing: Easing.bezier(0.22, 1, 0.36, 1),
            useNativeDriver: useNative,
          }),
        ]),
        Animated.timing(burstOpacity, {
          toValue: 0,
          duration: 280,
          easing: Easing.out(Easing.ease),
          useNativeDriver: useNative,
        }),
      ]),
    ]).start();

    // 2. Golden border luminous breathing
    const borderGlowLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(borderGlow, {
          toValue: 1,
          duration: 1200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(borderGlow, {
          toValue: 0.72,
          duration: 1200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ]),
    );

    // 3. Left & right warm golden edge glow undulation
    const leftEdgeLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(leftGlowY, {
          toValue: 1,
          duration: 2100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(leftGlowY, {
          toValue: 0,
          duration: 2100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ]),
    );

    const rightEdgeLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(rightGlowY, {
          toValue: 1,
          duration: 2500,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(rightGlowY, {
          toValue: 0,
          duration: 2500,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ]),
    );

    // 4. Dual fluid sound-wave ribbons (offset phases)
    const waveALoop = Animated.loop(
      Animated.sequence([
        Animated.timing(waveA, {
          toValue: 1,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(waveA, {
          toValue: 0,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ]),
    );

    const waveBLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(waveB, {
          toValue: 1,
          duration: 1850,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(waveB, {
          toValue: 0,
          duration: 1850,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ]),
    );

    // 5. Center Bloom AI orb gentle pulse & golden sparkles
    const orbLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(orbPulse, {
          toValue: 1.06,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(orbPulse, {
          toValue: 0.98,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ]),
    );

    const sparkleLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(sparkleAnim, {
          toValue: 1,
          duration: 1700,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(sparkleAnim, {
          toValue: 0,
          duration: 1700,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ]),
    );

    borderGlowLoop.start();
    leftEdgeLoop.start();
    rightEdgeLoop.start();
    waveALoop.start();
    waveBLoop.start();
    orbLoop.start();
    sparkleLoop.start();

    return () => {
      borderGlowLoop.stop();
      leftEdgeLoop.stop();
      rightEdgeLoop.stop();
      waveALoop.stop();
      waveBLoop.stop();
      orbLoop.stop();
      sparkleLoop.stop();
    };
  }, [
    borderGlow,
    burstOpacity,
    burstScale,
    fadeAnim,
    leftGlowY,
    orbPulse,
    rightGlowY,
    sparkleAnim,
    useNative,
    visible,
    waveA,
    waveB,
  ]);

  if (!visible) return null;

  const isSmallScreen = height < 680;
  const barHeight =
    insets.bottom > 0
      ? (isSmallScreen ? 60 : 64) + insets.bottom
      : isSmallScreen
        ? 68
        : 72;
  const dockBottom = barHeight - 28;

  const leftTranslateY = leftGlowY.interpolate({
    inputRange: [0, 1],
    outputRange: [-36, 36],
  });
  const rightTranslateY = rightGlowY.interpolate({
    inputRange: [0, 1],
    outputRange: [32, -32],
  });

  const waveAScaleX = waveA.interpolate({
    inputRange: [0, 1],
    outputRange: [0.92, 1.08],
  });
  const waveAScaleY = waveA.interpolate({
    inputRange: [0, 1],
    outputRange: [0.82, 1.18],
  });
  const waveATranslateY = waveA.interpolate({
    inputRange: [0, 1],
    outputRange: [4, -5],
  });

  const waveBScaleX = waveB.interpolate({
    inputRange: [0, 1],
    outputRange: [1.06, 0.9],
  });
  const waveBScaleY = waveB.interpolate({
    inputRange: [0, 1],
    outputRange: [1.14, 0.78],
  });
  const waveBTranslateY = waveB.interpolate({
    inputRange: [0, 1],
    outputRange: [-4, 5],
  });

  const sparkleOpacity = sparkleAnim.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.25, 0.95, 0.25],
  });
  const sparkleDriftY = sparkleAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [3, -6],
  });

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable style={styles.modalBackdrop} onPress={onClose}>
        {/* Soft darkened backdrop */}
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: "rgba(10, 18, 24, 0.48)",
              opacity: fadeAnim,
            },
          ]}
        />

        {/* Luminous Golden Perimeter Border & Side Glows */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.goldBorder,
            {
              top: insets.top > 0 ? insets.top + 8 : 14,
              bottom: insets.bottom > 0 ? insets.bottom + 8 : 14,
              opacity: Animated.multiply(fadeAnim, borderGlow),
            },
          ]}
        >
          {/* Left undulating warm gold edge glow */}
          <Animated.View
            style={[
              styles.sideGlowLeft,
              { transform: [{ translateY: leftTranslateY }] },
            ]}
          >
            <LinearGradient
              colors={[
                "transparent",
                "rgba(248, 200, 96, 0.34)",
                "rgba(45, 212, 191, 0.14)",
                "transparent",
              ]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>

          {/* Right undulating warm gold edge glow */}
          <Animated.View
            style={[
              styles.sideGlowRight,
              { transform: [{ translateY: rightTranslateY }] },
            ]}
          >
            <LinearGradient
              colors={[
                "transparent",
                "rgba(45, 212, 191, 0.14)",
                "rgba(248, 200, 96, 0.34)",
                "transparent",
              ]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        </Animated.View>

        {/* Bottom-Center Docked Sound Waves & Bloom AI Orb */}
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.dockStage,
            {
              bottom: dockBottom,
              opacity: fadeAnim,
            },
          ]}
        >
          {/* Opening teal-mint petal aura burst (00:11) */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.petalBurst,
              {
                opacity: burstOpacity,
                transform: [{ scale: burstScale }],
              },
            ]}
          >
            <Image
              source={require("../../assets/bloom_emblem_unified.png")}
              style={{ width: 170, height: 170 }}
              resizeMode="contain"
            />
          </Animated.View>

          {/* Fluid Wave Layer A (Cyan -> Emerald -> Gold wings) */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.waveLayer,
              {
                transform: [
                  { translateY: waveATranslateY },
                  { scaleX: waveAScaleX },
                  { scaleY: waveAScaleY },
                ],
              },
            ]}
          >
            <LinearGradient
              colors={[
                "rgba(56, 189, 248, 0)",
                "rgba(56, 189, 248, 0.48)",
                "rgba(246, 200, 96, 0.56)",
                "rgba(16, 185, 129, 0.52)",
                "rgba(246, 200, 96, 0.56)",
                "rgba(56, 189, 248, 0.48)",
                "rgba(56, 189, 248, 0)",
              ]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={styles.waveRibbonPrimary}
            />
          </Animated.View>

          {/* Fluid Wave Layer B (Warm Amber -> Mint -> Violet counter-ribbon) */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.waveLayer,
              {
                transform: [
                  { translateY: waveBTranslateY },
                  { scaleX: waveBScaleX },
                  { scaleY: waveBScaleY },
                ],
              },
            ]}
          >
            <LinearGradient
              colors={[
                "rgba(246, 200, 96, 0)",
                "rgba(246, 200, 96, 0.44)",
                "rgba(45, 212, 191, 0.52)",
                "rgba(167, 139, 250, 0.36)",
                "rgba(45, 212, 191, 0.52)",
                "rgba(246, 200, 96, 0.44)",
                "rgba(246, 200, 96, 0)",
              ]}
              start={{ x: 0, y: 0.3 }}
              end={{ x: 1, y: 0.7 }}
              style={styles.waveRibbonSecondary}
            />
          </Animated.View>

          {/* Floating Golden Sparkle Particles */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.sparkleCluster,
              {
                opacity: sparkleOpacity,
                transform: [{ translateY: sparkleDriftY }],
              },
            ]}
          >
            <View style={[styles.sparkleDot, { left: 38, top: 24 }]} />
            <View style={[styles.sparkleDotSmall, { left: 72, top: 60 }]} />
            <View style={[styles.sparkleDot, { right: 42, top: 28 }]} />
            <View style={[styles.sparkleDotSmall, { right: 76, top: 58 }]} />
          </Animated.View>

          {/* Center Circular Bloom AI Orb + Label */}
          <Animated.View
            style={[
              styles.orbColumn,
              { transform: [{ scale: orbPulse }] },
            ]}
          >
            <Pressable
              onPress={() => {
                onClose();
                router.push("/assistant");
              }}
              accessibilityRole="button"
              accessibilityLabel="Open Bloom assistant"
              style={styles.orbRing}
            >
              <View style={styles.orbCircle}>
                <Image
                  source={require("../../assets/intro_tile_icon.png")}
                  style={styles.orbImage}
                  resizeMode="contain"
                />
              </View>
            </Pressable>
            <Text style={styles.orbLabel}>Bloom AI</Text>
          </Animated.View>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
  },
  goldBorder: {
    position: "absolute",
    left: 10,
    right: 10,
    borderRadius: 34,
    borderWidth: 2,
    borderColor: "rgba(248, 212, 120, 0.92)",
    overflow: "hidden",
    shadowColor: "#F5BE50",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.85,
    shadowRadius: 18,
    elevation: 12,
  },
  sideGlowLeft: {
    position: "absolute",
    left: -10,
    top: "18%",
    width: 34,
    height: "64%",
    borderRadius: 24,
  },
  sideGlowRight: {
    position: "absolute",
    right: -10,
    top: "18%",
    width: 34,
    height: "64%",
    borderRadius: 24,
  },
  dockStage: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 150,
    alignItems: "center",
    justifyContent: "center",
  },
  petalBurst: {
    position: "absolute",
    width: 170,
    height: 170,
    alignItems: "center",
    justifyContent: "center",
  },
  waveLayer: {
    position: "absolute",
    width: "92%",
    height: 86,
    alignItems: "center",
    justifyContent: "center",
  },
  waveRibbonPrimary: {
    width: "100%",
    height: 44,
    borderRadius: 28,
    opacity: 0.9,
  },
  waveRibbonSecondary: {
    width: "86%",
    height: 32,
    borderRadius: 24,
    opacity: 0.85,
  },
  sparkleCluster: {
    position: "absolute",
    width: "90%",
    height: 90,
  },
  sparkleDot: {
    position: "absolute",
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: "#FDE68A",
    shadowColor: "#FBBF24",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 6,
  },
  sparkleDotSmall: {
    position: "absolute",
    width: 3.5,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: "#A7F3D0",
  },
  orbColumn: {
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    zIndex: 20,
  },
  orbRing: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: "rgba(255, 255, 255, 0.22)",
    borderWidth: 1.5,
    borderColor: "rgba(248, 212, 120, 0.88)",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#2DD4BF",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.65,
    shadowRadius: 14,
    elevation: 10,
  },
  orbCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    overflow: "hidden",
    backgroundColor: "#0F5C4D",
  },
  orbImage: {
    width: "100%",
    height: "100%",
  },
  orbLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
    textShadowColor: "rgba(0, 0, 0, 0.45)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
