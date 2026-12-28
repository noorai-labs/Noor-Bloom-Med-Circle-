export type CallCredentials = {
  serverUrl: string;
  token: string;
  roomId: string;
  sharedKey: string;
  endsAt: number;
  startedAt: number | null;
  role: "Patient" | "Doctor";
  encryption: "required";
};
/** Why the call screen closed. "left" and "lost" can rejoin while the window is open. */
export type CallExit = {
  kind:
    | "left"
    | "ended"
    | "expired"
    | "failed"
    | "lost"
    | "encryption"
    | "revoked";
  message: string;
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
