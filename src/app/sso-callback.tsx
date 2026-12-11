import { postLoginRoute } from "../login-routing";
import { useLoginAudience } from "../login-audience";
import React, { useEffect, useRef, useState } from "react";
import { useSignIn, useSignUp } from "@clerk/expo/legacy";
import { useAuth } from "@clerk/expo";
import { Redirect, router } from "expo-router";
import { Platform, Text, View } from "react-native";
import { useClinic } from "../store";
import { useAuthFlow } from "../auth-flow";
import { AuthLayout } from "../auth-layout";
import { BloomLogo } from "../branding";
import { Body, Button, theme } from "../components";

export default function Callback() {
  const { audience } = useLoginAudience();
  const { isSignedIn } = useAuth();
  const { state, ready, cloud } = useClinic();
  const flow = useAuthFlow();
  const { isLoaded: signInLoaded, signIn, setActive } = useSignIn();
  const { isLoaded: signUpLoaded, signUp } = useSignUp();
  const started = useRef(false);
  const [callbackError, setCallbackError] = useState("");
  useEffect(() => {
    if (
      Platform.OS !== "web" ||
      isSignedIn ||
      started.current ||
      !signInLoaded ||
      !signUpLoaded
    )
      return;
    started.current = true;
    async function complete() {
      if (!signInLoaded || !signUpLoaded) return;
      const nonce = new URL(window.location.href).searchParams.get(
        "rotating_token_nonce",
      );
      const attempt = await signIn.reload(
        nonce ? { rotatingTokenNonce: nonce } : undefined,
      );
      const session =
        attempt.firstFactorVerification?.status === "transferable"
          ? (await signUp.create({ transfer: true })).createdSessionId
          : attempt.createdSessionId;
      if (!session)
        throw new Error("Google did not create a session. Please try again.");
      await setActive({ session });
    }
    void complete().catch(() =>
      setCallbackError("Google sign-in could not complete. Please try again."),
    );
  }, [isSignedIn, signIn, signInLoaded, signUp, signUpLoaded, setActive]);

  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), 30000);
    return () => clearTimeout(timer);
  }, []);
  if (state.session)
    return (
      <Redirect
        href={
          audience === "Admin"
            ? "/verification-review"
            : postLoginRoute(state.session, state.onboarded, audience)
        }
      />
    );
  if (!flow.busy && !isSignedIn && flow.error)
    return <Redirect href="/sign-in" />;
  return (
    <AuthLayout>
      <View style={{ alignItems: "center", gap: 16 }}>
        <BloomLogo size={72} />
        <Text style={{ color: theme.ink, fontSize: 24, fontWeight: "700" }}>
          {isSignedIn ? "Opening your care space" : "Completing Google sign-in"}
        </Text>
        <Body muted>
          {callbackError ||
            cloud?.error ||
            (timedOut
              ? "The callback has not completed. Check that bloommed://sso-callback is allowlisted in your Clerk development instance."
              : "Please wait while we finish connecting your account.")}
        </Body>
      </View>
      {isSignedIn && ready && !!cloud?.error && (
        <Button
          title="Retry care connection"
          onPress={() => void cloud.refresh()}
        />
      )}
      {(timedOut || callbackError) && (
        <Button
          title="Back to sign-in"
          secondary
          onPress={() => router.replace("/sign-in")}
        />
      )}
    </AuthLayout>
  );
}
