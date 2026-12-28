import React, { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { router, useLocalSearchParams } from "expo-router";
import { useClinic } from "../store";
import { callMissed, visibleVisits, visitJoinable } from "../clinic";
import { useCareClock } from "../use-care-clock";
import { MissedConsultation } from "./missed-consultation";
import { Body, Button, Card, Screen, Title } from "../components";
import type { CallCredentials } from "../call-types";
import { CloudError } from "../cloud-api";
function RoomEntry(props: {
  credentials: CallCredentials;
  initialVideo: boolean;
  check: () => Promise<void>;
  onExit: (message: string) => void;
}) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const NativeRoom = require("../calls/room").default;
  return <NativeRoom {...props} />;
}
export default function ConsultationCall() {
  const { visitId } = useLocalSearchParams<{ visitId: string }>(),
    { cloud, state } = useClinic();
  const now = useCareClock();
  const visit = visibleVisits(state).find((item) => item.id === visitId);
  const client = useRef(cloud?.calls);
  useEffect(() => {
    client.current = cloud?.calls;
  }, [cloud]);
  const [credentials, setCredentials] = useState<CallCredentials | null>(null),
    [video, setVideo] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [callEnded, setCallEnded] = useState(false);
  const unsupported =
    Platform.OS !== "web" && Constants.executionEnvironment === "storeClient";
  const joining = useRef(false),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      void client.current?.leave(visitId).catch(() => {});
    };
  }, [visitId]);
  async function join(withVideo: boolean) {
    if (!cloud || joining.current) return;
    joining.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await cloud.calls.join(visitId);
      if (active.current) {
        setVideo(withVideo);
        setCredentials(result);
      } else await cloud.calls.leave(visitId);
    } catch (e) {
      if (active.current)
        setMessage(
          e instanceof Error ? e.message : "Could not join the consultation.",
        );
    } finally {
      joining.current = false;
      if (active.current) setBusy(false);
    }
  }
  function exit(reason: string) {
    setCredentials(null);
    setMessage(reason);
    // A call that ran until the window closed was not missed, so it gets no popup.
    if (visit && !visitJoinable(visit)) setCallEnded(true);
    void client.current?.leave(visitId).catch(() => {
      if (active.current) setMessage(reason + " Server cleanup will retry.");
    });
  }
  if (credentials)
    return (
      <RoomEntry
        credentials={credentials}
        initialVideo={video}
        onExit={exit}
        check={async () => {
          const status = await client.current?.status(visitId);
          if (status?.allowed === false)
            throw new CloudError("Your access to this call has ended.", 403);
        }}
      />
    );
  const missed = !!visit && callMissed(visit, now);
  const open =
    visit?.service === "Online Consultation" &&
    ["Confirmed", "In Progress"].includes(visit.status);
  return (
    <Screen title="Online consultation" subtitle="Private audio and video" back>
      {missed ? (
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
      ) : !open ? (
        <Card>
          <Title small>This consultation is not open</Title>
          <Body>
            {!visit
              ? "We could not find this consultation. It may have changed, or it may belong to another care space."
              : visit.status === "Requested"
                ? "It has not been confirmed yet."
                : "It is " + visit.status.toLowerCase() + "."}
          </Body>
          <Button
            title="Back to appointments"
            secondary
            onPress={() => router.replace("/(tabs)/appointments")}
          />
        </Card>
      ) : (
        <Card>
          <Title small>Ready for your appointment?</Title>
          <Body muted>
            Microphone access is needed for audio. Video also needs camera
            permission. Both participants need active verification approval.
            Joining opens 10 minutes before the scheduled appointment and closes
            60 minutes after its start.
          </Body>
          {unsupported ? (
            <Body>
              Expo Go does not support encrypted consultations. Use the
              installed MedBloom app or a compatible browser.
            </Body>
          ) : !cloud ? (
            <Body>Sign in to your cloud care account to join.</Body>
          ) : (
            <>
              <Button
                title="Join with audio"
                loading={busy}
                disabled={busy}
                onPress={() => void join(false)}
              />
              <Button
                title="Join with video"
                secondary
                disabled={busy}
                onPress={() => void join(true)}
              />
            </>
          )}
          <Body muted>
            No recording is started. Leaving this screen or putting the app in
            the background ends your participation.
          </Body>
        </Card>
      )}

      {!!message && (
        <Card>
          <Body>{message}</Body>
        </Card>
      )}
    </Screen>
  );
}
