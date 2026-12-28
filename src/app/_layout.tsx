import React, { useCallback, useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import { ClerkProvider } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { cloudMode, clerkKey, configurationError } from "../cloud-config";
import { CloudClinicProvider } from "../cloud-store";
import * as SplashScreen from "expo-splash-screen";
import { Stack, useIsFocused, usePathname, useSegments } from "expo-router";
import { NavigationBar } from "expo-navigation-bar";
import { StatusBar } from "expo-status-bar";
import { ChatProvider } from "../chat/use-chat";
import { ClinicProvider, useClinic } from "../store";
import { MedicineReminderProvider } from "../medicine-reminders";
import {
  IntroDoneProvider,
  IntroLogoTargetContext,
  type IntroLogoBounds,
} from "../branding";
import { lockPortrait } from "../calls/screen";
import { StartupLoader } from "../components/startup-loader";
import { AuthLayoutReadyContext } from "../auth-layout";
import { ClinicToast, theme, useReducedMotion } from "../components";

function WebStackScene({
  children,
  enabled,
}: React.PropsWithChildren<{ enabled: boolean }>) {
  const focused = useIsFocused();
  const scene = React.useRef<React.ComponentRef<typeof View>>(null);
  const visited = React.useRef(false);
  const active = React.useRef(false);
  React.useLayoutEffect(() => {
    const entering = focused && !active.current;
    active.current = focused;
    if (!entering) return;
    const returning = visited.current;
    visited.current = true;
    const element = scene.current as unknown as HTMLElement | null;
    if (
      !enabled ||
      !element?.animate ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const animation = element.animate(
      [
        { opacity: 0.62, transform: `translateX(${returning ? -18 : 24}px)` },
        { opacity: 1, transform: "translateX(0)" },
      ],
      {
        duration: returning ? 240 : 280,
        easing: "cubic-bezier(.22,.68,.25,1)",
      },
    );
    return () => animation.cancel();
  }, [focused, enabled]);
  return (
    <View ref={scene} style={{ flex: 1 }}>
      {children}
    </View>
  );
}
export default function RootLayout() {
  if (configurationError)
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          padding: 28,
          backgroundColor: theme.bg,
        }}
      >
        <Text style={{ fontSize: 24, color: theme.ink, marginBottom: 14 }}>
          Cloud setup required
        </Text>
        <Text style={{ color: theme.muted, lineHeight: 24 }}>
          {configurationError}
        </Text>
      </View>
    );
  if (cloudMode)
    return (
      <ClerkProvider publishableKey={clerkKey} tokenCache={tokenCache}>
        <CloudClinicProvider>
          <ChatProvider>
            <AppNavigation />
          </ChatProvider>
        </CloudClinicProvider>
      </ClerkProvider>
    );
  return (
    <ClinicProvider>
      <ChatProvider>
        <AppNavigation />
      </ChatProvider>
    </ClinicProvider>
  );
}
function AppNavigation() {
  const reduced = useReducedMotion();
  const { ready } = useClinic();
  const pathname = usePathname();
  const segments = useSegments();
  const [authLayoutReady, setAuthLayoutReady] = useState(false);
  const markAuthLayoutReady = useCallback(() => setAuthLayoutReady(true), []);
  const waitingForLayout =
    (pathname === "/" && segments[0] !== "(tabs)") ||
    (pathname === "/sign-in" && !authLayoutReady);
  const [layoutWaitExpired, setLayoutWaitExpired] = useState(false);
  useEffect(() => {
    if (!ready || !waitingForLayout) return;
    const timeout = setTimeout(() => setLayoutWaitExpired(true), 2000);
    return () => clearTimeout(timeout);
  }, [ready, waitingForLayout]);
  const destinationReady = !waitingForLayout || layoutWaitExpired;
  const [logoTarget, setLogoTarget] = useState<IntroLogoBounds>();
  const [introDone, setIntroDone] = useState(false);

  const handleIntroComplete = useCallback(() => {
    setIntroDone(true);
  }, []);

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
    lockPortrait();
  }, []);

  // These routes skip the intro. Emergency help must never wait behind it.
  const skipIntro =
    pathname === "/sso-callback" ||
    pathname === "/calendar-callback" ||
    (cloudMode && pathname === "/sos");
  const [dismissed, setDismissed] = useState(skipIntro);
  useEffect(() => {
    if (!skipIntro) return;
    const frame = requestAnimationFrame(() => setDismissed(true));
    return () => cancelAnimationFrame(frame);
  }, [skipIntro]);
  const dismissIntro = useCallback(() => setDismissed(true), []);

  return (
    <MedicineReminderProvider>
      <IntroDoneProvider done={dismissed}>
        <View style={{ flex: 1 }}>
          <StatusBar style="dark" />
          <NavigationBar style="dark" />
          <AuthLayoutReadyContext.Provider
            value={
              !dismissed && pathname === "/sign-in"
                ? markAuthLayoutReady
                : undefined
            }
          >
            <IntroLogoTargetContext.Provider
              value={
                !dismissed && pathname === "/sign-in" ? setLogoTarget : null
              }
            >
              <Stack
                screenLayout={
                  Platform.OS === "web"
                    ? ({ children, route }) => (
                        <WebStackScene
                          enabled={
                            dismissed &&
                            !reduced &&
                            route.name !== "index" &&
                            route.name !== "sso-callback"
                          }
                        >
                          {children}
                        </WebStackScene>
                      )
                    : undefined
                }
                screenOptions={{
                  headerShown: false,
                  animation:
                    dismissed && !reduced ? "slide_from_right" : "none",
                  contentStyle: { backgroundColor: theme.bg },
                }}
              >
                <Stack.Screen name="index" />
                <Stack.Screen name="(tabs)" />
                <Stack.Screen
                  name="sos"
                  options={{
                    presentation: "modal",
                    animation: reduced ? "none" : "slide_from_bottom",
                  }}
                />
              </Stack>
            </IntroLogoTargetContext.Provider>
          </AuthLayoutReadyContext.Provider>
          <ClinicToast />
          {!dismissed && !skipIntro && (
            <StartupLoader
              logoTarget={pathname === "/sign-in" ? logoTarget : undefined}
              ready={ready && destinationReady}
              onDismiss={dismissIntro}
              complete={introDone}
              onIntroComplete={handleIntroComplete}
            />
          )}
        </View>
      </IntroDoneProvider>
    </MedicineReminderProvider>
  );
}
