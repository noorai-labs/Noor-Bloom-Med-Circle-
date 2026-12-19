import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  Modal,
  Platform,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { isRunningInExpoGo } from "expo";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { useAuth } from "@clerk/expo";
import { useSignIn, useSignUp } from "@clerk/expo/legacy";
import { useSignInWithGoogle } from "@clerk/expo/google";
import { Link, Redirect, router } from "expo-router";
import * as AuthSession from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import { Role, roles } from "../clinic";
import { useClinic } from "../store";
import {
  Body,
  Button,
  Card,
  Entrance,
  ErrorBanner,

  theme,
  Title,
} from "../components";
import { setAuthFlow, useAuthFlow } from "../auth-flow";
import { ConnectionArt } from "../connection-art";
import { AuthLayout } from "../auth-layout";
import {
  AuthBrandHeader,
  AuthFooter,
  AuthSignInShell,
  RoleChooserModal,
  setPortalRole,
  usePortalRole,
} from "../auth-chrome";
import { setLoginAudience, useLoginAudience } from "../login-audience";
import { postLoginRoute } from "../login-routing";
import { waitForAuthRedirect } from "../auth-redirect";

const GOOGLE_RECOVERY_URL = "https://accounts.google.com/signin/recovery";
// Native account picker only where it can work: Android, with the Google web client ID set.
const NATIVE_GOOGLE =
  Platform.OS === "android" &&
  !!process.env.EXPO_PUBLIC_CLERK_GOOGLE_WEB_CLIENT_ID;

export function GoogleLogin() {
  const { height } = useWindowDimensions();
  const { state, cloud } = useClinic();
  const { isSignedIn, isLoaded, userId } = useAuth();
  const {
    signIn: clerkSignIn,
    setActive,
    isLoaded: signInLoaded,
  } = useSignIn();
  const { signUp, isLoaded: signUpLoaded } = useSignUp();
  const { startGoogleAuthenticationFlow } = useSignInWithGoogle();
  const { busy, error } = useAuthFlow();
  const { audience, ready: audienceReady } = useLoginAudience();
  const portalRole = usePortalRole();
  const [choosing, setChoosing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retried, setRetried] = useState(false);
  const unreachable = /failed to fetch|network|could not connect|timed out|unreachable|load failed|reach the care server/i.test(cloud?.error || "");

  async function retryCareSpace() {
    if (!cloud || retrying || busy) return;
    setRetrying(true);
    setAuthFlow({ busy: false, error: "" });
    try {
      await cloud.refresh();
    } catch {
      // Keep the recovery message in the card if refresh rejects.
    } finally {
      setRetried(true);
      setRetrying(false);
    }
  }
  const [helpOpen, setHelpOpen] = useState(false);

  const expoGo =
    Platform.OS !== "web" &&
    (isRunningInExpoGo() ||
      Constants.executionEnvironment === ExecutionEnvironment.StoreClient);

  useEffect(() => {
    if (!audienceReady) return;
    if (portalRole !== audience) setPortalRole(audience);
  }, [audience, audienceReady, portalRole]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    void WebBrowser.warmUpAsync();
    return () => {
      void WebBrowser.coolDownAsync();
    };
  }, []);

  if (state.session) {
    if (!audienceReady) return null;
    return (
      <Redirect
        href={
          audience === "Admin"
            ? "/verification-review"
            : postLoginRoute(state.session, state.onboarded, audience)
        }
      />
    );
  }

  // Before sign-in every portal is just an entry intent (it picks the portal text and photo);
  // the server still decides the real role. Admin has its own entry in the ⋮ menu.
  const availableRoles: Role[] = roles.filter((r) => r !== "Admin");

  function selectRole(next: Role) {
    setPortalRole(next);
    void setLoginAudience(next).catch(() => {});
  }

  async function signIn() {
    if (expoGo) {
      setAuthFlow({
        busy: false,
        error: "Google sign-in requires the installed MedBloom APK.",
      });
      return;
    }
    if (busy || !isLoaded) return;
    setAuthFlow({ busy: true, error: "" });
    let failureMessage = "";
    try {
      // Android: the system account-picker sheet. Needs the Google web client ID and a build
      // with @clerk/expo-google-signin; otherwise fall through to the browser flow below.
      if (NATIVE_GOOGLE) {
        try {
          const native = await startGoogleAuthenticationFlow();
          if (native.createdSessionId && native.setActive) {
            await native.setActive({ session: native.createdSessionId });
            return;
          }
        } catch (failure) {
          const code = (failure as { code?: string }).code;
          if (code === "SIGN_IN_CANCELLED" || code === "-5") return;
          if (__DEV__)
            console.warn(
              "[Google sign-in] account picker unavailable, using browser:",
              code || failure,
            );
        }
      }
      const redirectUrl =
        Platform.OS === "web"
          ? new URL("/sso-callback", window.location.origin).href
          : AuthSession.makeRedirectUri({
              scheme: "bloommed",
              path: "sso-callback",
            });
      if (__DEV__) console.info("[Google sign-in] callback:", redirectUrl);
      // Same steps as Clerk's useSSO, but with a browser wait that survives Android's
      // "app active before redirect" race (see waitForAuthRedirect).
      if (!signInLoaded || !signUpLoaded) return;
      await clerkSignIn.create({
        strategy: "oauth_google",
        redirectUrl,
        oidcPrompt: "select_account",
      });
      const googleUrl =
        clerkSignIn.firstFactorVerification.externalVerificationRedirectURL;
      if (!googleUrl) throw new Error("Google sign-in could not start.");
      if (Platform.OS === "web") {
        window.location.assign(googleUrl.toString());
        return;
      }
      const callbackUrl = await waitForAuthRedirect(
        googleUrl.toString(),
        redirectUrl,
      );
      if (!callbackUrl) {
        failureMessage = "Google sign-in was closed. Please try again.";
        return;
      }
      await clerkSignIn.reload({
        rotatingTokenNonce:
          new URL(callbackUrl).searchParams.get("rotating_token_nonce") ?? "",
      });
      if (clerkSignIn.firstFactorVerification.status === "transferable")
        await signUp.create({ transfer: true });
      const sessionId = signUp.createdSessionId ?? clerkSignIn.createdSessionId;
      if (sessionId) {
        await setActive({ session: sessionId });
      } else {
        const missing = signUp.missingFields?.join(", ");
        failureMessage = missing
          ? "Google sign-up needs: " +
            missing +
            ". Review required fields in Clerk."
          : "Google did not create a session (" +
            (clerkSignIn.status || signUp.status || "callback incomplete") +
            "). Please try again.";
      }
    } catch (failure) {
      const details = failure as {
        errors?: { code?: string; longMessage?: string; message?: string }[];
      };
      const first = details.errors?.[0];
      if (__DEV__)
        console.warn("[Google sign-in] error code:", first?.code || "unknown");
      failureMessage =
        first?.longMessage ||
        first?.message ||
        (failure instanceof Error
          ? failure.message
          : "Google sign-in could not complete.");
    } finally {
      setAuthFlow({ busy: false, error: failureMessage });
    }
  }

  async function selectSpace(id: string) {
    setAuthFlow({ busy: true, error: "" });
    try {
      if (!cloud)
        throw new Error("Your care space connection is not ready. Try again.");
      await cloud.select(id);
      setAuthFlow({ busy: false, error: "" });
    } catch (failure) {
      setAuthFlow({
        busy: false,
        error:
          failure instanceof Error
            ? failure.message
            : "Could not open your care space. Try again.",
      });
    }
  }

  function openPersonalSpace() {
    if (busy || !userId) return;
    void selectSpace(`personal_${userId}`);
  }

  function handleSignOut() {
    void cloud?.signOut().catch((failure) =>
      setAuthFlow({
        busy: false,
        error:
          failure instanceof Error
            ? failure.message
            : "Could not sign out. Try again.",
      }),
    );
  }

  const displayRole: Role = audience;

  return (
    <AuthLayout>
      {isSignedIn ? (
        <>
          <AuthBrandHeader />
          <Entrance>
            {cloud?.error || retrying ? (
              <Card style={{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingHorizontal: 22, paddingTop: 32, paddingBottom: 12, gap: 12 }}>
                <View style={{ gap: 10 }}>
                  <ConnectionArt connecting={retrying} />
                  <Text accessibilityRole="header" accessibilityLiveRegion="polite"
                    style={{ color: theme.ink, textAlign: "center", fontSize: 22, lineHeight: 28, fontWeight: "700", letterSpacing: -0.45 }}>
                    {retrying ? "Reconnecting…" : unreachable ? "Unable to connect" : "Something went wrong"}
                  </Text>
                  <Body muted style={{ textAlign: "center", marginBottom: 12, maxWidth: 280, alignSelf: "center" }}>
                    {retrying
                      ? "Please wait while we open your care space."
                      : unreachable
                        ? retried
                          ? "We still can’t connect. Please try again in a few minutes."
                          : "We couldn’t reach the server. Check your connection or try again later."
                        : "We couldn’t load your care space. Please try again later."}
                  </Body>
                </View>
                <View style={{ gap: 8 }}>
                  <Button
                    title="Try again"
                    icon="refresh-outline"
                    loading={retrying}
                    loadingTitle="Trying again…"
                    disabled={busy}
                    onPress={() => void retryCareSpace()}
                  />
                  {!unreachable && !retrying && <Button
                    title="Open personal care space"
                    secondary
                    disabled={busy || retrying || !userId}
                    onPress={openPersonalSpace}
                  />}
                </View>
                <Pressable accessibilityRole="button" disabled={busy || retrying} onPress={handleSignOut} style={({pressed}) => ({alignSelf:"center",minHeight:44,justifyContent:"center",paddingHorizontal:20,opacity:pressed || busy || retrying ? 0.5 : 1})}>
                  <Text style={{color:theme.muted,fontSize:15,fontWeight:"600"}}>Sign out</Text>
                </Pressable>
                {!!error && (
                  <ErrorBanner
                    message={error}
                    onDismiss={() => setAuthFlow({ busy: false, error: "" })}
                  />
                )}
              </Card>
            ) : (
              <Card style={{ borderRadius: 24, padding: 20, gap: 16 }}>
                <Title small>Connect your care space</Title>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingVertical: 6,
                  }}
                >
                  <ActivityIndicator color={theme.green} size="small" />
                  <Body muted style={{ flexShrink: 1 }}>
                    Loading your cloud care space…
                  </Body>
                </View>
                <Button
                  title="Retry connection"
                  onPress={() => void cloud?.refresh()}
                />
                <Button
                  title="Open my personal care space"
                  secondary
                  icon="person-outline"
                  disabled={busy || !userId}
                  onPress={openPersonalSpace}
                />
                <Button
                  title="Sign out"
                  outline
                  icon="log-out-outline"
                  onPress={handleSignOut}
                />
                {!!error && (
                  <ErrorBanner
                    message={error}
                    onDismiss={() => setAuthFlow({ busy: false, error: "" })}
                  />
                )}
              </Card>
            )}
          </Entrance>
          <AuthFooter note="Your care, kept private." />
        </>
      ) : (
        <AuthSignInShell
          role={displayRole}
          height={height}
          busy={busy}
          actionsDisabled={!isLoaded || !audienceReady}
          googleTitle={busy ? "Opening Google…" : "Continue with Google"}
          notice={
            expoGo
              ? "Google sign-in needs the installed MedBloom development app; Expo Go cannot complete this callback."
              : undefined
          }
          error={error}
          onDismissError={() => setAuthFlow({ busy: false, error: "" })}
          onRoleChange={selectRole}
          onOpenMoreRoles={() => setChoosing(true)}
          onAdminLogin={() => selectRole("Admin")}
          onGooglePress={signIn}
          onEmailPress={() => router.push("/email-sign-in")}
          onCreateAccountPress={() => router.push("/email-sign-up")}
          onHelpPress={() => setHelpOpen(true)}
          footerNote="Your care, kept private."
        />
      )}

      <RoleChooserModal
        availableRoles={availableRoles}
        visible={choosing}
        role={displayRole}
        onSelect={selectRole}
        onClose={() => setChoosing(false)}
      />

      <Modal
        visible={helpOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setHelpOpen(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#162C3580",
            justifyContent: "center",
            padding: 24,
          }}
        >
          <Card style={{ maxHeight: "85%", borderRadius: 24, padding: 20 }}>
            <ScrollView>
              <View style={{ gap: 14 }}>
                <Title small>Get back to your care space</Title>
                <Body>
                  Use the same Google account you originally used with BLOOM
                  MED. A different account opens a separate care space.
                </Body>
                <Body muted>
                  Your Google password and account recovery are managed by
                  Google. MedBloom never asks you to share your password or
                  recovery codes.
                </Body>
                {Platform.OS === "web" ? (
                  <View style={{ gap: 8 }}>
                    <Link
                      href={GOOGLE_RECOVERY_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        backgroundColor: theme.green,
                        borderRadius: 16,
                        paddingVertical: 14,
                        paddingHorizontal: 18,
                        textAlign: "center",
                        color: "white",
                        fontSize: 15,
                        fontWeight: "700",
                      }}
                    >
                      Recover my Google account
                    </Link>
                    <Text
                      selectable
                      style={{
                        fontSize: 12,
                        color: theme.muted,
                        textAlign: "center",
                      }}
                    >
                      Or open directly: accounts.google.com/signin/recovery
                    </Text>
                  </View>
                ) : (
                  <Button
                    title="Recover my Google account"
                    onPress={() => {
                      void WebBrowser.openBrowserAsync(
                        GOOGLE_RECOVERY_URL,
                      ).catch(() => {
                        setHelpOpen(false);
                        setAuthFlow({
                          busy: false,
                          error:
                            "Could not open Google recovery. Visit accounts.google.com/signin/recovery in your browser.",
                        });
                      });
                    }}
                  />
                )}
                <Body muted>
                  If Google sign-in succeeds but your care space does not load,
                  use Retry connection. If you see a required-field error,
                  contact MedBloom support with the error text; do not send
                  identity documents or passwords.
                </Body>
              </View>
            </ScrollView>
            <Button
              title="Back to login"
              secondary
              onPress={() => setHelpOpen(false)}
            />
          </Card>
        </View>
      </Modal>
    </AuthLayout>
  );
}
