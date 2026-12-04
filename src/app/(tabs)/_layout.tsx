import React, { useCallback, useEffect, useRef } from "react";
import { Image, useWindowDimensions, View } from "react-native";
import { Redirect, Tabs } from "expo-router";
import { useClinic } from "../../store";
import { cloudMode } from "../../cloud-config";
import { useLoginAudience } from "../../login-audience";
import { useIntroDock } from "../../branding";
import { Icon, theme } from "../../components";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  VoiceAgentProvider,
  useVoiceAgent,
} from "../../components/bloom-voice-agent";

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
    <VoiceAgentProvider>
      <TabNavigator
        role={state.session.role}
        height={height}
        bottomInset={insets.bottom}
      />
    </VoiceAgentProvider>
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
  const { toggleVoiceAgent } = useVoiceAgent();
  const { done: introDone, setDockY } = useIntroDock();
  useEffect(() => () => setDockY(null), [setDockY]);
  const dockSlotRef = useRef<React.ComponentRef<typeof View>>(null);
  const measureDockSlot = useCallback(() => {
    requestAnimationFrame(() => {
      dockSlotRef.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        if (y > 0 && h > 0) {
          setDockY(y + h / 2);
        }
      });
    });
  }, [setDockY]);
  useEffect(() => {
    measureDockSlot();
  }, [height, bottomInset, measureDockSlot]);
  const isSmallScreen = height < 680;
  const bottomPadding = bottomInset > 0 ? bottomInset : isSmallScreen ? 8 : 10;
  const barHeight =
    bottomInset > 0
      ? (isSmallScreen ? 60 : 64) + bottomInset
      : isSmallScreen
        ? 68
        : 72;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.green,
        tabBarInactiveTintColor: theme.muted,
        tabBarHideOnKeyboard: true,
        tabBarLabelPosition: "below-icon",
        tabBarStyle: {
          backgroundColor: "white",
          borderTopWidth: 0,
          height: barHeight,
          paddingTop: 4,
          paddingBottom: bottomPadding,
          shadowColor: "#64748B",
          shadowOffset: { width: 0, height: -4 },
          shadowOpacity: 0.12,
          shadowRadius: 10,
          elevation: 8,
          overflow: "visible",
        },
        tabBarBackground: () => (
          <View
            pointerEvents="none"
            style={{
              flex: 1,
              backgroundColor: "white",
              borderTopWidth: 1,
              borderTopColor: "#CBD5E1",
              alignItems: "center",
              overflow: "visible",
            }}
          >
            <Image
              source={require("../../../assets/tab_dock_dome.png")}
              style={{
                position: "absolute",
                top: -33,
                width: 116,
                height: 36,
              }}
              resizeMode="stretch"
            />
          </View>
        ),
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: "600",
          marginTop: 1,
          marginBottom: 2,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
          justifyContent: "center",
          alignItems: "center",
          maxWidth: 160,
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
        listeners={{
          tabPress: (e) => {
            e.preventDefault();
            toggleVoiceAgent();
          },
        }}
        options={{
          title: "Bloom AI",
          tabBarIcon: () => (
            <View
              style={{
                width: 52,
                height: 28,
                alignItems: "center",
                justifyContent: "flex-end",
                overflow: "visible",
              }}
            >
              {/* Centered highlighted circle + Bloom AI logo (outline placeholder until startup dock lands) */}
              <View
                ref={dockSlotRef}
                onLayout={measureDockSlot}
                style={{
                  position: "absolute",
                  top: -24,
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  backgroundColor: "white",
                  borderWidth: 1,
                  borderColor: "#E4ECE8",
                  shadowColor: "#0F2A22",
                  shadowOffset: { width: 0, height: 2 },
                  shadowOpacity: 0.12,
                  shadowRadius: 8,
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
                    width: introDone ? 44 : 34,
                    height: introDone ? 44 : 34,
                    opacity: introDone ? 1 : 0.7,
                  }}
                  resizeMode="contain"
                />
              </View>
            </View>
          ),
          tabBarLabelStyle: {
            fontSize: 11,
            fontWeight: "700",
            color: theme.green,
            marginTop: 2,
            marginBottom: 2,
          },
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
    </Tabs>
  );
}
