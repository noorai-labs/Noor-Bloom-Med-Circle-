import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, Text, View } from "react-native";
import Constants from "expo-constants";
import { router, useLocalSearchParams } from "expo-router";
import { useClinic, type CloudControls } from "../store";
import { formatDate, indiaSlot, visibleVisits, visitStart } from "../clinic";
import { MissedConsultation } from "./missed-consultation";
import {
  Avatar,
  Body,
  Button,
  Card,
  Screen,
  styles,
  theme,
  Title,
} from "../components";
import type { CallCredentials, CallExit, CallRoomProps } from "../call-types";
import { CloudError } from "../cloud-api";
import {
  afterCall,
  consultationStatus,
  countdown,
  exitNotice,
  isOnline,
  joinAllowed,
  toPhoneClock,
  waitingText,
} from "./consultation-status";
import {
  joinChoice,
  leaveCall,
  leaveSettled,
  rememberCall,
  useCallState,
  usePeerName,
} from "./use-call-state";
import { StartNow } from "./start-now";

function RoomEntry(props: CallRoomProps) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const NativeRoom = require("../calls/room").default;
  return <NativeRoom {...props} />;
}

function Countdown({ to, offset }: { to: number; offset: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = countdown(to - now - offset);
  return (
    <Text
      accessibilityLabel={`Opens in ${left}`}
      style={{
        color: theme.green,
        fontSize: 34,
        lineHeight: 42,
        fontWeight: "700",
        fontVariant: ["tabular-nums"],
      }}
    >
      {left}
    </Text>
  );
}

/** Text that changes with the call. It is read aloud when it changes. */
function Status({ title, body }: { title: string; body?: string }) {
  const text = body ? `${title}. ${body}` : title;
  const last = useRef(text);
  useEffect(() => {
    if (last.current === text) return;
    last.current = text;
    // Android and browsers announce the live region below by themselves.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
      <Title small>{title}</Title>
      {!!body && <Body>{body}</Body>}
    </View>
  );
}

export default function ConsultationCall() {
  const { visitId } = useLocalSearchParams<{ visitId: string }>();
  // A different visit is a different call: nothing carries over.
  return <WaitingRoom key={visitId} visitId={visitId} />;
}

function WaitingRoom({ visitId }: { visitId: string }) {
  const { cloud, state } = useClinic();
  const visit = visibleVisits(state).find((item) => item.id === visitId);
  const role = state.session?.role ?? "Patient";
  const doctor = role === "Doctor";
  const [credentials, setCredentials] = useState<CallCredentials | null>(null),
    [video, setVideo] = useState(() => joinChoice.get(visitId) ?? true),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<{ title: string; body?: string }>(),
    [callEnded, setCallEnded] = useState(false),
    [rejoin, setRejoin] = useState(false),
    [starting, setStarting] = useState(false);
  const live = useCallState(visit, !credentials && !starting);
  const { call, now, failed } = live;
  const peer = usePeerName(visit);
  const [firstStart] = useState(() => visit && visitStart(visit));
  const unsupported =
    Platform.OS !== "web" && Constants.executionEnvironment === "storeClient";
  const joining = useRef(false),
    mounted = useRef(true),
    started = useRef(false),
    // Set only between a successful join and its one leave.
    joined = useRef<CloudControls["calls"] | null>(null);
  function leave() {
    const calls = joined.current;
    joined.current = null;
    if (calls) leaveCall(calls, visitId);
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const calls = joined.current;
      joined.current = null;
      if (calls) leaveCall(calls, visitId);
    };
  }, [visitId]);

  /** The server moves the visit to In Progress when the two first meet, and notes need that. */
  function noteStarted() {
    if (started.current) return;
    started.current = true;
    if (visit?.status !== "In Progress") void cloud?.refresh().catch(() => {});
  }
  async function join(withVideo: boolean) {
    if (!cloud || joining.current || joined.current) return;
    joining.current = true;
    setBusy(true);
    setNotice(undefined);
    setVideo(withVideo);
    joinChoice.set(visitId, withVideo);
    const { calls } = cloud;
    try {
      await leaveSettled();
      if (!mounted.current) return;
      const result = await calls.join(visitId);
      joined.current = calls;
      started.current = !!call?.startedAt;
      if (result.startedAt) noteStarted();
      if (mounted.current)
        setCredentials({
          ...result,
          endsAt: toPhoneClock(result.endsAt, live.offset),
          startedAt: result.startedAt
            ? toPhoneClock(result.startedAt, live.offset)
            : null,
        });
      else leave();
    } catch (e) {
      if (mounted.current) {
        setNotice({
          title:
            e instanceof CloudError && e.reason === "early"
              ? "The call is not open yet"
              : "You have not joined",
          body:
            e instanceof CloudError
              ? e.message
              : "Check your internet connection and try again.",
        });
        live.refresh();
      }
    } finally {
      joining.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function openVisit() {
    router.dismissTo({ pathname: "/visit/[id]", params: { id: visitId } });
  }
  function exit(result: CallExit) {
    if (!joined.current) return;
    if (result.replaced) joined.current = null;
    else leave();
    setCredentials(null);
    if (result.kind === "ended" && call)
      rememberCall(visitId, {
        ...call,
        startedAt: call.startedAt ?? (started.current ? now : null),
        endedAt: now,
        canJoin: false,
      });
    if (afterCall(result.kind, started.current) === "visit") {
      openVisit();
      return;
    }
    if (result.kind !== "failed") setRejoin(true);
    setNotice(exitNotice(result));
    // A call that ran until the window closed was not missed, so it gets no popup.
    if (result.kind === "expired") setCallEnded(true);
  }
  if (credentials)
    return (
      <RoomEntry
        credentials={credentials}
        initialVideo={video}
        peerName={peer}
        canEnd={credentials.role === "Doctor"}
        onExit={exit}
        onEndForEveryone={async () => {
          await joined.current?.end(visitId);
        }}
        check={async () => {
          const status = await joined.current?.status(visitId);
          if (status?.allowed === false)
            throw new CloudError("Your access to this call has ended.", 403, "access");
          if (!status?.startedAt) return;
          noteStarted();
          return { startedAt: toPhoneClock(status.startedAt, live.offset) };
        }}
      />
    );

  const refresh =
    cloud && (() => Promise.all([cloud.refresh(), live.reload()]));
  const back = (
    <Button
      title="Back to appointments"
      secondary
      onPress={() => router.replace("/(tabs)/appointments")}
    />
  );
  if (!visit || !isOnline(visit))
    return (
      <Screen title="Online consultation" back onRefresh={refresh}>
        <Card>
          <Title small>This consultation is not open</Title>
          <Body>
            {visit
              ? "This appointment is not an online consultation."
              : "We could not find this consultation. It may have changed, or it may belong to another care space."}
          </Body>
          {back}
        </Card>
      </Screen>
    );

  const { stage } = consultationStatus(
    visit,
    now,
    call,
    state.joinWindow,
  );
  const startsAt = call?.startsAt ?? visitStart(visit);
  const slot = indiaSlot(new Date(startsAt));
  const rejoining =
    rejoin || (!!call && call[doctor ? "doctor" : "patient"] !== "absent");
  // The phone's own clock may be wrong, so wait for the first answer before saying anything.
  const checking = live.active && !call && !failed;
  const member = role === "Patient" || doctor;
  const over = ["requested", "cancelled", "completed"].includes(stage);
  const canJoin =
    live.active &&
    !starting &&
    !live.refused &&
    joinAllowed(stage, now, call, failed);
  const text = starting
    ? { title: "Starting the consultation…" }
    : checking
      ? { title: "Checking your appointment…" }
    : live.refused
      ? { title: "You cannot open this call", body: live.refused }
      : !over && !member
        ? {
            title: "You cannot join this call",
            body: "Only the patient and their doctor can join.",
          }
        : waitingText({ stage, role, peer, call, failed, now });
  // The status text above already says this aloud.
  const startNow = checking && doctor && stage === "early" ? (
    <Button title="Checking status…" loading secondary onPress={() => {}} />
  ) : (starting || !!call?.canStartNow) && (
    <StartNow
      visit={visit}
      patient={peer}
      starting={starting}
      onStarting={setStarting}
      secondary
    />
  );
  const showJoin =
    member && !starting && !live.refused && !over && stage !== "blocked" && (stage !== "ended" || canJoin);
  const verb = stage === "ended" ? "Reopen" : rejoining ? "Rejoin" : "Join";
  return (
    <Screen
      title="Online consultation"
      back
      maxWidth={560}
      onRefresh={refresh}
    >
      {!!notice && (
        <Card>
          <Status {...notice} />
        </Card>
      )}
      {stage === "missed" && !starting && !checking ? (
        <>
          <MissedConsultation
            visit={visit}
            popup={!busy && !callEnded}
            onNewTime={() =>
              router.replace({
                pathname: "/visit/[id]",
                params: { id: visit.id, reschedule: "1" },
              })
            }
          />
          {startNow}
        </>
      ) : (
        <Card style={{ backgroundColor: "white" }}>
          <View style={[styles.row, { flexWrap: "wrap" }]}>
            <Avatar
              name={peer}
              providerId={doctor ? undefined : visit.providerId}
              size={50}
              circular
            />
            <View style={{ flex: 1, minWidth: 130 }}>
              <Title small>{peer}</Title>
              <Body muted>
                {formatDate(slot.date)} · {slot.time}
              </Body>
            </View>
          </View>
          {startsAt !== firstStart && !starting && (
            <Body>The appointment time has changed.</Body>
          )}
          <View style={styles.divider} />
          <Status {...text} />
          {stage === "early" && !!call && !starting && (
            <Countdown to={call.opensAt} offset={live.offset} />
          )}
          {(over || (stage === "ended" && !checking)) && (
            <Button
              title={
                doctor && stage === "ended"
                  ? "Write visit notes"
                  : "View appointment"
              }
              onPress={openVisit}
            />
          )}
          {!over && unsupported ? (
            <Body>
              Expo Go does not support encrypted consultations. Use the
              installed MedBloom app or a compatible browser.
            </Body>
          ) : !over && !cloud ? (
            <Body>Please sign in to your MedBloom account to join.</Body>
          ) : (
            showJoin && (
              <>
                <Button
                  title={`${verb} with video`}
                  icon="videocam-outline"
                  secondary={!video || stage === "ended"}
                  loading={busy && video}
                  loadingTitle="Joining…"
                  disabled={!canJoin || busy}
                  onPress={() => void join(true)}
                />
                <Button
                  title={`${verb} with audio only`}
                  icon="mic-outline"
                  secondary={video || stage === "ended"}
                  loading={busy && !video}
                  loadingTitle="Joining…"
                  disabled={!canJoin || busy}
                  onPress={() => void join(false)}
                />
              </>
            )
          )}
          {stage === "blocked" && call?.needsVerification && !starting && (
            <Button
              title="Complete verification"
              icon="shield-checkmark-outline"
              onPress={() => router.push("/verification")}
            />
          )}
          {startNow}
          {live.refused && back}
          {failed && !live.refused && !!call && (
            <Body muted>We are unable to check the call status. Trying again…</Body>
          )}
          {showJoin && !unsupported && !!cloud && (
            <Body muted>
              Please allow microphone and camera access when asked. Your call is
              encrypted and is not recorded.
            </Body>
          )}
        </Card>
      )}
    </Screen>
  );
}
