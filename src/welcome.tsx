import React, { useEffect, useState } from "react";
import {
  Animated,
  Easing,
  Image,
  PanResponder,
  Platform,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AuthLayout } from "./auth-layout";
import { IntroTargetLogo } from "./branding";
import {
  Body,
  Button,
  Entrance,
  Icon,
  Touch,
  theme,
  useReducedMotion,
  type IconName,
} from "./components";
import { useClinic } from "./store";

const key = "bloom-welcome-complete-v1";
const pages: {
  eyebrow: string;
  title: string;
  description: string;
  icon: IconName;
  points: string[];
  image: number;
}[] = [
  {
    eyebrow: "CARE, CLOSER TO HOME",
    title: "A little support.\nA lot more peace of mind.",
    description:
      "Request doctor and nurse visits, follow appointments, and keep your care plan together.",
    icon: "calendar-outline",
    points: ["Home visit requests", "Care updates in one place"],
    image: require("../assets/welcome-home-visits.png"),
  },
  {
    eyebrow: "YOUR EVERYDAY HEALTH",
    title: "Keep the small things\nin good hands.",
    description:
      "Track your medicines and daily doses. Keep reports and prescriptions ready for your next visit.",
    icon: "medical-outline",
    points: ["Medicine and dose tracking", "Reports when you need them"],
    image: require("../assets/welcome-daily-health-v2.png"),
  },
  {
    eyebrow: "CONNECTED, WITH YOUR CONSENT",
    title: "Your care circle.\nYour choice.",
    description:
      "Let an assigned care team support you, and choose whether family can access your care space.",
    icon: "people-outline",
    points: ["Private health documents", "You control family sharing"],
    image: require("../assets/welcome-family-circle.png"),
  },
];

export function GentleMotion({ children }: { children: React.ReactNode }) {
  const [value] = useState(() => new Animated.Value(0));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      value.setValue(0);
      return;
    }
    const motion = Animated.loop(
      Animated.sequence([
        Animated.timing(value, {
          toValue: 1,
          duration: 2600,
          useNativeDriver: Platform.OS !== "web",
        }),
        Animated.timing(value, {
          toValue: 0,
          duration: 2600,
          useNativeDriver: Platform.OS !== "web",
        }),
      ]),
    );
    motion.start();
    return () => motion.stop();
  }, [reduced, value]);
  return (
    <Animated.View
      style={{
        transform: [
          {
            translateY: value.interpolate({
              inputRange: [0, 1],
              outputRange: [0, -5],
            }),
          },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}

export function WelcomeGate({ children }: { children: React.ReactNode }) {
  const { state } = useClinic();
  const [seen, setSeen] = useState<boolean | null>(null);
  const [page, setPage] = useState(0);
  const { height, width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [drag] = useState(() => new Animated.Value(0));
  const last = pages.length - 1;

  // Slide the current page out, switch, and slide the next one in from the other side.
  function go(step: 1 | -1) {
    const next = page + step;
    if (next < 0 || next > last) return;
    if (reduced) {
      drag.setValue(0);
      setPage(next);
      return;
    }
    Animated.timing(drag, {
      toValue: -step * width,
      duration: 170,
      easing: Easing.in(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
    }).start(() => {
      setPage(next);
      drag.setValue(step * width * 0.4);
      Animated.spring(drag, {
        toValue: 0,
        speed: 16,
        bounciness: 3,
        useNativeDriver: Platform.OS !== "web",
      }).start();
    });
  }
  // Rebuilt each render so it sees the current page; dragging only moves an Animated value, so no render happens mid-gesture.
  const swipe = PanResponder.create({
    // Claim only clearly horizontal drags, so taps and vertical scrolling still work.
    onMoveShouldSetPanResponder: (_e, g) =>
      Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderMove: (_e, g) => {
      const atEdge = (page === 0 && g.dx > 0) || (page === last && g.dx < 0);
      drag.setValue(atEdge ? g.dx * 0.25 : g.dx);
    },
    onPanResponderRelease: (_e, g) => {
      if ((g.dx < -60 || g.vx < -0.5) && page < last) return go(1);
      if ((g.dx > 60 || g.vx > 0.5) && page > 0) return go(-1);
      Animated.spring(drag, {
        toValue: 0,
        speed: 18,
        bounciness: 4,
        useNativeDriver: Platform.OS !== "web",
      }).start();
    },
    onPanResponderTerminate: () =>
      Animated.spring(drag, {
        toValue: 0,
        useNativeDriver: Platform.OS !== "web",
      }).start(),
  });
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(key)
      .then((value) => {
        if (active) setSeen(value === "yes");
      })
      .catch(() => {
        if (active) setSeen(false);
      });
    return () => {
      active = false;
    };
  }, []);
  function finish() {
    setSeen(true);
    void AsyncStorage.setItem(key, "yes").catch(() => {});
  }
  if (state.session || seen) return <>{children}</>;
  if (seen === null) return null;
  const content = pages[page];
  const compact = height < 700;
  return (
    <AuthLayout>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <IntroTargetLogo size={38} />
          <Text
            style={{ color: theme.ink, fontWeight: "800", letterSpacing: 1 }}
          >
            MED BLOOM
          </Text>
        </View>
        <Touch
          label="Skip introduction"
          onPress={finish}
          style={{
            backgroundColor: "white",
            borderRadius: 999,
            borderWidth: 1,
            borderColor: theme.border,
            paddingHorizontal: 16,
            paddingVertical: 8,
            shadowColor: "#0F2A22",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.06,
            shadowRadius: 4,
            elevation: 1,
          }}
        >
          <Text style={{ color: theme.ink, fontWeight: "700", fontSize: 13 }}>
            Skip
          </Text>
        </Touch>
      </View>
      <View
        {...swipe.panHandlers}
        style={{ flex: 1, justifyContent: "center" }}
      >
        <Entrance>
          <Animated.View
            style={{
              gap: 12,
              transform: [{ translateX: drag }],
              opacity: drag.interpolate({
                inputRange: [-width, 0, width],
                outputRange: [0.2, 1, 0.2],
              }),
            }}
          >
            <View
              style={{
                borderRadius: 30,
                overflow: "hidden",
                backgroundColor: theme.mint,
              }}
            >
              <Image
                source={content.image}
                style={{
                  width: "100%",
                  height: Math.min(260, Math.max(110, height * 0.27)),
                }}
                resizeMode="cover"
              />
              <View
                style={{
                  position: "absolute",
                  bottom: 14,
                  left: 14,
                  right: 14,
                }}
              >
                <GentleMotion>
                  <View
                    style={{
                      backgroundColor: "#FFFFFFF2",
                      borderRadius: 18,
                      padding: 12,
                      flexDirection: "row",
                      gap: 10,
                      alignItems: "center",
                    }}
                  >
                    <Icon name={content.icon} />
                    <Text
                      style={{
                        color: theme.green,
                        fontWeight: "700",
                        flexShrink: 1,
                      }}
                    >
                      {content.points[0]}
                    </Text>
                    <Icon name="checkmark-circle" size={18} />
                  </View>
                </GentleMotion>
              </View>
            </View>
            <View style={{ gap: compact ? 8 : 12 }}>
              <Text
                style={{
                  color: theme.green,
                  fontSize: 10,
                  fontWeight: "800",
                  letterSpacing: 1.8,
                }}
              >
                {content.eyebrow}
              </Text>
              <Text
                accessibilityRole="header"
                style={{
                  color: theme.ink,
                  fontSize: compact ? 25 : 31,
                  lineHeight: compact ? 31 : 38,
                  fontWeight: "800",
                  letterSpacing: -0.7,
                }}
              >
                {content.title}
              </Text>
              <Body muted>{content.description}</Body>
              {!compact && (
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  <Icon name="checkmark-circle-outline" size={17} />
                  <Text style={{ color: theme.muted, fontSize: 13 }}>
                    {content.points[1]}
                  </Text>
                </View>
              )}
            </View>
          </Animated.View>
        </Entrance>
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingVertical: 4,
        }}
      >
        <View
          accessibilityLabel={`Introduction page ${page + 1} of 3`}
          style={{ flexDirection: "row", gap: 7 }}
        >
          {pages.map((_, i) => (
            <View
              key={i}
              style={{
                width: i === page ? 25 : 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: i === page ? theme.green : "#CCDCD6",
              }}
            />
          ))}
        </View>
        <Text style={{ color: theme.muted, fontSize: 12 }}>
          0{page + 1} / 03
        </Text>
      </View>
      <Button
        title={page === last ? "Get started" : "Next"}
        icon="arrow-forward"
        onPress={() => (page === last ? finish() : go(1))}
      />
      {page > 0 && (
        <Touch
          label="Previous introduction page"
          onPress={() => go(-1)}
          style={{ alignItems: "center", padding: 8 }}
        >
          <Text style={{ color: theme.muted }}>Back</Text>
        </Touch>
      )}
      <Text style={{ textAlign: "center", color: theme.muted, fontSize: 11 }}>
        Your care, connected.
      </Text>
    </AuthLayout>
  );
}
