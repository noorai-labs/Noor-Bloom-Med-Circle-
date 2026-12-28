import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Image,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Redirect, Tabs, usePathname } from "expo-router";
import { PlatformPressable } from "expo-router/react-navigation";
import { useClinic } from "../../store";
import { cloudMode } from "../../cloud-config";
import { useLoginAudience } from "../../login-audience";
import { useIntroDock } from "../../branding";
import {
  Icon,
  pinnedSpace,
  TAB_BAR_HEIGHT,
  theme,
  useReducedMotion,
} from "../../components";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, {
  Circle,
  Defs,
  Path,
  RadialGradient,
  Stop,
} from "react-native-svg";

export default function TabLayout() {
  const { state, ready, cloud } = useClinic();
  const { audience, ready: audienceReady } = useLoginAudience();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  if (!ready || (cloudMode && !audienceReady)) return null;
  if (!state.session) return <Redirect href="/sign-in" />;
  if (
    cloudMode &&
    audience === "Doctor" &&
    state.session.role !== "Doctor" &&
    !cloud?.doctorApproved
  )
    return <Redirect href="/doctor-entry" />;

  return (
    <TabNavigator
      role={state.session.role}
      height={height}
      bottomInset={insets.bottom}
    />
  );
}

function TabNavigator({
  role,
  height,
  bottomInset,
}: {
  role: string;
  height: number;
  bottomInset: number;
}) {
  const { done: introDone, dockY, setDockY } = useIntroDock();
  useEffect(() => () => setDockY(null), [setDockY]);
  const dockSlotRef = useRef<React.ComponentRef<typeof View>>(null);
  const measureDockSlot = useCallback(() => {
    requestAnimationFrame(() => {
      dockSlotRef.current?.measureInWindow(
        (_x: number, y: number, _w: number, h: number) => {
          if (y > 0 && h > 0) {
            setDockY(y + h / 2);
          }
        },
      );
    });
  }, [setDockY]);
  useEffect(() => {
    measureDockSlot();
  }, [height, bottomInset, measureDockSlot]);
  const reduced = useReducedMotion();
  const { width, fontScale } = useWindowDimensions();
  const [progress] = useState(() => new Animated.Value(0));
  const [revealing, setRevealing] = useState(false);
  useEffect(() => () => progress.stopAnimation(), [progress]);
  const barHeight = TAB_BAR_HEIGHT;
  const bottomGap = pinnedSpace(bottomInset, height < 680 ? 8 : 12);
  const { left, right } = useSafeAreaInsets();
  const sideGap = Math.max(
    width < 360 ? 8 : 16,
    (width - 580) / 2,
    pinnedSpace(Math.max(left, right), 0),
  );

  const path = usePathname();
  const selected = [
    "/",
    "/appointments",
    "/assistant",
    role === "Doctor" ? "/patients" : "/records",
    "/profile",
  ].indexOf(path);
  const [slot] = useState(() => new Animated.Value(Math.max(0, selected)));
  const stride = (width - sideGap * 2 - 14) / 5;
  const pillWidth = Math.min(48, stride - 6);
  // One size for all five: grows with the phone's font size until "Bloom AI" fills its tab in a wide font.
  const labelSize = Math.min(11 * fontScale, 14, (stride - 2) / 5.3);
  useEffect(() => {
    if (selected < 0) return;
    if (reduced) {
      slot.setValue(selected);
      return;
    }
    const slide = Animated.timing(slot, {
      toValue: selected,
      duration: 290,
      easing: Easing.bezier(0.22, 0.8, 0.28, 1),
      useNativeDriver: true,
    });
    slide.start();
    return () => slide.stop();
  }, [selected, reduced, slot]);

  const tabs = (
    <Tabs
      screenOptions={{
        headerShown: false,
        animation: reduced || revealing ? "none" : "fade",
        tabBarActiveTintColor: theme.green,
        tabBarInactiveTintColor: theme.muted,
        tabBarHideOnKeyboard: true,
        tabBarLabelPosition: "below-icon",
        tabBarLabel: ({ color, children }) => (
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={{
              color,
              fontSize: labelSize,
              lineHeight: Math.ceil(labelSize * 1.35),
              fontWeight: children === "Bloom AI" ? "700" : "600",
              marginTop: 3,
              // The whole tab; without it the library keeps 5 free on each side.
              width: stride - 2,
              maxWidth: stride - 2,
              textAlign: "center",
            }}
          >
            {children}
          </Text>
        ),
        tabBarActiveBackgroundColor: "transparent",
        // The sliding pill is the feedback; Android would add a dark grey ripple.
        tabBarButton: (props) => (
          <PlatformPressable {...props} android_ripple={{ color: null }} />
        ),
        tabBarBackground: () => (
          <View
            pointerEvents="none"
            style={{ alignItems: "center", top: -22.5 }}
          >
            {selected !== 2 && (
              <LinearGradient
                colors={[theme.bg + "00", theme.bg]}
                style={{
                  position: "absolute",
                  bottom: 29.5,
                  width,
                  height: 46,
                }}
              />
            )}
            <Svg width={120} height={25}>
              <Path
                d="M0 21.5 C28 21.5 30 1 60 1 S92 21.5 120 21.5 V25 H0Z"
                fill="#FFFFFF"
              />
              <Path
                d="M0 21.5 C28 21.5 30 1 60 1 S92 21.5 120 21.5"
                stroke="#DAE8E3"
                fill="none"
              />
            </Svg>
            {selected >= 0 && (
              <Animated.View
                style={{
                  position: "absolute",
                  top: 30.5,
                  opacity: slot.interpolate({
                    inputRange: [1.6, 2, 2.4],
                    outputRange: [1, 0, 1],
                    extrapolate: "clamp",
                  }),
                  width: pillWidth,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: "rgba(65, 190, 157, 0.13)",
                  borderColor: "rgba(61, 169, 143, 0.10)",
                  borderWidth: 1,
                  transform: [
                    {
                      translateX: slot.interpolate({
                        inputRange: [0, 4],
                        outputRange: [-2 * stride, 2 * stride],
                      }),
                    },
                    {
                      translateY: slot.interpolate({
                        inputRange: [1, 2, 3],
                        outputRange: [0, -12, 0],
                        extrapolate: "clamp",
                      }),
                    },
                  ],
                }}
              />
            )}
          </View>
        ),
        tabBarStyle: {
          height: barHeight,
          marginHorizontal: sideGap,
          marginTop: 26,
          marginBottom: bottomGap,
          paddingHorizontal: 6,
          paddingBottom: 4,
          paddingTop: 4,
          borderRadius: barHeight / 2,
          borderWidth: 1,
          borderTopWidth: 1,
          borderColor: "#DAE8E3",
          borderTopColor: "#DAE8E3",
          backgroundColor: "#FFFFFF",
          shadowColor: "#123E36",
          shadowOffset: { width: 0, height: 5 },
          shadowOpacity: 0.1,
          shadowRadius: 12,
          elevation: 7,
        },
        tabBarItemStyle: {
          overflow: "hidden",
          marginHorizontal: 1,
          borderRadius: 30,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: ({ color }) => <Icon name="grid-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="appointments"
        options={{
          title: ["Doctor", "Nurse"].includes(role) ? "Visits" : "Care",
          tabBarIcon: ({ color }) => (
            <Icon name="calendar-outline" color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="assistant"
        listeners={({ navigation }) => ({
          tabPress: (event) => {
            if (reduced || navigation.isFocused() || event.defaultPrevented)
              return;
            event.preventDefault();
            if (revealing) return;
            progress.setValue(0);
            setRevealing(true);
            Animated.timing(progress, {
              toValue: 1,
              duration: 440,
              easing: Easing.bezier(0.34, 0.04, 0.38, 1),
              useNativeDriver: true,
            }).start(({ finished }) => {
              if (!finished) return;
              navigation.navigate("assistant");
              Animated.timing(progress, {
                toValue: 2,
                duration: 420,
                easing: Easing.inOut(Easing.sin),
                useNativeDriver: true,
              }).start(() => setRevealing(false));
            });
          },
        })}
        options={{
          title: "Bloom AI",
          tabBarItemStyle: { overflow: "visible" },
          tabBarIcon: ({ focused }) => (
            <View
              style={{
                width: 52,
                height: 28,
                alignItems: "center",
                justifyContent: "flex-end",
                overflow: "visible",
              }}
            >
              <View
                ref={dockSlotRef}
                onLayout={measureDockSlot}
                style={{
                  position: "absolute",
                  top: -25,
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  backgroundColor: focused ? "#E9F8F3" : "#FFFFFF",
                  borderWidth: 1,
                  borderColor: focused ? "#B5E3D7" : "#E4ECE8",
                  shadowColor: "#0F2A22",
                  shadowOffset: { width: 0, height: 2 },
                  shadowOpacity: 0.08,
                  shadowRadius: 5,
                  elevation: 5,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Image
                  source={
                    introDone
                      ? require("../../../assets/intro_tile_icon.png")
                      : require("../../../assets/bloom_ai_outline_placeholder.png")
                  }
                  style={{
                    width: introDone ? 40 : 34,
                    height: introDone ? 40 : 34,
                    opacity: introDone ? 1 : 0.7,
                  }}
                  resizeMode="contain"
                />
              </View>
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="records"
        options={{
          title: "Records",
          href: role === "Doctor" ? null : undefined,
          tabBarIcon: ({ color }) => (
            <Icon name="folder-open-outline" color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="patients"
        options={{
          title: "Patients",
          href: role === "Doctor" ? undefined : null,
          tabBarIcon: ({ color }) => (
            <Icon name="people-outline" color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color }) => (
            <Icon name="person-outline" color={color} />
          ),
        }}
      />
      <Tabs.Screen name="onboarding" options={{ href: null }} />
    </Tabs>
  );

  const originY = dockY ?? height - bottomGap - barHeight / 2 - 22;
  const reach = Math.hypot(width / 2, Math.max(originY, height - originY));
  const radius = 128;
  const solidEdge = 0.88;

  return (
    <>
      {tabs}
      {revealing && (
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: "absolute",
            inset: 0,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 12,
            elevation: 12,
            opacity: progress.interpolate({
              inputRange: [1, 2],
              outputRange: [1, 0],
              extrapolate: "clamp",
            }),
          }}
        >
          <Animated.View
            style={{
              position: "absolute",
              left: width / 2 - radius,
              top: originY - radius,
              transform: [
                {
                  scale: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [22 / radius, reach / (radius * solidEdge)],
                    extrapolate: "clamp",
                  }),
                },
              ],
            }}
          >
            <Svg width={radius * 2} height={radius * 2}>
              <Defs>
                <RadialGradient id="bloomWipe" cx="50%" cy="50%" r="50%">
                  <Stop offset="0" stopColor={theme.bg} />
                  <Stop offset={solidEdge} stopColor={theme.mint} />
                  <Stop offset="1" stopColor={theme.mint} stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Circle
                cx={radius}
                cy={radius}
                r={radius}
                fill="url(#bloomWipe)"
              />
            </Svg>
          </Animated.View>
          <Animated.Image
            source={require("../../../assets/bloom_emblem_unified.png")}
            resizeMode="contain"
            style={{
              width: 96,
              height: 96,
              opacity: progress.interpolate({
                inputRange: [0.5, 0.95, 1.36],
                outputRange: [0, 1, 0],
                extrapolate: "clamp",
              }),
            }}
          />
        </Animated.View>
      )}
    </>
  );
}
