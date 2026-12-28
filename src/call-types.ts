export type CallCredentials = {
  serverUrl: string;
  token: string;
  roomId: string;
  sharedKey: string;
  endsAt: number;
  startedAt: number | null;
  role: "Patient" | "Doctor";
  encryption: "required";
  /** Joins the same visit again after a lost connection. */
  renew?: () => Promise<CallCredentials>;
  /** Says why this call is closing. It is sent with the leave. */
  closing?: (reason: string) => void;
};
export const callExitKinds = [
  "left",
  "ended",
  "expired",
  "failed",
  "lost",
  "encryption",
  "revoked",
] as const;
/** The technical cause of an exit. The server stores only values from these two lists, so add new ones here. */
export const callExitCodes = [
  // Who or what closed it on this phone.
  "button",
  "notification",
  "swiped",
  "destroyed",
  "page",
  "unmounted",
  /** The phone's own clock reached the end of the window. */
  "time",
  // The connection.
  "network",
  "connect",
  "timeout",
  "setup",
  "room",
  "removed",
  // The server's answer.
  "signin",
  "refused",
  "ended",
  "expired",
  "cancelled",
  "completed",
  "rescheduled",
  "access",
  "early",
  // Encryption.
  "track",
  "engine",
] as const;
export type CallExitCode = (typeof callExitCodes)[number];
/** Why the call screen closed. "left" and "lost" can rejoin while the window is open. */
export type CallExit = {
  kind: (typeof callExitKinds)[number];
  message: string;
  code?: CallExitCode;
  /** The same person joined from another device or tab: telling the server to leave would remove that one. */
  replaced?: true;
};
export type CallRoomProps = {
  credentials: CallCredentials;
  initialVideo: boolean;
  peerName: string;
  canEnd: boolean;
  /** Throws when the server refuses. A returned startedAt corrects the timer. */
  check: () => Promise<void | { startedAt?: number | null }>;
  onEndForEveryone: () => Promise<void>;
  onExit: (exit: CallExit) => void;
};
