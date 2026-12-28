import { useClinicToast, type SaveResult, type PrescriptionDraft } from "./store";
import { createCloudState } from "./cloud-state";
import { getLoginAudience } from "./login-audience";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { useAuth } from "@clerk/expo";
import { router } from "expo-router";
import { randomUUID } from "expo-crypto";
import { fetch as expoFetch } from "expo/fetch";
import { Directory, File, Paths } from "expo-file-system";
import { type Action, type ClinicState } from "./clinic";
import {
  changedProfile,
  drainSaves,
  newerSnapshot,
  type QueuedSave,
} from "./cloud-save";
import { cloudTransition } from "./cloud-transition";
import { findProvider } from "./provider-display";
import { apiUrl } from "./cloud-config";
import {
  cloudBinaryRequest,
  cloudRequest,
  CloudError,
  getCloudAvailability,
  listCloudProviders,
  readCloud,
  saveCloudAvailability,
  writeCloud,
  type CloudSnapshot,
  type PublicProvider,
  type CloudOrganization,
  type CloudWorkspace,
  type CloudWorkspaceRequest,
  type CareSpace,
} from "./cloud-api";
import { ClinicContext } from "./store";
import { clearMedicineReminders } from "./reminder-service";
import { clearFamilyCache } from "./family/family-api";
import { clearRecordPreviews } from "./record-preview-cache";
import {
  clearSelectedOrganization,
  clearWorkspaceRequests,
} from "./organizations";
import { setAuthFlow } from "./auth-flow";
import {
  markReminderRegistration,
  revokeServerReminders,
} from "./cloud-reminders";

async function readAssetBody(asset: { uri: string; file?: globalThis.File }) {
  if (Platform.OS === "web") return asset.file;
  try {
    return await new File(asset.uri).bytes();
  } catch {
    const res = await fetch(asset.uri);
    return new Uint8Array(await res.arrayBuffer());
  }
}

export function CloudClinicProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const auth = useAuth();
  if (!auth.isLoaded) return null;
  return (
    <CloudUserStore key={auth.userId || "signed-out"}>
      {children}
    </CloudUserStore>
  );
}
function CloudUserStore({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const [state, setState] = useState(createCloudState);
  const [ready, setReady] = useState(!auth.isSignedIn);
  const { toast, toastTone, notify: setToast } = useClinicToast(5000);
  const [status, setStatus] = useState("Connecting");
  const [error, setError] = useState("");
  const [spaces, setSpaces] = useState<CareSpace[]>([]);
  const [spaceId, setSpaceId] = useState("");
  const [recordsAccessible, setRecordsAccessible] = useState(false);
  const [doctorApproved, setDoctorApproved] = useState(false);
  const base = useRef<CloudSnapshot | null>(null);
  const pending = useRef<QueuedSave[]>([]);
  const processing = useRef(false);
  const generation = useRef(0);
  const loadSequence = useRef(0);
  const getToken = auth.getToken;
  const tokenGetter = useRef(getToken);
  const signingOut = useRef(false);
  useEffect(() => {
    tokenGetter.current = getToken;
  }, [getToken]);
  const token = useCallback(async () => {
    const value = await tokenGetter.current({ skipCache: true });
    if (!value) throw new Error("Sign in again to continue.");
    return value;
  }, []);
  const applyOptimistic = (
    current: ClinicState,
    action: Action,
    operationId: string,
  ) => {
    const input =
      action.type === "book" &&
      !current.approved.includes(action.visit.providerId) &&
      findProvider(action.visit.providerId)?.verified
        ? {
            ...current,
            approved: [...current.approved, action.visit.providerId],
          }
        : current;
    return cloudTransition(input, action, operationId);
  };
  const optimistic = () => {
    let next = base.current?.state ?? createCloudState();
    for (const entry of pending.current)
      try {
        next = applyOptimistic(next, entry.action, entry.operationId);
      } catch {
        // It no longer fits the refreshed data; the server's answer is reported when it is sent.
      }
    return next;
  };
  const load = useCallback(
    async (selected = "") => {
      if (processing.current) return;
      const epoch = generation.current;
      const ticket = ++loadSequence.current;
      try {
        const jwt = await token();
        setStatus("Connecting");
        setError("");
        const available = await cloudRequest<CareSpace[]>(jwt, "/v1/spaces");
        const audience = await getLoginAudience();
        let isDoctorApproved = available.some(
          (space) => space.role === "Doctor",
        );
        if (!isDoctorApproved && audience === "Doctor") {
          const verification = await cloudRequest<{
            applications?: { kind: string; status: string }[];
          }>(jwt, "/v1/verification").catch(() => null);
          isDoctorApproved = !!verification?.applications?.some(
            (app) => app.kind === "Doctor" && app.status === "Approved",
          );
        }
        const preferred =
          selected ||
          available.find((space) => space.role === audience)?.id ||
          "";
        const read = await readCloud(jwt, preferred);
        if (
          epoch !== generation.current ||
          ticket !== loadSequence.current ||
          processing.current
        )
          return;
        const snapshot = newerSnapshot(base.current, read);
        base.current = snapshot;
        pending.current = [];
        setState(snapshot.state);
        setRecordsAccessible(snapshot.recordsAccess === true);
        setDoctorApproved(isDoctorApproved);
        setSpaceId(snapshot.spaceId);
        setSpaces(available);
        setStatus("Synced");
        return true;
      } catch (e) {
        if (epoch !== generation.current || ticket !== loadSequence.current)
          return;
        if (e instanceof CloudError && [401, 403].includes(e.status)) {
          base.current = null;
          pending.current = [];
          setState(createCloudState());
          setRecordsAccessible(false);
        }
        setError(e instanceof Error ? e.message : "Could not connect.");
        setStatus("Connection failed");
        return false;
      } finally {
        if (epoch === generation.current) setReady(true);
      }
    },
    [token],
  );
  useEffect(() => {
    if (!auth.isSignedIn) return;
    const lifecycle = generation;
    lifecycle.current++;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return () => {
      lifecycle.current++;
    };
  }, [auth.isSignedIn, load]);
  useEffect(() => {
    if (!auth.isSignedIn) return;
    const listener = AppState.addEventListener("change", (value) => {
      if (value === "active") void load(spaceId);
    });
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void load(spaceId);
    }, 30000);
    return () => {
      listener.remove();
      clearInterval(timer);
    };
  }, [auth.isSignedIn, load, spaceId]);
  async function drain() {
    if (processing.current || !base.current || !pending.current.length) return;
    processing.current = true;
    const epoch = generation.current;
    setStatus("Saving");
    let failure = "";
    try {
      failure = await drainSaves({
        base,
        pending,
        live: () => epoch === generation.current,
        write: async (sent, action, operationId) =>
          writeCloud(
            await token(),
            sent.spaceId,
            sent.revision,
            action,
            operationId,
          ),
        read: async (space) => readCloud(await token(), space),
        publish: () => setState(optimistic()),
        notify: (message) => setToast(message, "error"),
      });
    } finally {
      if (epoch === generation.current) processing.current = false;
    }
    if (epoch !== generation.current) return;
    setError(failure);
    setStatus(failure ? "Save failed" : "Synced");
  }
  function dispatch(action: Action, onSaved?: SaveResult) {
    if (action.type === "session") {
      setToast("Cloud roles are assigned by your care administrator.");
      return false;
    }
    if (!base.current || error) {
      if (onSaved)
        onSaved("Refresh your cloud connection before making changes.");
      else
        setToast(
          "Refresh your cloud connection before making changes.",
          "error",
        );
      return false;
    }
    try {
      const entry = {
        action: changedProfile(action, state.profile),
        operationId: randomUUID(),
        onSaved,
      };
      const next = applyOptimistic(
        optimistic(),
        entry.action,
        entry.operationId,
      );
      pending.current.push(entry);
      setState(next);
      void drain();
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unable to update.";
      if (onSaved) onSaved(message);
      else setToast(message, "error");
      return false;
    }
  }
  const matchReport = useCallback(
    async (recordId: string, mode: "read" | "generate") => {
      const epoch = generation.current;
      const canRead = () =>
        !signingOut.current && generation.current === epoch &&
        base.current?.spaceId === spaceId && base.current.recordsAccess &&
        base.current.state.session?.role === "Patient" &&
        base.current.state.records.some((record) => record.id === recordId && record.fileId);
      if (!canRead()) throw new Error("Record access unavailable.");
      const report = await cloudRequest<import("./store").DoctorMatch>(
        await token(),
        `/v1/records/${encodeURIComponent(recordId)}/doctor-match?space=${encodeURIComponent(spaceId)}`,
        mode === "generate" ? { method: "POST", body: JSON.stringify({ consent: true }) } : { cache: "no-store" },
      );
      if (!canRead()) throw new Error("Record access changed.");
      return report;
    },
    [spaceId, token],
  );

  async function upload(asset: {
    uri: string;
    name: string;
    mimeType?: string;
    file?: globalThis.File;
  }) {
    if (!base.current) throw new Error("Cloud connection is not ready.");
    const response = await expoFetch(
      apiUrl +
        "/v1/files?validateMedical=1&summarize=1&space=" +
        encodeURIComponent(base.current.spaceId) +
        "&name=" +
        encodeURIComponent(asset.name),
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + (await token()),
          "Content-Type": asset.mimeType || "application/octet-stream",
        },
        body: await readAssetBody(asset),
      },
    );
    const result = await response.json();
    if (!response.ok) throw new CloudError(result.error || "Upload failed.", response.status);
    return result as { fileId: string; mime: string };
  }
  const readRecord = useCallback(async (fileId: string, signal: AbortSignal) => {
    const epoch = generation.current;
    const canRead = () =>
      !signal.aborted && !signingOut.current && generation.current === epoch &&
      base.current?.spaceId === spaceId && base.current.recordsAccess &&
      base.current.state.records.some((record) => record.fileId === fileId);
    if (!canRead()) throw new Error("Record access unavailable.");
    const bytes = await cloudBinaryRequest(
      await token(),
      "/v1/files/" + encodeURIComponent(fileId) + "?space=" + encodeURIComponent(spaceId),
      { cache: "no-store" },
      signal,
    );
    if (!canRead()) throw new Error("Record access changed.");
    return bytes;
  }, [spaceId, token]);
  async function downloadVerification(fileId: string) {
    if (!base.current || Platform.OS === "web")
      throw new Error("Open attachments in the mobile app.");
    const epoch = generation.current;
    const response = await expoFetch(
      apiUrl +
        "/v1/verification/documents/" +
        encodeURIComponent(fileId) +
        "?space=" +
        encodeURIComponent(base.current.spaceId),
      { headers: { Authorization: "Bearer " + (await token()) } },
    );
    if (!response.ok)
      throw new Error("Could not download this private attachment.");
    if (epoch !== generation.current)
      throw new Error("Your account changed. Open this file again.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (epoch !== generation.current || signingOut.current)
      throw new Error("Your account changed. Open this file again.");
    const extension = response.headers.get("Content-Type")?.includes("pdf")
      ? ".pdf"
      : ".image";
    const directory = new Directory(Paths.cache, "bloom-cloud-" + auth.userId);
    directory.create({ idempotent: true, intermediates: true });
    const file = new File(directory, "bloom-" + fileId + extension);
    file.create({ overwrite: true });
    await file.write(bytes);
    return file.uri;
  }
  return (
    <ClinicContext.Provider
      value={{
        state,
        ready,
        toast,
        toastTone,
        notify: setToast,
        dispatch,
        cloud: {
          calls: {
            join: async (visitId) =>
              cloudRequest(
                await token(),
                "/v1/calls/" +
                  encodeURIComponent(visitId) +
                  "/join?space=" +
                  encodeURIComponent(spaceId),
                { method: "POST", body: "{}" },
              ),
            status: async (visitId) =>
              cloudRequest(
                await token(),
                "/v1/calls/" +
                  encodeURIComponent(visitId) +
                  "/status?space=" +
                  encodeURIComponent(spaceId),
              ),
            state: async (visitId) =>
              cloudRequest(
                await token(),
                "/v1/calls/" +
                  encodeURIComponent(visitId) +
                  "/state?space=" +
                  encodeURIComponent(spaceId),
              ),
            end: async (visitId) => {
              await cloudRequest(
                await token(),
                "/v1/calls/" +
                  encodeURIComponent(visitId) +
                  "/end?space=" +
                  encodeURIComponent(spaceId),
                { method: "POST", body: "{}" },
              );
            },
            leave: async (visitId) => {
              await cloudRequest(
                await token(),
                "/v1/calls/" +
                  encodeURIComponent(visitId) +
                  "/leave?space=" +
                  encodeURIComponent(spaceId),
                { method: "POST", body: "{}" },
              );
            },
          },
          verification: {
            request: async <T,>(path: string, body?: unknown) =>
              cloudRequest<T>(
                await token(),
                "/v1/verification" + path,
                body === undefined
                  ? {}
                  : { method: "POST", body: JSON.stringify(body) },
              ),
            upload: async (asset) => {
              const epoch = generation.current;
              const response = await expoFetch(
                apiUrl +
                  "/v1/verification/documents?consent=1&name=" +
                  encodeURIComponent(asset.name),
                {
                  method: "POST",
                  headers: {
                    Authorization: "Bearer " + (await token()),
                    "Content-Type":
                      asset.mimeType || "application/octet-stream",
                  },
                  body: await readAssetBody(asset),
                },
              );
              const result = await response.json();
              if (epoch !== generation.current || signingOut.current)
                throw new Error(
                  "Your account changed. Try again after signing in.",
                );
              if (!response.ok)
                throw new Error(result.error || "Evidence upload failed.");
              return result;
            },
            download: downloadVerification,
          },
          reminders: {
            read: async () =>
              cloudRequest(
                await token(),
                "/v1/reminders?space=" + encodeURIComponent(spaceId),
              ),
            save: async (preferences, revision) =>
              cloudRequest(
                await token(),
                "/v1/reminders?space=" + encodeURIComponent(spaceId),
                {
                  method: "POST",
                  body: JSON.stringify({ preferences, revision }),
                },
              ),
            register: async (device) => {
              await cloudRequest(
                await token(),
                "/v1/reminders/device?space=" + encodeURIComponent(spaceId),
                { method: "POST", body: JSON.stringify(device) },
              );
              await markReminderRegistration();
            },
            test: async (id) => {
              await cloudRequest(
                await token(),
                "/v1/reminders/test?space=" + encodeURIComponent(spaceId),
                { method: "POST", body: JSON.stringify({ id }) },
              );
            },
          },
          calendarToken: token,
          voice: {
            token,
            status: async () => cloudRequest(await token(), "/v1/voice/status"),
            sttToken: async () =>
              cloudRequest(await token(), "/v1/voice/stt-token", {
                method: "POST",
                body: JSON.stringify({}),
              }),
            synthesizeTts: async (language, signal) =>
              cloudBinaryRequest(
                await token(),
                "/v1/voice/tts",
                {
                  method: "POST",
                  body: JSON.stringify({ language }),
                },
                signal,
              ),
          },
          status,
          doctorApproved,
          recordsAccessible,
          error,
          spaces,
          spaceId,
          userId: auth.userId || "",
          refresh: async () => {
            await load(spaceId);
          },
          select: async (value) => {
            if (processing.current) {
              throw new Error("Wait for your changes to finish saving.");
            }
            setReady(false);
            if (!(await load(value)))
              throw new Error("Could not open the selected care space.");
          },
          signOut: async () => {
            if (signingOut.current) return;
            if (processing.current)
              throw new Error(
                "Wait for your care changes to finish saving before signing out.",
              );
            signingOut.current = true;
            generation.current++;
            pending.current = [];
            clearRecordPreviews();
            try {
              try {
                await revokeServerReminders(await token().catch(() => ""));
              } catch {
              }
              await clearMedicineReminders();
              await clearFamilyCache();
              await clearSelectedOrganization();
              await clearWorkspaceRequests();
              await auth.signOut();
              setAuthFlow({ busy: false, error: "" });
              base.current = null;
              if (Platform.OS !== "web") {
                try {
                  const directory = new Directory(
                    Paths.cache,
                    "bloom-cloud-" + auth.userId,
                  );
                  if (directory.exists) directory.delete();
                } catch {
                }
              }
              router.replace("/sign-in");
            } catch (failure) {
              signingOut.current = false;
              throw failure;
            }
          },
          deleteAccount: async (confirm) => {
            await cloudRequest(await token(), "/v1/account/delete", {
              method: "POST",
              body: JSON.stringify({ confirm }),
            });
          },
          recordAccess: async () =>
            cloudRequest(
              await token(),
              "/v1/records/access?space=" + encodeURIComponent(spaceId),
            ),
          setRecordAccess: async (userId, granted) => {
            await cloudRequest(
              await token(),
              "/v1/records/access?space=" + encodeURIComponent(spaceId),
              { method: "POST", body: JSON.stringify({ userId, granted }) },
            );
          },
          amendRecord: async (recordId, detail, reason) => {
            if (processing.current || !base.current)
              throw new Error(
                "Wait for changes to save before correcting a record.",
              );
            processing.current = true;
            try {
              await cloudRequest(
                await token(),
                "/v1/records/" +
                  encodeURIComponent(recordId) +
                  "/amend?space=" +
                  encodeURIComponent(spaceId),
                {
                  method: "POST",
                  body: JSON.stringify({
                    revision: base.current.revision,
                    detail,
                    reason,
                  }),
                },
              );
            } finally {
              processing.current = false;
              await drain();
            }
            await load(spaceId);
          },
          recordHistory: async (recordId) =>
            cloudRequest(
              await token(),
              "/v1/records/" +
                encodeURIComponent(recordId) +
                "/history?space=" +
                encodeURIComponent(spaceId),
            ),
          providers: async (query) => listCloudProviders(await token(), query),
          providerDetails: async (id) =>
            (
              await cloudRequest<{ provider: PublicProvider }>(
                await token(),
                `/v1/providers/${encodeURIComponent(id)}`,
              )
            ).provider,
          providerFavorite: async (id, favorite) =>
            (
              await cloudRequest<{ favorite: boolean }>(
                await token(),
                `/v1/providers/${encodeURIComponent(id)}/favorite`,
                {
                  method:
                    favorite === undefined
                      ? "GET"
                      : favorite
                        ? "PUT"
                        : "DELETE",
                },
              )
            ).favorite,
          directory: {
            organizations: async (search) =>
              (
                await cloudRequest<{ organizations: CloudOrganization[] }>(
                  await token(),
                  "/v1/organizations?search=" + encodeURIComponent(search),
                )
              ).organizations,
            workspaces: async (search) => {
              const accessToken = await token();
              const rows: CloudWorkspace[] = [];
              let cursor: string | null = null;
              do {
                const query = new URLSearchParams({ search });
                if (cursor) query.set("cursor", cursor);
                const page: {
                  workspaces: CloudWorkspace[];
                  nextCursor: string | null;
                } = await cloudRequest(
                  accessToken,
                  "/v1/workspaces?" + query.toString(),
                );
                rows.push(...page.workspaces);
                cursor = page.nextCursor;
              } while (cursor);
              return rows;
            },
            requests: async () =>
              (
                await cloudRequest<{ requests: CloudWorkspaceRequest[] }>(
                  await token(),
                  "/v1/workspaces/requests",
                )
              ).requests,
            join: async (spaceId) => {
              await cloudRequest(await token(), "/v1/workspaces/join", {
                method: "POST",
                body: JSON.stringify({ spaceId }),
              });
            },
          },
          availability: {
            get: async (providerId) =>
              getCloudAvailability(await token(), providerId),
            save: async (schedule) =>
              saveCloudAvailability(await token(), schedule),
          },
          matchReport,
          scanPrescription: async (recordId) =>
            (await cloudRequest<{ medicines: PrescriptionDraft[] }>(
              await token(),
              `/v1/records/${encodeURIComponent(recordId)}/scan-prescription?space=${encodeURIComponent(spaceId)}`,
              { method: "POST", body: JSON.stringify({ consent: true }) },
            )).medicines,
          upload,
          readRecord,
        },
      }}
    >
      {children}
    </ClinicContext.Provider>
  );
}
