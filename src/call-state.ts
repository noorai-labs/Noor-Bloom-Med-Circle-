import type { VisitStatus } from "./clinic";
/** left: joined earlier, not in the room now. */
export type Presence = "absent" | "present" | "left";
/** closed: cancelled, completed or not yet confirmed. */
export type CallPhase = "early" | "open" | "ended" | "expired" | "closed";
/** Why the server refused a call request. "early" is only sent when joining. */
export type CallRefusal =
  | "ended"
  | "expired"
  | "cancelled"
  | "completed"
  | "rescheduled"
  | "access"
  | "early";
/** Times are milliseconds. See docs/design/consultation-lifecycle.md. */
export type CallState = {
  serverNow: number;
  opensAt: number;
  startsAt: number;
  endsAt: number;
  visitStatus: VisitStatus;
  phase: CallPhase;
  /** Both people were first in the room together. */
  startedAt: number | null;
  /** The doctor ended the call for everyone. */
  endedAt: number | null;
  patient: Presence;
  doctor: Presence;
  canJoin: boolean;
  canEnd: boolean;
  canStartNow: boolean;
  /** A plain reason when joining is refused for another cause, such as verification. */
  blocked: string | null;
  /** The caller's own verification is what is missing, so they can fix it. */
  needsVerification?: boolean;
};
export type CallStatus = { allowed: boolean; endsAt: number; startedAt: number | null };
