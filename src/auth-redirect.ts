import { AppState, Linking, Platform } from "react-native";
import * as WebBrowser from "expo-web-browser";

// How long "back in the app" waits for the redirect before counting as a cancel.
const REDIRECT_GRACE_MS = 1500;

/**
 * Opens the sign-in page in the browser and resolves with the redirect URL, or null if the user
 * closed the browser.
 *
 * On Android, expo-web-browser's openAuthSessionAsync races "app became active" against the
 * redirect URL. On some devices (seen on a POCO, Android 16) the app becomes active first, so a
 * completed Google sign-in reads as dismissed and no session is created. Here "active" only starts
 * a short grace period for the redirect to arrive.
 */
export function waitForAuthRedirect(
  authUrl: string,
  redirectUrl: string,
): Promise<string | null> {
  if (Platform.OS !== "android")
    return WebBrowser.openAuthSessionAsync(authUrl, redirectUrl).then(
      (result) => (result.type === "success" ? result.url : null),
    );

  return new Promise((resolve, reject) => {
    let done = false;
    let leftApp = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const finish = (error: unknown, url: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(grace);
      urlSubscription.remove();
      appSubscription.remove();
      if (error) reject(error);
      else resolve(url);
    };
    const urlSubscription = Linking.addEventListener("url", ({ url }) => {
      if (url.startsWith(redirectUrl)) finish(null, url);
    });
    const appSubscription = AppState.addEventListener("change", (state) => {
      // Only a return after actually leaving for the browser counts; ignore the first state echo.
      if (state !== "active") leftApp = true;
      else if (leftApp && !done) {
        clearTimeout(grace);
        grace = setTimeout(() => finish(null, null), REDIRECT_GRACE_MS);
      }
    });
    WebBrowser.openBrowserAsync(authUrl).catch((error) => finish(error, null));
  });
}
