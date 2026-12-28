import React, { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { Button, Confirm } from "../components";
import type { Visit } from "../clinic";
import { unknownMessage } from "../cloud-save";
import { useClinic } from "../store";

/** Holds a button's place until the server answers. Read aloud once. */
export function CheckingStatus({ secondary }: { secondary?: boolean }) {
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility("Checking status…");
  }, []);
  return (
    <Button
      title="Checking status…"
      loading
      secondary={secondary}
      onPress={() => {}}
    />
  );
}

/** Lets the assigned doctor move their own online visit to the current time. */
export function StartNow({
  visit,
  patient,
  starting,
  onStarting,
  secondary,
}: {
  visit: Visit;
  patient: string;
  /** Held by the page, because the new time shows on the phone before the server has saved it. */
  starting: boolean;
  onStarting: (starting: boolean) => void;
  secondary?: boolean;
}) {
  const { dispatch, notify } = useClinic();
  const [asking, setAsking] = useState(false);
  function start() {
    setAsking(false);
    if (starting) return;
    onStarting(true);
    const accepted = dispatch(
      { type: "startNow", visitId: visit.id },
      (error) => {
        onStarting(false);
        if (!error)
          notify(
            `The consultation is open. ${patient} will see the new time in the app.`,
            "success",
          );
        else
          notify(
            error === unknownMessage
              ? error
              : "The consultation was not started. " + error,
            "error",
          );
      },
    );
    if (!accepted) onStarting(false);
  }
  return (
    <>
      <Button
        title="Start now"
        icon="play-outline"
        secondary={secondary}
        loading={starting}
        loadingTitle="Starting…"
        onPress={() => setAsking(true)}
      />
      <Confirm
        visible={asking}
        title="Start this consultation now?"
        body={`The appointment will be moved to the current time. ${patient} will see the new time in the app, but will not receive a call or SMS. Please inform them before you start.`}
        confirm="Start now"
        cancel="Not yet"
        onConfirm={start}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
