import React, { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { ClerkProvider } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { cloudMode, clerkKey, configurationError } from "../cloud-config";
import { CloudClinicProvider } from "../cloud-store";
import * as SplashScreen from "expo-splash-screen";
import { Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ClinicProvider, useClinic } from "../store";
import { MedicineReminderProvider } from "../medicine-reminders";
import {
  IntroDoneProvider,
  IntroLogoTargetContext,
  type IntroLogoBounds,
} from "../branding";
import { StartupLoader } from "../components/startup-loader";
import { AuthLayoutReadyContext } from "../auth-layout";
import { theme } from "../components";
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
          <AppNavigation />
        </CloudClinicProvider>
      </ClerkProvider>
    );
  return (
    <ClinicProvider>
      <AppNavigation />
    </ClinicProvider>
  );
}
function AppNavigation() {
  const { ready } = useClinic();
  const pathname = usePathname();
  const [authLayoutReady, setAuthLayoutReady] = useState(false);
  const markAuthLayoutReady = useCallback(() => setAuthLayoutReady(true), []);
  const destinationReady =
    pathname !== "/" && (pathname !== "/sign-in" || authLayoutReady);
  const [logoTarget, setLogoTarget] = useState<IntroLogoBounds>();
  const [introDone, setIntroDone] = useState(false);

  const handleIntroComplete = useCallback(() => {
    setIntroDone(true);
  }, []);

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  const [dismissed, setDismissed] = useState(false);
  const dismissIntro = useCallback(() => setDismissed(true), []);

  return (
    <MedicineReminderProvider>
      <IntroDoneProvider done={dismissed}>
        <View style={{ flex: 1 }}>
          <StatusBar style="dark" />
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
                screenOptions={{
                  headerShown: false,
                  animation: dismissed ? "slide_from_right" : "none",
                  contentStyle: { backgroundColor: theme.bg },
                }}
              >
                <Stack.Screen name="index" />
                <Stack.Screen name="(tabs)" />
                <Stack.Screen
                  name="sos"
                  options={{
                    presentation: "modal",
                    animation: "slide_from_bottom",
                  }}
                />
              </Stack>
            </IntroLogoTargetContext.Provider>
          </AuthLayoutReadyContext.Provider>
          {!dismissed && (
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
