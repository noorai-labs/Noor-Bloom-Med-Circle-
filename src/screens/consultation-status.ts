import {
  formatDate,
  indiaSlot,
  visitJoinable,
  visitStart,
  type Role,
  type Visit,
  type VisitStatus,
} from "../clinic";
import type { CallState } from "../call-state";
import { defaultJoinWindow } from "../call-window";
import type { CallExit } from "../call-types";

const SECOND = 1000,
  MINUTE = 60 * SECOND;

export const isOnline = (visit: Visit) =>
  visit.service === "Online Consultation";
const order: VisitStatus[] = [
  "Requested",
  "Confirmed",
  "In Progress",
  "Completed",
  "Cancelled",
];
/** At one appointment time a status only moves forward, so the further copy is newer. A new time comes from the server first. */
export const latestStatus = (visit: Visit, call?: CallState) =>
  call &&
  (call.startsAt !== visitStart(visit) ||
    order.indexOf(call.visitStatus) > order.indexOf(visit.status))
    ? call.visitStatus
    : visit.status;

/** India time, like the visit times it is shown next to. */
export const clockTime = (at: number) =>
  indiaSlot(new Date(at)).time.replace(/^0/, "");

const indiaDay = (at: number) => indiaSlot(new Date(at)).date;
/** The day is named when it is not today. */
const openingTime = (at: number, now: number) =>
  indiaDay(at) === indiaDay(now)
    ? clockTime(at)
    : `${clockTime(at)} on ${formatDate(indiaDay(at))}`;
/** Cards already show the date, so another day only reads "Confirmed". */
const openingLabel = (at: number, now: number) =>
  indiaDay(at) === indiaDay(now) ? `Join from ${clockTime(at)}` : "Confirmed";

export function countdown(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / SECOND)),
    minutes = Math.floor(seconds / 60),
    hours = Math.floor(minutes / 60),
    days = Math.floor(hours / 24);
  const two = (n: number) => String(n).padStart(2, "0");
  if (days)
    return `${days} ${days === 1 ? "day" : "days"}${hours % 24 ? ` ${hours % 24} hr` : ""}`;
  if (hours)
    return `${hours} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `${two(minutes)}:${two(seconds % 60)}`;
}

/** How far the server's clock is ahead of this phone's. The answer was written about halfway through the request. */
export const clockOffset = (
  serverNow: number,
  sentAt: number,
  receivedAt: number,
) => serverNow - (sentAt + receivedAt) / 2;
/** The call room compares times with the phone's own clock. Small differences are only network delay. */
export const toPhoneClock = (at: number, offset: number) =>
  Math.abs(offset) < 30 * SECOND ? at : at - offset;

export type Stage =
  | "requested"
  | "early"
  | "open"
  | "blocked"
  | "live"
  | "ended"
  | "missed"
  | "completed"
  | "cancelled"
  | "other";
/** The one status both people see for a visit. `call` is a fresh answer, or an older one for the visit's current time. Pass state.joinWindow. */
export function consultationStatus(
  visit: Visit,
  now: number,
  call?: CallState,
  window = defaultJoinWindow,
): { stage: Stage; label: string } {
  const status = latestStatus(visit, call);
  if (status === "Requested") return { stage: "requested", label: status };
  if (status === "Completed") return { stage: "completed", label: status };
  if (status === "Cancelled") return { stage: "cancelled", label: status };
  if (!isOnline(visit)) return { stage: "other", label: status };
  const opensAt = call?.opensAt ?? visitStart(visit) - window.early * MINUTE;
  if (now < opensAt)
    return { stage: "early", label: openingLabel(opensAt, now) };
  const met = status === "In Progress" || !!call?.startedAt;
  const closed = call
    ? now >= call.endsAt
    : !visitJoinable(visit, new Date(now), window);
  if (closed && !met) return { stage: "missed", label: "Missed" };
  if (closed || call?.endedAt)
    return { stage: "ended", label: "Consultation ended" };
  if (met) return { stage: "live", label: "In consultation" };
  if (call?.blocked) return { stage: "blocked", label: "Cannot join yet" };
  return { stage: "open", label: "Join now" };
}
export const joinable = (stage: Stage) => stage === "open" || stage === "live";

/** The button the first answer should bring, so its place can be held until then. */
export function expectedButton(
  stage: Stage,
  doctor: boolean,
  noted: boolean,
): "join" | "start" | undefined {
  if (joinable(stage)) return "join";
  if (!doctor) return;
  if (stage === "early" || stage === "missed" || (stage === "ended" && !noted))
    return "start";
}

/** Join follows the server. Only when it cannot be reached may the person try anyway; joining is checked again there. */
export function joinAllowed(
  stage: Stage,
  now: number,
  call: CallState | undefined,
  failed: boolean,
) {
  if (!call) return failed && (stage === "early" || joinable(stage));
  return (
    now < call.endsAt && (call.canJoin || (failed && joinable(stage)))
  );
}

/** About every 5 seconds, slower after errors, and always right when the call opens or closes. */
export function nextCheck(now: number, call?: CallState, failures = 0) {
  let wait = Math.min(5 * SECOND * 2 ** failures, MINUTE);
  for (const edge of call ? [call.opensAt, call.endsAt] : [])
    if (edge > now) wait = Math.min(wait, edge - now + 200);
  return wait;
}

/** What the waiting room says. Nothing here changes every second, so it can be read aloud. */
export function waitingText({
  stage,
  role,
  peer,
  call,
  failed,
  now,
}: {
  stage: Stage;
  role: Role;
  peer: string;
  call?: CallState;
  failed: boolean;
  now: number;
}): { title: string; body?: string } {
  const doctor = role === "Doctor";
  const until = call ? ` until ${clockTime(call.endsAt)}` : "";
  if (stage === "requested")
    return {
      title: "Appointment not confirmed yet",
      body: "Joining will be available once the appointment is confirmed.",
    };
  if (stage === "cancelled") return { title: "This appointment has been cancelled" };
  if (stage === "completed") return { title: "This consultation has been completed" };
  if (stage === "missed") return { title: "The appointment time is over" };
  if (stage === "ended") {
    const byDoctor = !!call?.endedAt;
    if (doctor)
      return {
        title: byDoctor ? "You ended this consultation" : "Consultation ended",
        body: !call || call.startedAt || call.visitStatus === "In Progress"
          ? "Please save your notes and mark the visit as completed."
          : `${peer} did not join while you were in the call.`,
      };
    return {
      title: byDoctor ? `${peer} ended this consultation` : "Consultation ended",
      body: "Your doctor's notes will be available in your appointment details.",
    };
  }
  if (!call)
    return failed
      ? {
          title: "Ready for your appointment?",
          body: "We are unable to check the call status right now. You may still try to join.",
        }
      : { title: "Checking your appointment…" };
  if (call.blocked)
    return {
      title: call.needsVerification
        ? "Please complete your verification"
        : "Joining is not available yet",
      body: call.blocked,
    };
  if (stage === "early")
    return { title: `You can join from ${openingTime(call.opensAt, now)}` };
  if (!joinAllowed(stage, now, call, failed))
    return { title: "Unable to join at the moment", body: "Please wait while we check again." };
  const other = doctor ? call.patient : call.doctor;
  if (other === "present")
    return { title: `${peer} has joined`, body: `Please join now. Joining is open${until}.` };
  if (other === "left")
    return { title: `${peer} has left the call`, body: `They can rejoin${until}.` };
  return {
    title: "Ready to join",
    body: `${peer} has not joined yet. You may join${until}.`,
  };
}

/** Where a finished call leads. Anything that can be rejoined goes back to the waiting room. */
export const afterCall = (
  kind: CallExit["kind"],
  started: boolean,
): "visit" | "waiting" =>
  kind === "ended" || (kind === "expired" && started) ? "visit" : "waiting";

const exitTitles: Record<CallExit["kind"], string> = {
  left: "You left the consultation",
  lost: "The call was disconnected",
  failed: "The call could not start",
  encryption: "Call closed for your privacy",
  revoked: "You have been disconnected",
  expired: "The appointment time is over",
  ended: "Consultation ended",
};
export function exitNotice({ kind, message }: CallExit) {
  const title = exitTitles[kind];
  const body = message === title + "." ? "" : message;
  return {
    title,
    body:
      kind === "revoked"
        ? `${body} Please check your appointment details or contact your care team.`.trim()
        : body,
  };
}
