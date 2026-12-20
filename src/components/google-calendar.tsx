import React, { useEffect, useState } from "react";
import { Platform } from "react-native";
import { AuthRequest, Prompt, ResponseType } from "expo-auth-session";
import { waitForAuthRedirect } from "../auth-redirect";
import { Body, Button } from "../components";
import { apiUrl } from "../cloud-config";
import { cloudRequest } from "../cloud-api";
import { useClinic } from "../store";
import { addGoogleEvent, calendarEvent } from "../appointment-calendar";
import type { Visit } from "../clinic";

type Connection = { token: string; expiresIn: number };

export function GoogleCalendar({ clientId, getToken, visit, time }: {
  clientId: string;
  getToken: () => Promise<string>;
  visit: Visit;
  time: string;
}) {
  const { notify } = useClinic();
  const [connection, setConnection] = useState<{ token: string; expiresAt: number }>();
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [request, setRequest] = useState<AuthRequest>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (connection) {
      const timer = setTimeout(() => setConnection(undefined), connection.expiresAt - Date.now());
      return () => clearTimeout(timer);
    }
    if (busy || failed) return;
    let active = true;
    const auth = new AuthRequest({
      clientId,
      redirectUri: Platform.OS === "web" ? window.location.origin + "/calendar-callback" : apiUrl + "/v1/calendar/callback",
      scopes: ["https://www.googleapis.com/auth/calendar.events.owned"],
      prompt: Prompt.SelectAccount,
      usePKCE: true,
      responseType: ResponseType.Code,
    });
    auth.makeAuthUrlAsync({ authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth" })
      .then(() => { if (active) setRequest(auth); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [clientId, busy, failed, connection]);

  async function connect() {
    if (failed) return setFailed(false);
    if (!request?.url) return;
    setBusy(true);
    setRequest(undefined);
    try {
      const callback = Platform.OS === "web" ? request.redirectUri : "bloommed://calendar-callback";
      const url = await waitForAuthRedirect(request.url, callback);
      if (!url) return;
      const auth = request.parseReturnUrl(url);
      if (auth.type !== "success" || !auth.params.code || !request.codeVerifier) throw new Error();
      const result = await cloudRequest<Connection>(await getToken(), "/v1/calendar/exchange", {
        method: "POST",
        body: JSON.stringify({ code: auth.params.code, code_verifier: request.codeVerifier, redirect_uri: request.redirectUri }),
      });
      setConnection({ token: result.token, expiresAt: Date.now() + result.expiresIn * 1000 });
    } catch {
      notify("Google Calendar couldn’t connect. Retry or export an ICS file.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    if (!connection) return;
    setBusy(true);
    try {
      const result = await addGoogleEvent(connection.token, calendarEvent(visit, time).event);
      if (result === "expired") {
        setConnection(undefined);
        notify("Please reconnect Google Calendar.");
      } else setAdded(true);
    } catch {
      notify("Couldn’t confirm the save. Check Google Calendar before retrying.", "error");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {added && <Body>Added to Google Calendar.</Body>}
    {connection ? <>
      {!added && <Button title="Add to primary Google Calendar" loading={busy} disabled={busy} onPress={() => void add()} />}
      <Button title="Disconnect this session" outline disabled={busy} onPress={() => setConnection(undefined)} />
    </> : !added && <>
      <Body muted>Connect for this screen only. Google will ask to view and edit events on calendars you own. Bloom only adds this visit when you choose Add.</Body>
      <Button title={failed ? "Retry Google Calendar setup" : "Connect Google Calendar"} disabled={busy || (!failed && !request)} loading={busy} onPress={() => void connect()} />
    </>}
  </>;
}
