import React, { useRef, useState } from "react";
import { Body, Button, Card, Chip, Confirm, Title } from "../components";
import { formatDate, newTimeRequested, type Visit } from "../clinic";
import { providerFor } from "../provider-display";
import { unknownMessage } from "../cloud-save";
import { useClinic } from "../store";

/** Shown once an online visit can no longer be joined. */
export function MissedConsultation({
  visit,
  popup = false,
  closedAfter = 60 * 60000,
  onNewTime,
}: {
  visit: Visit;
  popup?: boolean;
  /** How long after the start joining closed, when the server has said. */
  closedAfter?: number;
  /** Opens the time picker. Leave out where the page already shows it. */
  onNewTime?: () => void;
}) {
  const { state, dispatch, notify, cloud } = useClinic();
  const [open, setOpen] = useState(true);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const role = state.session?.role;
  const doctor = role === "Doctor";
  const personal = role === "Patient" || role === "Family";
  const confirmed = visit.status === "Confirmed";
  const requested = newTimeRequested(visit);
  // The change shows on the phone at once, so wait for the save before calling it sent.
  const waiting = sending || (requested && cloud?.status === "Saving");
  const provider = providerFor(visit).name;
  const patient = state.profile.name || "Your patient";
  const planned = `${formatDate(visit.date)} at ${visit.time}`;

  function ask() {
    setOpen(false);
    if (busy.current || requested) return;
    const finish = () => {
      busy.current = false;
      setSending(false);
    };
    busy.current = true;
    setSending(true);
    const accepted = dispatch(
      { type: "requestReschedule", visitId: visit.id },
      (error) => {
        finish();
        if (!error) notify(`Your request was sent to ${provider}.`, "success");
        else
          notify(
            error === unknownMessage
              ? error
              : "Your request was not sent. " + error,
            "error",
          );
      },
    );
    if (!accepted) finish();
  }

  return (
    <>
      <Card>
        <Title small>This consultation time has passed</Title>
        <Body>
          It was planned for {planned}. Joining closed {closedAfter / 60000}{" "}
          minutes after the start.
        </Body>
        {doctor && requested && (
          <Chip title="Patient asked for a new time" icon="time-outline" />
        )}
        {personal &&
          confirmed &&
          (requested && !waiting ? (
            <>
              <Chip title="Request sent" icon="checkmark" />
              <Body muted>
                {provider} can see in the app that you asked for a new time. You
                can also choose one yourself.
              </Body>
            </>
          ) : (
            <Button
              title="Ask doctor for a new time"
              loading={waiting}
              disabled={waiting}
              onPress={ask}
            />
          ))}
        {onNewTime && confirmed && (personal || doctor) && (
          <Button
            title={doctor ? "Set a new time" : "Choose a new time"}
            secondary={personal}
            onPress={onNewTime}
          />
        )}
      </Card>
      <Confirm
        visible={
          popup && open && confirmed && (doctor || (personal && !requested))
        }
        title="This consultation time has passed"
        body={
          doctor
            ? `${patient}'s consultation was planned for ${planned}. ${requested ? "They asked for a new time." : "Set a new time so they can join."}`
            : `Your consultation with ${provider} was planned for ${planned}. You can ask your doctor for a new time.`
        }
        confirm={doctor ? "Set a new time" : "Ask doctor for a new time"}
        cancel="Close"
        onConfirm={() => {
          setOpen(false);
          if (doctor) onNewTime?.();
          else ask();
        }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
