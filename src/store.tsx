import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  Action,
  ClinicState,
  createState,
  migrate,
  transition,
} from "./clinic";
import { clearDrafts } from "./note-draft";
const KEY = "bloom-med-clinic-v2";
export type PrescriptionDraft = { name: string; dosage: string; frequency: string; duration: string };
export type DoctorMatch = {
  summary: string;
  specialty: string | null;
  doctors: { id: string; name: string; specialty: string }[];
};
export type CloudControls = {
  matchReport: (recordId: string, mode: "read" | "generate") => Promise<DoctorMatch>;
  scanPrescription: (recordId: string) => Promise<PrescriptionDraft[]>;
  calls: {
    join: (visitId: string) => Promise<import("./call-types").CallCredentials>;
    state: (visitId: string) => Promise<import("./call-state").CallState>;
    status: (visitId: string) => Promise<import("./call-state").CallStatus>;
    leave: (visitId: string) => Promise<void>;
    /** Assigned doctor only: ends the call for everyone. */
    end: (visitId: string) => Promise<void>;
  };
  verification: {
    request: <T>(path: string, body?: unknown) => Promise<T>;
    upload: (asset: {
      uri: string;
      name: string;
      mimeType?: string;
      file?: globalThis.File;
    }) => Promise<{ id: string; name: string; mime: string }>;
    download: (id: string) => Promise<string>;
  };
  reminders: import("./cloud-reminders").CloudReminderControls;
  calendarToken: () => Promise<string>;
  voice?: {
    status: () => Promise<{ sttAvailable: boolean; ttsAvailable: boolean }>;
    sttToken: () => Promise<{ accessToken: string; expiresIn: number }>;
    synthesizeTts: (
      language: import("./voice-types").VoiceLanguage,
      signal?: AbortSignal,
    ) => Promise<ArrayBuffer>;
    token: () => Promise<string>;
  };
  providers: (
    query?: import("./cloud-api").ProvidersQuery,
  ) => Promise<import("./cloud-api").ProvidersResponse>;
  providerDetails: (
    id: string,
  ) => Promise<import("./cloud-api").PublicProvider>;
  providerFavorite: (id: string, favorite?: boolean) => Promise<boolean>;
  directory: {
    organizations: (
      search: string,
    ) => Promise<import("./cloud-api").CloudOrganization[]>;
    workspaces: (
      search: string,
    ) => Promise<import("./cloud-api").CloudWorkspace[]>;
    requests: () => Promise<import("./cloud-api").CloudWorkspaceRequest[]>;
    join: (spaceId: string) => Promise<void>;
  };
  availability: {
    get: (
      providerId?: string,
    ) => Promise<import("./cloud-api").AvailabilityResponse>;
    save: (
      schedule: import("./cloud-api").AvailabilityDay[],
    ) => Promise<import("./cloud-api").AvailabilityResponse>;
  };
  status: string;
  doctorApproved?: boolean;
  recordsAccessible: boolean;
  error: string;
  spaces: import("./cloud-api").CareSpace[];
  spaceId: string;
  userId: string;
  /** False when the server could not be reached. Nothing when a save or a newer refresh took over. */
  refresh: () => Promise<boolean | undefined>;
  select: (space: string) => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: (confirm: string) => Promise<void>;
  upload: (asset: {
    uri: string;
    name: string;
    mimeType?: string;
    file?: globalThis.File;
  }) => Promise<{ fileId: string; mime: string }>;
  readRecord: (fileId: string, signal: AbortSignal) => Promise<ArrayBuffer>;
  recordAccess: () => Promise<
    { userId: string; role: string; granted: number }[]
  >;
  setRecordAccess: (userId: string, granted: boolean) => Promise<void>;
  amendRecord: (
    recordId: string,
    detail: string,
    reason: string,
  ) => Promise<void>;
  recordHistory: (recordId: string) => Promise<
    {
      version: number;
      metadata: string;
      actorId: string;
      reason: string;
      createdAt: string;
    }[]
  >;
};
export type ToastTone = "info" | "success" | "error";
export type SaveResult = (error?: string) => void;

export function useClinicToast(duration: number) {
  const [notice, setNotice] = useState({ text: "", tone: "info" as ToastTone });
  useEffect(() => {
    if (!notice.text) return;
    const timer = setTimeout(
      () => setNotice({ text: "", tone: "info" }),
      duration,
    );
    return () => clearTimeout(timer);
  }, [notice, duration]);
  const notify = useCallback(
    (text: string, tone: ToastTone = "info") => setNotice({ text, tone }),
    [],
  );
  return {
    toast: notice.text,
    toastTone: notice.tone,
    notify,
  };
}

export type Store = {
  state: ClinicState;
  ready: boolean;
  toast: string;
  toastTone: ToastTone;
  notify: (text: string, tone?: ToastTone) => void;
  dispatch: (a: Action, onSaved?: SaveResult) => boolean;
  cloud?: CloudControls;
};
export const ClinicContext = createContext<Store | null>(null);
export function ClinicProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState(createState),
    [ready, setReady] = useState(false);
  const { toast, toastTone, notify: setToast } = useClinicToast(4000);
  const current = useRef(state);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    (async () => {
      try {
        const raw =
          (await AsyncStorage.getItem(KEY)) ||
          (await AsyncStorage.getItem("bloom-med-demo-v1"));
        const value = migrate(raw ? JSON.parse(raw) : null);
        current.current = value;
        setState(value);
      } catch {
        setToast(
          "Saved data could not be restored. A fresh local demo is ready.",
        );
      } finally {
        setReady(true);
      }
    })();
  }, [setToast]);
  function dispatch(a: Action, onSaved?: SaveResult) {
    try {
      const next = transition(current.current, a);
      if (a.type === "session" && !a.session) clearDrafts();
      current.current = next;
      setState(next);
      queue.current = queue.current
        .catch(() => {})
        .then(() => AsyncStorage.setItem(KEY, JSON.stringify(next)))
        .then(() => onSaved?.())
        .catch(() => {
          const message =
            "Storage unavailable. Changes are only saved for this session.";
          if (onSaved) onSaved(message);
          else setToast(message, "error");
        });
      return true;
    } catch (e) {
      setToast(e instanceof Error ? e.message : "Unable to update. Try again.");
      return false;
    }
  }
  return (
    <ClinicContext.Provider
      value={{ state, ready, dispatch, toast, toastTone, notify: setToast }}
    >
      {children}
    </ClinicContext.Provider>
  );
}
export function useClinic() {
  const context = useContext(ClinicContext);
  if (!context) throw new Error("ClinicProvider missing");
  return context;
}
