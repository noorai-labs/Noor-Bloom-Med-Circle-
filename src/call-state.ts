export type CallState = {
  serverNow: number;
  opensAt: number; // ms
  startsAt: number;
  endsAt: number;
  visitStatus:
    "Requested" | "Confirmed" | "In Progress" | "Completed" | "Cancelled";
  phase: "early" | "open" | "ended" | "expired" | "closed"; // closed: cancelled, completed or not yet confirmed
  startedAt: number | null; // both were first present
  endedAt: number | null; // doctor ended it for everyone
  patient: Presence;
  doctor: Presence;
  canJoin: boolean;
  canEnd: boolean; // assigned doctor, open call
  canStartNow: boolean; // assigned doctor, confirmed visit
  blocked: string | null; // plain reason when canJoin is false for another cause, such as verification
};
export type Presence = "absent" | "present" | "left"; // left: joined earlier, not in the room now
