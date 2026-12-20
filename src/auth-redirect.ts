import { AppState, Linking, Platform } from "react-native";
import * as WebBrowser from "expo-web-browser";

const REDIRECT_GRACE_MS = 1500;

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
      if (state !== "active") leftApp = true;
      else if (leftApp && !done) {
        clearTimeout(grace);
        grace = setTimeout(() => finish(null, null), REDIRECT_GRACE_MS);
      }
    });
    WebBrowser.openBrowserAsync(authUrl).catch((error) => finish(error, null));
  });
}
