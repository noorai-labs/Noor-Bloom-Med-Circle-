import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { CloudError } from "../cloud-api";
import { useLoginAudience } from "../login-audience";
import { formatDate } from "../clinic";
import { useClinic } from "../store";
import {
  Avatar,
  Body,
  Button,
  Card,
  Chip,
  Chips,
  Confirm,
  DatePickerField,
  Field,
  Icon,
  type IconName,
  Label,
  Screen,
  Skeleton,
  styles,
  theme,
  Title,
  Touch,
} from "../components";
import {
  DocumentRow,
  SectionHead,
  StatusNotice,
  StatusPill,
  Steps,
  type Tone,
} from "../components/verification-ui";
import type {
  VerificationApplication,
  VerificationDetails,
  VerificationKind,
  VerificationSnapshot,
  VerificationStatus,
} from "../verification-types";
import { verificationExpired, doctorStats, parseDoctorStat, parseClinicCoordinates, parsePublicPhotoUrl, verificationDay } from "../verification-types";
import {
  fetchOrganizations,
  getSelectedOrganization,
  getOrganization,
  type Organization,
} from "../organizations";
const empty: VerificationDetails = {
  fullName: "",
  country: "India",
  authority: "",
  registrationNumber: "",
  qualification: "",
  consent: false,
};
function failure(e: unknown) {
  return e instanceof Error ? e.message : "Unable to complete this request.";
}
function isImageEvidence(doc: { name: string; mime?: string }) {
  if (doc.mime) {
    return doc.mime.toLowerCase().startsWith("image/");
  }
  return /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(doc.name);
}

function useEvidence() {
  const { cloud, notify } = useClinic();
  const [viewing, setViewing] = useState<{
    id: string;
    name: string;
    mime?: string;
  } | null>(null);
  const [uri, setUri] = useState("");
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const openDocIdRef = useRef<string | null>(null);
  const exportSeqRef = useRef(0);

  const openDocument = (doc: { id: string; name: string; mime?: string }) => {
    if (!cloud) return;
    openDocIdRef.current = doc.id;
    exportSeqRef.current += 1;
    setViewing(doc);
    setUri("");
    setError("");
    setSaveError("");
    setSaving(false);
    setImageFailed(false);
    setBusy(true);
    void cloud.verification
      .download(doc.id)
      .then((localUri) => {
        if (openDocIdRef.current === doc.id) {
          setUri(localUri);
        }
      })
      .catch((e) => {
        if (openDocIdRef.current === doc.id) {
          setError(failure(e));
        }
      })
      .finally(() => {
        if (openDocIdRef.current === doc.id) {
          setBusy(false);
        }
      });
  };

  const downloadDocument = () => {
    if (!viewing || !uri) return;
    const targetDoc = viewing;
    const exportSeq = ++exportSeqRef.current;
    const isOwner = () =>
      exportSeq === exportSeqRef.current &&
      openDocIdRef.current === targetDoc.id;

    setSaving(true);
    setSaveError("");
    void (async () => {
      if (Platform.OS === "web") {
        if (typeof document === "undefined") {
          throw new Error("Browser download is unavailable.");
        }
        const link = document.createElement("a");
        link.href = uri;
        link.download = targetDoc.name || "verification-evidence";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        if (isOwner()) notify("Document download started");
        return;
      }
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error("Saving or sharing is unavailable on this device.");
      }
      await Sharing.shareAsync(uri, { dialogTitle: targetDoc.name });
      if (isOwner()) notify("Document ready to save");
    })()
      .catch((e) => {
        if (isOwner()) setSaveError(failure(e));
      })
      .finally(() => {
        if (isOwner()) setSaving(false);
      });
  };

  const closeViewer = () => {
    openDocIdRef.current = null;
    exportSeqRef.current += 1;
    setViewing(null);
    setUri("");
    setError("");
    setSaveError("");
    setSaving(false);
    setImageFailed(false);
  };

  const confirmation = (
    <Modal
      visible={!!viewing}
      animationType="slide"
      onRequestClose={closeViewer}
    >
      <View style={{ flex: 1, backgroundColor: "#0F172A" }}>
        <View
          style={{
            paddingTop: 52,
            paddingBottom: 14,
            paddingHorizontal: 16,
            backgroundColor: "#1E293B",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <Touch
            label="Close document viewer"
            onPress={closeViewer}
            style={{
              width: 38,
              height: 38,
              borderRadius: 11,
              backgroundColor: "rgba(255,255,255,0.12)",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="close" size={20} color="white" />
          </Touch>
          <View style={{ flex: 1 }}>
            <Text
              numberOfLines={1}
              style={{ color: "white", fontSize: 15, fontWeight: "700" }}
            >
              {viewing?.name || "Evidence"}
            </Text>
            <Text style={{ color: "#94A3B8", fontSize: 12 }}>
              In-app evidence preview
            </Text>
          </View>
          <Touch
            label="Download document"
            disabled={!uri || busy || saving}
            onPress={downloadDocument}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 9,
              borderRadius: 11,
              backgroundColor: theme.green,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              opacity: !uri || busy || saving ? 0.45 : 1,
            }}
          >
            <Icon name="download-outline" size={17} color="white" />
            <Text style={{ color: "white", fontSize: 13, fontWeight: "700" }}>
              {saving ? "Saving…" : "Download"}
            </Text>
          </Touch>
        </View>

        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            padding: 16,
          }}
        >
          {busy && (
            <View style={{ alignItems: "center", gap: 12 }}>
              <ActivityIndicator size="large" color="#34D399" />
              <Text style={{ color: "#CBD5E1", fontSize: 14 }}>
                Loading evidence securely…
              </Text>
            </View>
          )}
          {!busy && !!error && (
            <View
              style={{
                backgroundColor: "#FEF2F2",
                borderRadius: 16,
                padding: 16,
                gap: 10,
                maxWidth: 340,
                width: "100%",
              }}
            >
              <Text
                style={{ color: "#991B1B", fontSize: 15, fontWeight: "700" }}
              >
                Unable to load document
              </Text>
              <Text style={{ color: "#991B1B", fontSize: 13 }}>{error}</Text>
              {viewing && (
                <Button
                  title="Retry"
                  secondary
                  onPress={() => openDocument(viewing)}
                />
              )}
            </View>
          )}
          {!busy && !!saveError && (
            <View
              style={{
                backgroundColor: "#FEF2F2",
                borderRadius: 12,
                padding: 12,
                marginBottom: 12,
                maxWidth: 340,
                width: "100%",
              }}
            >
              <Text style={{ color: "#991B1B", fontSize: 13 }}>
                {saveError}
              </Text>
            </View>
          )}
          {!busy &&
            !error &&
            !!uri &&
            viewing &&
            isImageEvidence(viewing) &&
            !imageFailed && (
              <Image
                source={{ uri }}
                onError={() => setImageFailed(true)}
                style={{ width: "100%", height: "100%", borderRadius: 12 }}
                resizeMode="contain"
              />
            )}
          {!busy &&
            !error &&
            !!uri &&
            viewing &&
            (!isImageEvidence(viewing) || imageFailed) && (
            <View
              style={{
                backgroundColor: "#1E293B",
                borderRadius: 20,
                padding: 24,
                alignItems: "center",
                gap: 14,
                maxWidth: 340,
                width: "100%",
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.1)",
              }}
            >
              <View
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 16,
                  backgroundColor: "rgba(52, 211, 153, 0.15)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="document-text-outline" size={28} color="#34D399" />
              </View>
              <Text
                style={{
                  color: "white",
                  fontSize: 16,
                  fontWeight: "700",
                  textAlign: "center",
                }}
              >
                {viewing.name}
              </Text>
              <Text
                style={{
                  color: "#94A3B8",
                  fontSize: 13,
                  textAlign: "center",
                  lineHeight: 19,
                }}
              >
                Inline preview supports images. Tap Download below to save or
                open this file on your device.
              </Text>
              <Button
                title={saving ? "Preparing…" : "Download file"}
                icon="download-outline"
                disabled={saving}
                onPress={downloadDocument}
              />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
  return { setOpening: openDocument, error, busy, confirmation };
}
export function VerificationScreen() {
  const { cloud, state } = useClinic();
  const client = useRef(cloud?.verification);
  useEffect(() => {
    client.current = cloud?.verification;
  }, [cloud]);
  const [snapshot, setSnapshot] = useState<VerificationSnapshot | null>(null);
  const params = useLocalSearchParams<{
    kind?: string;
    orgId?: string;
    orgName?: string;
  }>();
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(() => {
    if (!params.orgId) return null;
    return getOrganization(params.orgId) ?? null;
  });
  const [orgHydrated, setOrgHydrated] = useState<boolean>(
    !!(params.orgId && getOrganization(params.orgId)),
  );
  const { audience, ready: audienceReady } = useLoginAudience();
  const explicitParamKind: VerificationKind | null =
    params.kind === "Doctor" ||
    params.kind === "Nurse" ||
    params.kind === "Patient"
      ? params.kind
      : null;
  const sessionRole = state.session?.role;
  const allowedKinds: VerificationKind[] =
    sessionRole === "Doctor" || sessionRole === "Nurse"
      ? [sessionRole]
      : explicitParamKind
        ? [explicitParamKind]
        : !sessionRole &&
            audienceReady &&
            (audience === "Doctor" ||
              audience === "Nurse" ||
              audience === "Patient")
          ? [audience]
          : sessionRole === "Patient"
            ? ["Patient"]
            : ["Patient", "Doctor", "Nurse"];
  const [kindState, setKind] = useState<VerificationKind>(allowedKinds[0]);
  const kind = allowedKinds.length === 1 ? allowedKinds[0] : kindState;
  const [details, setDetails] = useState<VerificationDetails>(() => {
    const org = params.orgId ? getOrganization(params.orgId) : undefined;
    return {
      ...empty,
      organizationId: params.orgId,
      organizationName: org?.name || params.orgName,
    };
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      let resolved: Organization | null = params.orgId
        ? getOrganization(params.orgId) ?? null
        : null;
      if (!resolved) {
        const saved = await getSelectedOrganization();
        if (!active) return;
        if (saved && (!params.orgId || saved.id === params.orgId)) {
          resolved = saved;
        }
      }
      if (!resolved && params.orgId) {
        try {
          const allOrgs = cloud
            ? (await cloud.directory.organizations("")).map((o) => ({
                id: o.id,
                name: o.name,
                city: "",
                state: "",
                type: "Clinic System" as const,
                licenseNumber: "",
                verified: true,
                departments: [],
                description: "",
                badge: o.code || o.name.slice(0, 4).toUpperCase(),
              }))
            : await fetchOrganizations("");
          if (!active) return;
          resolved = allOrgs.find((o) => o.id === params.orgId) ?? null;
        } catch {
        }
      }
      if (!active) return;
      if (resolved) {
        setSelectedOrg(resolved);
        setDetails((d) => ({
          ...d,
          organizationId: resolved.id,
          organizationName: resolved.name,
        }));
      }
      setOrgHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, [cloud, params.orgId]);
  const [documents, setDocuments] = useState<
    { id: string; name: string; mime: string }[]
  >([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [history, setHistory] = useState<
    { revision: number; action: string; reason: string; created_at: string }[]
  >([]);
  const evidence = useEvidence();
  const open = useRef(true);
  const load = useCallback(async () => {
    if (!client.current) return;
    setError("");
    try {
      const value = await client.current.request<VerificationSnapshot>("");
      if (!open.current) return;
      setSnapshot(value);
      return true;
    } catch (e) {
      if (!open.current) return;
      setError(failure(e));
      return false;
    }
  }, []);
  useEffect(() => {
    open.current = true;
    void load();
    return () => {
      open.current = false;
    };
  }, [load]);
  const application = snapshot?.applications.find((a) => a.kind === kind);
  const expired = !!application && verificationExpired(application);
  // The revision being replaced, so a submitted or newer application closes the form.
  const [reapplying, setReapplying] = useState<number | null>(null);
  const correcting =
    !!application &&
    (["Rejected", "Needs information"].includes(application.status) ||
      (expired && reapplying === application.revision));
  const editable = !!snapshot && (!application || correcting);
  const waiting = application?.status === "Submitted";
  const staff =
    !!snapshot?.reviewer &&
    (sessionRole === "Admin" || (audienceReady && audience === "Admin"));
  // Pull to refresh covers a saved application, except while a form is open.
  const showIntro =
    (!!snapshot && !application) || staff || allowedKinds.length > 1;

  const prefilledRevision = useRef<number | null>(null);
  useEffect(() => {
    if (
      !application ||
      !correcting ||
      prefilledRevision.current === application.revision
    ) {
      return;
    }
    prefilledRevision.current = application.revision;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      setDetails((prev) => ({
        ...empty,
        ...application.details,
        organizationId:
          prev.organizationId || application.details.organizationId,
        organizationName:
          prev.organizationName || application.details.organizationName,
        consent: false,
      }));
    })();
    return () => {
      active = false;
    };
  }, [application, correcting]);

  if (
    cloud &&
    kind === "Doctor" &&
    snapshot &&
    !application &&
    orgHydrated &&
    !selectedOrg
  ) {
    return <Redirect href="/doctor-entry?step=org-search" />;
  }
  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }
  function choose(value: string) {
    setKind(value as VerificationKind);
    setDetails({ ...empty, fullName: state.profile.name || "" });
    setDocuments([]);
    setHistory([]);
    setMessage("");
    setError("");
  }
  async function attach() {
    if (!cloud) return;
    if (!details.consent)
      throw new Error(
        "Give consent to upload and manual review before attaching evidence.",
      );
    const result = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "image/jpeg", "image/png"],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (asset.size && asset.size > 5 * 1024 * 1024)
      throw new Error("Choose a document no larger than 5 MB.");
    const doc = await cloud.verification.upload(asset);
    setDocuments((old) => [...old, doc]);
  }
  const look = application && statusLook(application, expired);
  const refreshButton = (
    <Touch
      label="Refresh verification status"
      disabled={busy}
      onPress={() => void act(load)}
      style={{
        width: 44,
        height: 44,
        borderRadius: 14,
        backgroundColor: theme.mint,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name="refresh-outline" size={20} />
    </Touch>
  );
  return (
    <Screen
      title="Verification"
      subtitle="Reviewed by people. Recorded securely."
      back
      noGuard
      // A new reviewer decision would replace what is typed, so an open form has no pull.
      onRefresh={
        cloud && !editable
          ? () => Promise.all([cloud.refresh(), load()])
          : undefined
      }
    >
      {!cloud ? (
        <Card>
          <Body>
            Sign in to your cloud account to submit verification. Local demo
            accounts cannot be verified.
          </Body>
        </Card>
      ) : (
        <>
          {showIntro && (
            <Card style={{ gap: 14, backgroundColor: "white" }}>
              <SectionHead
                icon="shield-checkmark-outline"
                title={kind === "Patient" ? "Verify your identity" : `Verify as a ${kind.toLowerCase()}`}
                body={
                  kind === "Patient"
                    ? "A person on our team checks your details. This is separate from signing in."
                    : "A person on our team checks your identity, registration and qualifications."
                }
                right={refreshButton}
              />
              {allowedKinds.length > 1 && (
                <Chips values={allowedKinds} value={kind} onChange={choose} />
              )}
              {staff && (
                <Button
                  title="Open staff review queue"
                  onPress={() => router.push("/verification-review")}
                />
              )}
            </Card>
          )}
          {application && look && (
            <Card style={{ gap: 14, backgroundColor: "white" }}>
              <View style={[styles.row, { justifyContent: "space-between", gap: 12 }]}>
                <View style={{ flex: 1 }}>
                  <Title small>{application.kind} verification</Title>
                  <Body muted>{application.details.fullName}</Body>
                </View>
                <StatusPill title={expired ? "Expired" : application.status} tone={look.tone} />
                {correcting && !showIntro && refreshButton}
              </View>

              <StatusNotice tone={look.tone} icon={look.icon} title={look.title}>
                {look.body}
              </StatusNotice>

              {expired && !editable && (
                <Button
                  title="Apply again"
                  icon="refresh-outline"
                  disabled={busy}
                  onPress={() => {
                    setMessage("");
                    setError("");
                    setReapplying(application.revision);
                  }}
                />
              )}

              {!!application.reason && !expired && (
                <View style={{ gap: 2 }}>
                  <Label>Note from our team</Label>
                  <Body>{application.reason}</Body>
                </View>
              )}

              {(application.details.organizationName ||
                (application.kind === "Doctor" && selectedOrg?.name)) ? (
                <View
                  style={{
                    backgroundColor: "#F8FAFC",
                    padding: 10,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: "#E2E8F0",
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: theme.muted, textTransform: "uppercase" }}>
                    Affiliated Organization
                  </Text>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: theme.ink, marginTop: 2 }}>
                    {application.details.organizationName || selectedOrg?.name}
                  </Text>
                </View>
              ) : null}

              {application.details.authority ? (
                <Body muted style={{ fontSize: 13 }}>
                  {application.details.authority} · Reg: {application.details.registrationNumber}
                </Body>
              ) : null}
              {staff && !expired && (
                <Body muted style={{ fontSize: 11 }}>Application revision {application.revision}</Body>
              )}

              {!!application.documents.length && (
                <View style={{ gap: 8 }}>
                  <Label>{expired ? "Documents you sent before" : "Documents you sent"}</Label>
                  {application.documents.map((doc) => (
                    <DocumentRow
                      key={doc.id}
                      name={doc.name}
                      disabled={evidence.busy}
                      onOpen={() => evidence.setOpening(doc)}
                    />
                  ))}
                </View>
              )}

              <Button
                title={history.length ? "Hide application history" : "View application history"}
                secondary
                disabled={busy}
                onPress={() =>
                  history.length
                    ? setHistory([])
                    : void act(async () =>
                        setHistory(
                          await cloud.verification.request(
                            "/" + application.id + "/history",
                          ),
                        ),
                      )
                }
              />
              {history.map((event) => (
                <View
                  key={event.revision}
                  style={{ borderLeftWidth: 2, borderLeftColor: "#BFE0D5", paddingLeft: 12, gap: 2 }}
                >
                  <Body style={{ fontWeight: "700" }}>{event.action}</Body>
                  <Body muted style={{ fontSize: 12, lineHeight: 18 }}>
                    {serverDay(event.created_at) || event.created_at}
                  </Body>
                  {!!event.reason && <Body style={{ fontSize: 13 }}>{event.reason}</Body>}
                </View>
              ))}
            </Card>
          )}
          {editable && kind === "Doctor" && !application && !orgHydrated ? (
            <Card style={{ gap: 10 }}>
              <Skeleton width="60%" height={18} />
              <Skeleton width="90%" height={14} />
              <Body muted>Checking organization selection…</Body>
            </Card>
          ) : editable ? (
            <>
              <Card style={{ gap: 14, backgroundColor: "white" }}>
                <SectionHead
                  icon="person-outline"
                  title={expired ? "Check your details" : application ? "Correct your details" : "Your details"}
                  body="As written on your identity document."
                />
                {kind === "Doctor" && (selectedOrg?.name || details.organizationName) && (
                <View
                  style={{
                    backgroundColor: "#F0FDF4",
                    padding: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: "#86EFAC",
                    gap: 6,
                  }}
                >
                  <View style={[styles.row, { justifyContent: "space-between" }]}>
                    <Text style={{ fontSize: 11, fontWeight: "700", color: theme.green, textTransform: "uppercase" }}>
                      Chosen Organization
                    </Text>
                    <Touch
                      label="Change organization"
                      onPress={() => {
                        setDetails((d) => ({
                          ...d,
                          organizationId: undefined,
                          organizationName: undefined,
                          specialty: "",
                        }));
                        router.replace("/doctor-entry?step=org-search");
                      }}
                    >
                      <Text style={{ color: theme.green, fontSize: 12, fontWeight: "700" }}>
                        Change
                      </Text>
                    </Touch>
                  </View>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: theme.ink }}>
                    {selectedOrg?.name || details.organizationName}
                  </Text>
                  {selectedOrg && (selectedOrg.city || selectedOrg.licenseNumber) && (
                    <Body muted style={{ fontSize: 12 }}>
                      {[
                        [selectedOrg.city, selectedOrg.state]
                          .filter(Boolean)
                          .join(", "),
                        selectedOrg.licenseNumber
                          ? `License: ${selectedOrg.licenseNumber}`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Body>
                  )}
                </View>
              )}

                <Field
                label="Full legal name"
                value={details.fullName}
                onChange={(fullName) => setDetails((d) => ({ ...d, fullName }))}
              />
                <StatusNotice tone="good" icon="lock-closed-outline">
                  For people in India. Share only what is needed. Do not enter your Aadhaar number, and hide it in any
                  document you add.
                </StatusNotice>
              </Card>
              {kind !== "Patient" && (
                <>
                  <Card style={{ gap: 14, backgroundColor: "white" }}>
                    <SectionHead
                      icon="ribbon-outline"
                      title="Professional registration"
                      body="We check these with your documents."
                    />
                  <Field
                    label="Registering council / authority"
                    value={details.authority}
                    onChange={(authority) =>
                      setDetails((d) => ({ ...d, authority }))
                    }
                    placeholder={
                      kind === "Doctor"
                        ? "Your State Medical Council"
                        : "Your State Nursing Council"
                    }
                  />
                  {kind === "Doctor" && (
                    <View style={{ gap: 8 }}>
                      {[
                        ["Karnataka Medical Council", "Delhi Medical Council"],
                        [
                          "Maharashtra Medical Council",
                          "National Medical Commission",
                        ],
                      ].map((row) => (
                        <View
                          key={row[0]}
                          style={{ flexDirection: "row", gap: 8 }}
                        >
                          {row.map((council) => {
                            const active = details.authority === council;
                            return (
                              <Touch
                                key={council}
                                label={council}
                                selected={active}
                                onPress={() =>
                                  setDetails((d) => ({
                                    ...d,
                                    authority: council,
                                  }))
                                }
                                style={{
                                  flex: 1,
                                  minHeight: 48, paddingVertical: 10,
                                  paddingHorizontal: 8,
                                  borderRadius: 12,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  backgroundColor: active
                                    ? theme.green
                                    : "white",
                                  borderWidth: 1,
                                  borderColor: active
                                    ? theme.green
                                    : theme.border,
                                }}
                              >
                                <Text
                                  numberOfLines={2}
                                  style={{
                                    fontSize: 12,
                                    fontWeight: "600",
                                    color: active ? "white" : theme.ink,
                                    textAlign: "center",
                                  }}
                                >
                                  {council}
                                </Text>
                              </Touch>
                            );
                          })}
                        </View>
                      ))}
                    </View>
                  )}
                  <Field
                    label="Professional registration number"
                    value={details.registrationNumber}
                    onChange={(registrationNumber) =>
                      setDetails((d) => ({ ...d, registrationNumber }))
                    }
                  />
                  <Field
                    label="Qualification"
                    value={details.qualification}
                    onChange={(qualification) =>
                      setDetails((d) => ({ ...d, qualification }))
                    }
                  />
                  {kind === "Doctor" && (
                    <Field
                      label="Primary medical specialty"
                      value={details.specialty || ""}
                      onChange={(specialty) =>
                        setDetails((d) => ({ ...d, specialty }))
                      }
                      placeholder="e.g. General Medicine, Cardiology, Pediatrics"
                    />
                  )}
                  </Card>
                  <Card style={{ gap: 14, backgroundColor: "white" }}>
                    <SectionHead
                      icon="eye-outline"
                      title="Public profile"
                      body="Optional. Patients see this after approval."
                    />
                  <Field
                    label="Public profile photo URL (optional)"
                    value={details.publicPhotoUrl ?? ""}
                    onChange={(publicPhotoUrl) =>
                      setDetails((current) => ({ ...current, publicPhotoUrl }))
                    }
                    placeholder="https://"
                  />
                  <Body muted>Use a public link to a photo you want patients to see after approval.</Body>
                  <Field
                    label="Public clinic coordinates (optional)"
                    value={details.clinicCoordinates ?? ""}
                    onChange={(clinicCoordinates) =>
                      setDetails((current) => ({ ...current, clinicCoordinates }))
                    }
                    placeholder="Latitude, longitude"
                  />
                  <Body muted>Use your public clinic location. This pin appears on your provider profile after approval.</Body>
                  {kind === "Doctor" && (
                    <>
                      <Body muted>Optional profile statistics. Patients see these as provider-reported after approval.</Body>
                      {doctorStats.map((stat) => (
                        <Field
                          key={stat.key}
                          label={stat.label}
                          value={details[stat.key] ?? ""}
                          numeric={!stat.decimal}
                          onChange={(value) =>
                            setDetails((current) => ({ ...current, [stat.key]: value }))
                          }
                        />
                      ))}
                    </>
                  )}
                  </Card>
                </>
              )}
              <Card style={{ gap: 14, backgroundColor: "white" }}>
                <SectionHead
                  icon="document-attach-outline"
                  title="Your documents"
                  body={
                    kind === "Patient"
                      ? "Add a document that shows your identity."
                      : "Add your identity document and your registration or qualification documents."
                  }
                />
                {kind === "Nurse" && (
                  <Body muted style={{ fontSize: 13, lineHeight: 19 }}>
                    A NUID alone does not show that you hold a nursing licence.
                  </Body>
                )}
                <Touch
                label={
                  details.consent
                    ? "Consent given · tap to withdraw"
                    : "I consent to upload and manual review of this evidence"
                }
                selected={details.consent}
                disabled={busy}
                onPress={() =>
                  void act(async () => {
                    if (details.consent) {
                      for (const doc of documents)
                        await cloud.verification.request("/documents/remove", {
                          id: doc.id,
                        });
                      setDocuments([]);
                    }
                    setDetails((d) => ({ ...d, consent: !d.consent }));
                  })
                }
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  padding: 13,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: details.consent ? theme.green : theme.border,
                  backgroundColor: details.consent ? "#F0FDF4" : "#F8FAFC",
                }}
              >
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 6,
                    borderWidth: 2,
                    borderColor: details.consent ? theme.green : "#94A3B8",
                    backgroundColor: details.consent ? theme.green : "white",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {details.consent && (
                    <Icon name="checkmark" size={14} color="white" />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: "600",
                      color: theme.ink,
                      lineHeight: 18,
                    }}
                  >
                    I consent to upload and manual review of this evidence
                  </Text>
                  {details.consent && (
                    <Text
                      style={{
                        fontSize: 11,
                        color: theme.green,
                        fontWeight: "600",
                        marginTop: 2,
                      }}
                    >
                      Consent given · tap to withdraw
                    </Text>
                  )}
                </View>
              </Touch>
                {documents.map((doc) => (
                  <DocumentRow
                    key={doc.id}
                    name={doc.name}
                    disabled={busy}
                    onRemove={() =>
                      void act(async () => {
                        await cloud.verification.request("/documents/remove", {
                          id: doc.id,
                        });
                        setDocuments((old) =>
                          old.filter((d) => d.id !== doc.id),
                        );
                      })
                    }
                  />
                ))}
                {documents.length < 4 && (
                  <Touch
                    label={documents.length ? "Add another document" : "Add a document"}
                    disabled={busy}
                    onPress={() => void act(attach)}
                    style={{
                      alignItems: "center",
                      gap: 4,
                      paddingVertical: 18,
                      paddingHorizontal: 14,
                      borderRadius: 18,
                      borderWidth: 1.5,
                      borderStyle: "dashed",
                      borderColor: details.consent ? theme.green : "#C5D1D6",
                      backgroundColor: details.consent ? "#F3FBF8" : "#F8FAFC",
                    }}
                  >
                    {busy ? (
                      <ActivityIndicator color={theme.green} />
                    ) : (
                      <Icon
                        name="cloud-upload-outline"
                        size={26}
                        color={details.consent ? theme.green : theme.muted}
                      />
                    )}
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: "700",
                        textAlign: "center",
                        color: details.consent ? theme.green : theme.muted,
                      }}
                    >
                      {documents.length ? "Add another document" : "Add a document"}
                    </Text>
                    <Body muted style={{ fontSize: 12, lineHeight: 18, textAlign: "center" }}>
                      {details.consent
                        ? `PDF, JPEG or PNG, up to 5 MB each · ${documents.length} of 4 added`
                        : "Tick the consent box above first"}
                    </Body>
                  </Touch>
                )}
                {!!error && (
                  <StatusNotice tone="bad" icon="alert-circle-outline">
                    {error}
                  </StatusNotice>
                )}
                <Button
                  title={application && !expired ? "Send corrected application" : "Send for review"}
                  loading={busy}
                  disabled={busy}
                onPress={() =>
                  void act(async () => {
                    if (details.fullName.trim().length < 2) {
                      throw new Error("Enter your full legal name.");
                    }
                    if (kind !== "Patient") {
                      if (!details.authority.trim()) {
                        throw new Error("Enter or select your registering council.");
                      }
                      if (!details.registrationNumber.trim()) {
                        throw new Error("Enter your registration number.");
                      }
                      if (!details.qualification.trim()) {
                        throw new Error("Enter your qualification.");
                      }
                      if (kind === "Doctor" && !details.specialty?.trim()) {
                        throw new Error("Enter your primary medical specialty.");
                      }
                    }
                    if (kind !== "Patient" && details.clinicCoordinates?.trim() &&
                        !parseClinicCoordinates(details.clinicCoordinates)) {
                      throw new Error("Enter valid clinic coordinates as latitude, longitude.");
                    }
                    if (kind !== "Patient" && details.publicPhotoUrl?.trim() &&
                        !parsePublicPhotoUrl(details.publicPhotoUrl)) {
                      throw new Error("Enter a public HTTPS profile photo URL.");
                    }
                    if (kind === "Doctor") {
                      for (const stat of doctorStats) {
                        if (Number.isNaN(parseDoctorStat(details[stat.key], stat))) {
                          throw new Error(`Enter a valid value for ${stat.label.toLowerCase()}.`);
                        }
                      }
                    }
                    if (!details.consent) {
                      throw new Error("Tick the consent box before submitting.");
                    }
                    if (!documents.length) {
                      throw new Error("Attach at least one verification document.");
                    }
                    await cloud.verification.request("/submit", {
                      kind,
                      revision: application?.revision || 0,
                      details: {
                        ...details,
                        clinicCoordinates: details.clinicCoordinates?.trim(),
                        publicPhotoUrl: details.publicPhotoUrl?.trim(),
                        organizationId:
                          selectedOrg?.id || details.organizationId,
                        organizationName:
                          selectedOrg?.name || details.organizationName,
                      },
                      documents: documents.map((d) => d.id),
                    });
                    setDocuments([]);
                    setMessage(
                      "Application submitted. An authorised reviewer will check your evidence.",
                    );
                    await load();
                  })
                }
                />
              </Card>
            </>
          ) : null}
          {!!message && (
            <StatusNotice tone="good" icon="checkmark-circle-outline">
              {message}
            </StatusNotice>
          )}
          {(editable || expired || waiting) && (
            <Card style={{ gap: 14, backgroundColor: theme.mint }}>
              <Title small>What happens next</Title>
              <Steps
                steps={[
                  waiting ? "You sent your details and documents" : "Check your details and documents",
                  "Our team reviews them",
                  "You see the result on this page",
                ]}
                current={waiting ? 1 : undefined}
              />
            </Card>
          )}
          {!snapshot && !error && (
            <Card style={{ gap: 12, backgroundColor: "white" }}>
              <Skeleton width="60%" height={18} />
              <Skeleton width="100%" height={56} />
              <Skeleton width="40%" height={14} />
            </Card>
          )}
        </>
      )}
      {!!error && !editable && (
        <StatusNotice tone="bad" icon="alert-circle-outline">
          {error}
        </StatusNotice>
      )}
      {!!evidence.error && (
        <StatusNotice tone="bad" icon="alert-circle-outline">
          {evidence.error}
        </StatusNotice>
      )}
      {evidence.confirmation}
    </Screen>
  );
}
type StatusLook = { tone: Tone; icon: IconName; title: string; body: string };
/** What each status means for the applicant. */
function statusLook(application: VerificationApplication, expired: boolean): StatusLook {
  if (expired)
    return {
      tone: "warn",
      icon: "time-outline",
      title: application.validUntil
        ? "Your approval ended on " + formatDate(application.validUntil).replace(/ /g, "\u00a0")
        : "Your approval has ended",
      body: "Apply again to keep your profile verified.",
    };
  const sent = serverDay(application.submittedAt);
  switch (application.status) {
    case "Approved":
      return {
        tone: "good",
        icon: "shield-checkmark-outline",
        title: "You are verified",
        body: `Valid until ${formatDate(application.validUntil)}.`,
      };
    case "Needs information":
      return {
        tone: "warn",
        icon: "alert-circle-outline",
        title: "We need more information",
        body: "Read the note, then update your details and documents below.",
      };
    case "Rejected":
      return {
        tone: "bad",
        icon: "close-circle-outline",
        title: "Your application was not approved",
        body: "Read the note. You can correct your details below and send them again.",
      };
    case "Suspended":
      return {
        tone: "bad",
        icon: "pause-circle-outline",
        title: "Your verification is suspended",
        body: "You cannot send a new application while it is suspended.",
      };
    default:
      return {
        tone: "info",
        icon: "hourglass-outline",
        title: "Waiting for review",
        body: (sent ? `Sent on ${sent}. ` : "") + "You do not need to do anything now.",
      };
  }
}
/** The server sends UTC as "2027-01-01 13:10:00". Shown as the day on this phone. */
function serverDay(value: string) {
  const date = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
type ReviewHistoryEvent = {
  revision: number;
  actor_id?: string;
  action: string;
  reason: string;
  created_at: string;
};

const DECISION_META: Record<
  string,
  {
    bg: string;
    border: string;
    text: string;
    iconBg: string;
    icon: "checkmark-circle" | "alert-circle" | "close-circle" | "pause-circle";
    subtitle: string;
  }
> = {
  Approved: {
    bg: "#ECFDF5",
    border: "#10B981",
    text: "#065F46",
    iconBg: "#D1FAE5",
    icon: "checkmark-circle",
    subtitle: "Verify credentials and approve",
  },
  "Needs information": {
    bg: "#FFFBEB",
    border: "#F59E0B",
    text: "#92400E",
    iconBg: "#FEF3C7",
    icon: "alert-circle",
    subtitle: "Request updated evidence or details",
  },
  Rejected: {
    bg: "#FEF2F2",
    border: "#EF4444",
    text: "#991B1B",
    iconBg: "#FEE2E2",
    icon: "close-circle",
    subtitle: "Decline application with reason",
  },
  Suspended: {
    bg: "#FFF7ED",
    border: "#EA580C",
    text: "#9A3412",
    iconBg: "#FFEDD5",
    icon: "pause-circle",
    subtitle: "Temporarily suspend verification",
  },
};

type ReviewDraft = {
  reason: string;
  identityReference: string;
  registrationReference: string;
  validUntil: string;
  decision: VerificationStatus;
};

function ReviewCard({
  application,
  initialDraft,
  onDraftChange,
  onDone,
}: {
  application: VerificationApplication;
  initialDraft?: ReviewDraft;
  onDraftChange: (id: string, revision: number, draft: ReviewDraft | null) => void;
  onDone: (outcome?: string) => Promise<void>;
}) {
  const { cloud, state } = useClinic();
  const evidence = useEvidence();
  const [reason, setReason] = useState(initialDraft?.reason || ""),
    [identityReference, setIdentity] = useState(
      initialDraft?.identityReference || "",
    ),
    [registrationReference, setRegistration] = useState(
      initialDraft?.registrationReference || "",
    ),
    [validUntil, setExpiry] = useState(initialDraft?.validUntil || "");
  const [decision, setDecision] = useState<VerificationStatus>(
    initialDraft?.decision ||
      (application.status === "Approved" ? "Suspended" : "Needs information"),
  );
  const [minExpiryDate, setMinExpiryDate] = useState(() =>
    verificationDay(new Date(Date.now() + 86_400_000)),
  );
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [staleNotice, setStaleNotice] = useState(""),
    [staleConflict, setStaleConflict] = useState(false),
    [confirm, setConfirm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historyItems, setHistoryItems] = useState<ReviewHistoryEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");

  const decisions =
    application.status === "Submitted"
      ? ["Approved", "Needs information", "Rejected"]
      : application.status === "Approved"
        ? ["Suspended", "Needs information"]
        : application.status === "Suspended"
          ? ["Needs information"]
          : [];
  const activeDecision = decisions.includes(decision)
    ? decision
    : ((decisions[0] as VerificationStatus | undefined) ?? "Needs information");
  const sessionUnknown = !state.session?.identifier;
  const own = sessionUnknown || application.userId === state.session?.identifier;

  useEffect(() => {
    onDraftChange(application.id, application.revision, {
      reason,
      identityReference,
      registrationReference,
      validUntil,
      decision,
    });
  }, [
    application.id,
    application.revision,
    decision,
    identityReference,
    onDraftChange,
    reason,
    registrationReference,
    validUntil,
  ]);

  const verificationClientRef = useRef(cloud?.verification);
  useEffect(() => {
    verificationClientRef.current = cloud?.verification;
  }, [cloud]);
  const hasVerificationClient = !!cloud?.verification;
  const historyReqIdRef = useRef(0);

  const loadHistory = useCallback(async () => {
    const client = verificationClientRef.current;
    if (!client) return;
    const reqId = ++historyReqIdRef.current;
    await Promise.resolve();
    if (reqId !== historyReqIdRef.current) return;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const items = await client.request<ReviewHistoryEvent[]>(
        "/" + encodeURIComponent(application.id) + "/history",
      );
      if (reqId === historyReqIdRef.current) {
        setHistoryItems(items);
      }
    } catch (e) {
      if (reqId === historyReqIdRef.current) {
        setHistoryError(failure(e));
      }
    } finally {
      if (reqId === historyReqIdRef.current) {
        setHistoryLoading(false);
      }
    }
  }, [application.id]);

  useEffect(() => {
    if (!showHistory || !hasVerificationClient) {
      historyReqIdRef.current += 1;
      return;
    }
    void loadHistory();
    return () => {
      historyReqIdRef.current += 1;
    };
  }, [application.revision, hasVerificationClient, loadHistory, showHistory]);

  const validFutureExpiry =
    /^\d{4}-\d{2}-\d{2}$/.test(validUntil.trim()) &&
    validUntil.trim() > verificationDay();
  const approvalReady =
    activeDecision !== "Approved" ||
    (identityReference.trim().length >= 5 &&
      (application.kind === "Patient" ||
        registrationReference.trim().length >= 5) &&
      validFutureExpiry);
  const canSubmitDecision =
    !busy &&
    !staleConflict &&
    !own &&
    reason.trim().length >= 10 &&
    approvalReady;

  const submitDecision = () => {
    if (!canSubmitDecision) {
      setConfirm(false);
      return;
    }
    if (activeDecision === "Approved") {
      const freshToday = verificationDay();
      const freshExpiryOk =
        /^\d{4}-\d{2}-\d{2}$/.test(validUntil.trim()) &&
        validUntil.trim() > freshToday;
      if (!freshExpiryOk) {
        setConfirm(false);
        setError("Enter a future expiry date in YYYY-MM-DD format.");
        return;
      }
    }
    const submittedId = application.id;
    const submittedRevision = application.revision;
    setConfirm(false);
    setBusy(true);
    setError("");
    setStaleNotice("");
    setStaleConflict(false);
    void cloud?.verification
      .request("/review", {
        id: submittedId,
        revision: submittedRevision,
        status: activeDecision,
        reason,
        identityReference,
        registrationReference,
        validUntil,
      })
      .then(() => {
        const savedLabel =
          application.details.fullName + " marked " + activeDecision + ".";
        onDraftChange(submittedId, submittedRevision, null);
        setReason("");
        setIdentity("");
        setRegistration("");
        setExpiry("");
        return onDone(savedLabel);
      })
      .catch((e) => {
        if (e instanceof CloudError && e.status === 403) {
          setError(failure(e));
          return;
        }
        if (e instanceof CloudError && e.status === 409) {
          setStaleConflict(true);
          setConfirm(false);
          setStaleNotice(
            "This case was updated. Review the latest details before submitting again.",
          );
          void onDone()
            .then(() => {
              setStaleConflict(false);
              setConfirm(false);
            })
            .catch(() => {
              setError(
                "Unable to refresh case. Tap Refresh case & keep draft to try again.",
              );
            });
          return;
        }
        setError(failure(e));
      })
      .finally(() => setBusy(false));
  };

  return (
    <Card style={{ gap: 14 }}>
      <View style={[styles.row, { alignItems: "flex-start", gap: 12 }]}>
        <Avatar name={application.details.fullName} size={46} />
        <View style={{ flex: 1, gap: 2 }}>
          <Title small>{application.details.fullName}</Title>
          <Body muted style={{ fontSize: 13 }}>
            {application.kind} · Rev {application.revision} ·{" "}
            {application.submittedAt.slice(0, 10)}
          </Body>
        </View>
        <Chip title={application.status} />
      </View>

      <View
        style={{
          backgroundColor: "#F8FAFC",
          borderRadius: 14,
          padding: 12,
          borderWidth: 1,
          borderColor: "#E2E8F0",
          gap: 10,
        }}
      >
        <View style={styles.row}>
          <View
            style={[
              styles.iconBox,
              { width: 34, height: 34, borderRadius: 10 },
            ]}
          >
            <Icon name="business-outline" size={17} />
          </View>
          <View style={{ flex: 1 }}>
            <Body muted style={{ fontSize: 11, fontWeight: "700" }}>
              ORGANIZATION
            </Body>
            <Body style={{ fontWeight: "700" }}>
              {application.organization?.name ||
                application.details.organizationName ||
                application.organization?.id ||
                application.details.organizationId ||
                "Not specified"}
              {application.organization?.code
                ? ` · ${application.organization.code}`
                : ""}
            </Body>
          </View>
        </View>
        <View style={{ height: 1, backgroundColor: "#E2E8F0" }} />
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            rowGap: 10,
            columnGap: 12,
          }}
        >
          {[
            ["Authority", application.details.authority],
            ["Registration", application.details.registrationNumber],
            ...doctorStats.map(({ key, label }) => [label, application.details[key] ?? ""]),
            ["Qualification", application.details.qualification],
            ...(application.details.specialty
              ? [["Specialty", application.details.specialty]]
              : []),
          ].map(([k, v]) => (
            <View key={k} style={{ width: "47%", gap: 2 }}>
              <Body muted style={{ fontSize: 11, fontWeight: "700" }}>
                {k.toUpperCase()}
              </Body>
              <Body style={{ fontSize: 14, fontWeight: "600" }}>{v}</Body>
            </View>
          ))}
        </View>
      </View>

      {!!application.reason && (
        <View
          style={{
            backgroundColor: "#F1F5F9",
            borderRadius: 10,
            padding: 10,
          }}
        >
          <Body muted style={{ fontSize: 13 }}>
            Last decision: {application.reason}
          </Body>
        </View>
      )}

      {application.documents.length > 0 ? (
        <View style={{ gap: 8 }}>
          {application.documents.map((doc) => (
            <Touch
              key={doc.id}
              label={"Review evidence " + doc.name}
              disabled={busy || evidence.busy}
              onPress={() => evidence.setOpening(doc)}
              style={{
                backgroundColor: theme.mint,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
              }}
            >
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 9,
                  backgroundColor: "white",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon
                  name="document-text-outline"
                  size={18}
                  color={theme.green}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.ink,
                    fontSize: 14,
                    fontWeight: "600",
                  }}
                >
                  {doc.name}
                </Text>
                <Text style={{ color: theme.muted, fontSize: 12 }}>
                  Tap to inspect evidence
                </Text>
              </View>
              <Icon name="chevron-forward" size={18} color={theme.green} />
            </Touch>
          ))}
        </View>
      ) : (
        <Body muted>No supporting documents attached.</Body>
      )}

      <View
        style={{
          backgroundColor: "#F8FAFC",
          borderRadius: 14,
          borderWidth: 1,
          borderColor: "#E2E8F0",
          overflow: "hidden",
        }}
      >
        <Touch
          label={showHistory ? "Hide decision history" : "View decision history"}
          onPress={() => {
            if (showHistory) {
              historyReqIdRef.current += 1;
              setHistoryLoading(false);
              setShowHistory(false);
            } else {
              setShowHistory(true);
            }
          }}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 11,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <View style={[styles.row, { flex: 1, gap: 10 }]}>
            <View
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                backgroundColor: "white",
                borderWidth: 1,
                borderColor: "#E2E8F0",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="time-outline" size={17} color={theme.green} />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={{ color: theme.ink, fontSize: 14, fontWeight: "700" }}
              >
                Decision history
              </Text>
              <Text style={{ color: theme.muted, fontSize: 12 }}>
                {showHistory
                  ? "Audit trail with reviewer attribution"
                  : `Rev ${application.revision} · Tap to view audit log`}
              </Text>
            </View>
          </View>
          <Icon
            name={showHistory ? "chevron-up" : "chevron-down"}
            size={18}
            color={theme.muted}
          />
        </Touch>

        {showHistory && (
          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: "#E2E8F0",
              padding: 12,
              gap: 10,
            }}
          >
            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <Body muted style={{ fontSize: 11, fontWeight: "700" }}>
                TIMELINE
              </Body>
              <Touch
                label="Refresh decision history"
                onPress={() => void loadHistory()}
                style={[styles.row, { gap: 4 }]}
              >
                <Icon name="refresh-outline" size={14} color={theme.green} />
                <Text
                  style={{ color: theme.green, fontWeight: "700", fontSize: 12 }}
                >
                  Refresh
                </Text>
              </Touch>
            </View>
            {historyLoading && <Body muted>Loading history…</Body>}
            {!!historyError && (
              <View style={{ gap: 6 }}>
                <Body style={{ color: "#991B1B" }}>{historyError}</Body>
                <Button
                  title="Retry history"
                  secondary
                  onPress={() => void loadHistory()}
                />
              </View>
            )}
            {!historyLoading && !historyError && historyItems.length === 0 && (
              <Body muted style={{ fontSize: 13 }}>
                No prior decisions recorded yet.
              </Body>
            )}
            {!historyLoading &&
              !historyError &&
              historyItems.map((item, idx) => (
                <View
                  key={`${item.revision}:${item.created_at}`}
                  style={{
                    borderTopWidth: idx === 0 ? 0 : 1,
                    borderTopColor: "#E2E8F0",
                    paddingTop: idx === 0 ? 0 : 8,
                    gap: 4,
                  }}
                >
                  <View style={[styles.row, { justifyContent: "space-between" }]}>
                    <View style={[styles.row, { gap: 6 }]}>
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: theme.green,
                        }}
                      />
                      <Body style={{ fontWeight: "700", fontSize: 13 }}>
                        Rev {item.revision} · {item.created_at.slice(0, 10)}
                      </Body>
                    </View>
                    <Chip title={item.action} />
                  </View>
                  {!!item.actor_id && (
                    <Body muted style={{ fontSize: 12, paddingLeft: 13 }}>
                      By:{" "}
                      {item.actor_id === application.userId
                        ? "Applicant"
                        : `Reviewer (${item.actor_id})`}
                    </Body>
                  )}
                  {!!item.reason && (
                    <Body style={{ fontSize: 13, paddingLeft: 13 }}>
                      {item.reason}
                    </Body>
                  )}
                </View>
              ))}
          </View>
        )}
      </View>

      {!!decisions.length && !own && (
        <View style={{ gap: 12, paddingTop: 4 }}>
          <View style={{ height: 1, backgroundColor: "#E2E8F0" }} />
          <Body muted style={{ fontSize: 11, fontWeight: "700" }}>
            REVIEW DECISION
          </Body>
          <View style={{ gap: 8 }}>
            <Touch
              label={`Decision: ${activeDecision}`}
              onPress={() => setDecisionOpen((v) => !v)}
              style={{
                backgroundColor:
                  DECISION_META[activeDecision]?.bg || "#F8FAFC",
                borderColor:
                  DECISION_META[activeDecision]?.border || theme.border,
                borderWidth: 1.5,
                borderRadius: 16,
                paddingHorizontal: 14,
                paddingVertical: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <View style={[styles.row, { flex: 1, gap: 10 }]}>
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    backgroundColor:
                      DECISION_META[activeDecision]?.iconBg || theme.mint,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon
                    name={
                      DECISION_META[activeDecision]?.icon || "checkmark-circle"
                    }
                    size={19}
                    color={
                      DECISION_META[activeDecision]?.text || theme.green
                    }
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "700",
                      color:
                        DECISION_META[activeDecision]?.text || theme.ink,
                    }}
                  >
                    {activeDecision}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      color:
                        DECISION_META[activeDecision]?.text || theme.muted,
                      opacity: 0.85,
                    }}
                  >
                    {DECISION_META[activeDecision]?.subtitle ||
                      "Select review outcome"}
                  </Text>
                </View>
              </View>
              <Icon
                name={decisionOpen ? "chevron-up" : "chevron-down"}
                size={18}
                color={DECISION_META[activeDecision]?.text || theme.muted}
              />
            </Touch>

            {decisionOpen && (
              <View
                style={{
                  backgroundColor: theme.bg,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: "#E2E8F0",
                  padding: 6,
                  gap: 6,
                }}
              >
                {decisions.map((option) => {
                  const meta = DECISION_META[option];
                  const selected = option === activeDecision;
                  return (
                    <Touch
                      key={option}
                      label={option}
                      onPress={() => {
                        setDecision(option as VerificationStatus);
                        setDecisionOpen(false);
                      }}
                      style={{
                        backgroundColor: selected ? meta.bg : "transparent",
                        borderColor: selected ? meta.border : "transparent",
                        borderWidth: 1,
                        borderRadius: 12,
                        paddingHorizontal: 10,
                        paddingVertical: 10,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                      }}
                    >
                      <View style={[styles.row, { flex: 1, gap: 10 }]}>
                        <View
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 9,
                            backgroundColor: meta.iconBg,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Icon name={meta.icon} size={18} color={meta.text} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text
                            style={{
                              fontSize: 14,
                              fontWeight: "700",
                              color: meta.text,
                            }}
                          >
                            {option}
                          </Text>
                          <Text style={{ fontSize: 12, color: theme.muted }}>
                            {meta.subtitle}
                          </Text>
                        </View>
                      </View>
                      {selected && (
                        <Icon name="checkmark" size={18} color={meta.text} />
                      )}
                    </Touch>
                  );
                })}
              </View>
            )}
          </View>
          <Field
            label="Reason visible to applicant"
            value={reason}
            onChange={setReason}
            multiline
          />
          {reason.trim().length > 0 && reason.trim().length < 10 && (
            <Body muted style={{ color: "#B45309", fontSize: 13 }}>
              Enter at least 10 characters explaining the decision.
            </Body>
          )}
          {activeDecision === "Approved" && (
            <View style={{ gap: 10 }}>
              <View
                style={{
                  backgroundColor: "#F8FAFC",
                  borderRadius: 10,
                  padding: 10,
                  borderWidth: 1,
                  borderColor: "#E2E8F0",
                  flexDirection: "row",
                  gap: 8,
                  alignItems: "flex-start",
                }}
              >
                <Icon
                  name="information-circle-outline"
                  size={17}
                  color={theme.muted}
                />
                <Body muted style={{ flex: 1, fontSize: 12, lineHeight: 17 }}>
                  Record checks you completed independently. Do not include raw
                  ID numbers or document contents in references.
                </Body>
              </View>
              <Field
                label="Completed identity check reference"
                value={identityReference}
                onChange={setIdentity}
              />
              {identityReference.trim().length > 0 &&
                identityReference.trim().length < 5 && (
                  <Body muted style={{ color: "#B45309", fontSize: 13 }}>
                    Enter at least 5 characters for the identity check
                    reference.
                  </Body>
                )}
              {application.kind !== "Patient" && (
                <>
                  <Field
                    label="Completed professional register check reference"
                    value={registrationReference}
                    onChange={setRegistration}
                  />
                  {registrationReference.trim().length > 0 &&
                    registrationReference.trim().length < 5 && (
                      <Body muted style={{ color: "#B45309", fontSize: 13 }}>
                        Enter at least 5 characters for the register check
                        reference.
                      </Body>
                    )}
                </>
              )}
              <DatePickerField
                label="Review expiry (YYYY-MM-DD)"
                value={validUntil}
                onChange={setExpiry}
                minDate={minExpiryDate}
                onOpen={() =>
                  setMinExpiryDate(
                    verificationDay(new Date(Date.now() + 86_400_000)),
                  )
                }
              />
              {!!validUntil.trim() && !validFutureExpiry && (
                <Body muted style={{ color: "#B45309", fontSize: 13 }}>
                  Enter a future expiry date in YYYY-MM-DD format.
                </Body>
              )}
            </View>
          )}
          {!!staleNotice && (
            <View
              style={{
                backgroundColor: "#FFFBEB",
                borderColor: "#FDE68A",
                borderWidth: 1,
                borderRadius: 12,
                padding: 10,
              }}
            >
              <Body style={{ color: "#92400E" }}>{staleNotice}</Body>
            </View>
          )}
          <Button
            title={
              activeDecision === "Approved"
                ? "Approve application"
                : activeDecision === "Needs information"
                  ? "Request more information"
                  : activeDecision === "Rejected"
                    ? "Reject application"
                    : "Suspend verification"
            }
            loading={busy}
            disabled={!canSubmitDecision}
            onPress={() => setConfirm(true)}
          />
        </View>
      )}
      {!decisions.length && !own && (
        <Body muted>
          This case has already been decided ({application.status}).
        </Body>
      )}
      {own && (
        <View
          style={{
            backgroundColor: "#FFFBEB",
            borderColor: "#FDE68A",
            borderWidth: 1,
            borderRadius: 10,
            padding: 10,
          }}
        >
          <Body style={{ color: "#92400E", fontSize: 13 }}>
            {sessionUnknown
              ? "Confirming your reviewer session before enabling decisions."
              : "Submitted by you — another authorised reviewer must decide this case."}
          </Body>
        </View>
      )}
      {!!error && (
        <View
          style={{
            backgroundColor: "#FEF2F2",
            borderColor: "#FECACA",
            borderWidth: 1,
            borderRadius: 12,
            padding: 12,
            gap: 8,
          }}
        >
          <Body style={{ color: "#991B1B" }}>{error}</Body>
          <Button
            title={
              staleConflict
                ? "Refresh case & keep draft"
                : "Retry with current draft"
            }
            secondary
            disabled={staleConflict ? busy : !canSubmitDecision}
            onPress={() => {
              if (staleConflict) {
                void onDone()
                  .then(() => {
                    setError("");
                    setStaleConflict(false);
                    setConfirm(false);
                  })
                  .catch(() => {
                    setError(
                      "Unable to refresh case. Tap Refresh case & keep draft to try again.",
                    );
                  });
              } else if (canSubmitDecision) {
                setConfirm(true);
              }
            }}
          />
        </View>
      )}
      {!!evidence.error && <Body>{evidence.error}</Body>}
      {evidence.confirmation}
      <Confirm
        visible={confirm}
        title={"Confirm: " + activeDecision + "?"}
        body="This decision will be saved with your reviewer identity and reason in the audit history. Professional approval does not assign patient access."
        confirm="Save decision"
        cancel="Go back"
        onClose={() => setConfirm(false)}
        onConfirm={submitDecision}
      />
    </Card>
  );
}
export function VerificationReviewScreen() {
  const { cloud, state } = useClinic(),
    client = useRef(cloud?.verification);
  useEffect(() => {
    client.current = cloud?.verification;
  }, [cloud]);
  const accountKey = state.session?.identifier || "";
  const [status, setStatus] = useState("Submitted"),
    [kindFilter, setKindFilter] = useState("Doctor"),
    [applications, setApplications] = useState<VerificationApplication[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [unauthorized, setUnauthorized] = useState(false),
    [reviewerChecked, setReviewerChecked] = useState(false),
    [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<
    Record<string, { revision: number; draft: ReviewDraft }>
  >({});
  const handleDraftChange = useCallback(
    (id: string, revision: number, draft: ReviewDraft | null) => {
      setDrafts((prev) => {
        const current = prev[id];
        if (!draft) {
          if (!current || current.revision !== revision) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        }
        if (
          current &&
          current.revision === revision &&
          current.draft.reason === draft.reason &&
          current.draft.identityReference === draft.identityReference &&
          current.draft.registrationReference === draft.registrationReference &&
          current.draft.validUntil === draft.validUntil &&
          current.draft.decision === draft.decision
        ) {
          return prev;
        }
        return { ...prev, [id]: { revision, draft } };
      });
    },
    [],
  );
  const requestSeqRef = useRef(0);
  const activeQueryRef = useRef({ accountKey, status, kindFilter });
  useEffect(() => {
    activeQueryRef.current = { accountKey, status, kindFilter };
  }, [accountKey, kindFilter, status]);

  const fetchQueue = useCallback(
    async (
      target: { accountKey: string; status: string; kindFilter: string },
      options?: { resetList?: boolean; outcome?: string },
    ) => {
      if (!client.current) return;
      const seq = ++requestSeqRef.current;
      const isCurrent = () =>
        seq === requestSeqRef.current &&
        activeQueryRef.current.accountKey === target.accountKey &&
        activeQueryRef.current.status === target.status &&
        activeQueryRef.current.kindFilter === target.kindFilter;

      setBusy(true);
      setError("");
      setUnauthorized(false);
      if (options?.resetList) {
        setReviewerChecked(false);
        setApplications([]);
      }
      if (options?.outcome) {
        setNotice(options.outcome);
      }
      const query =
        "/review?status=" +
        encodeURIComponent(target.status) +
        (target.kindFilter !== "All"
          ? "&kind=" + encodeURIComponent(target.kindFilter)
          : "");
      try {
        const result = await client.current.request<{
          applications: VerificationApplication[];
        }>(query);
        if (!isCurrent()) return;
        setApplications(result.applications);
        setReviewerChecked(true);
      } catch (e) {
        if (!isCurrent()) return;
        setApplications([]);
        if (e instanceof CloudError && e.status === 403) {
          setUnauthorized(true);
        }
        setError(failure(e));
        throw e;
      } finally {
        if (isCurrent()) {
          setBusy(false);
        }
      }
    },
    [],
  );

  const load = useCallback(
    async (outcome?: string) => {
      const current = activeQueryRef.current;
      await fetchQueue(current, { outcome });
    },
    [fetchQueue],
  );

  useEffect(() => {
    if (!client.current) return;
    let active = true;
    const target = { accountKey, status, kindFilter };
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await fetchQueue(target, { resetList: true }).catch(() => {});
    })();
    return () => {
      active = false;
      requestSeqRef.current += 1;
    };
  }, [accountKey, fetchQueue, kindFilter, status]);

  const visibleApplications = applications.filter(
    (app) => kindFilter === "All" || app.kind === kindFilter,
  );

  return (
    <Screen
      title="Verification reviews"
      subtitle="Staff access · every decision is recorded"
      back
      noGuard
    >
      {!cloud ? (
        <Card>
          <Title small>Cloud sign-in required</Title>
          <Body muted>
            Sign in with Cloud Mode to review professional verification
            applications.
          </Body>
        </Card>
      ) : unauthorized ? (
        <Card>
          <View style={styles.row}>
            <View
              style={[
                styles.iconBox,
                { backgroundColor: "#FEE2E2" },
              ]}
            >
              <Icon name="lock-closed-outline" color="#DC2626" />
            </View>
            <View style={{ flex: 1 }}>
              <Title small>Reviewer access required</Title>
              <Body muted>Staff verification permission needed</Body>
            </View>
          </View>
          <Body muted>
            {error ||
              "Only explicitly authorised verification reviewers can access pending applications or record decisions."}
          </Body>
          <View style={[styles.row, { gap: 10 }]}>
            <View style={{ flex: 1 }}>
              <Button title="Back" secondary onPress={() => router.back()} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                title="Sign out"
                outline
                icon="log-out-outline"
                onPress={() => void cloud.signOut().then(() => router.replace("/sign-in"))}
              />
            </View>
          </View>
        </Card>
      ) : !reviewerChecked ? (
        error ? (
          <Card>
            <Title small>Failed to load queue</Title>
            <Body>{error}</Body>
            <Button
              title="Retry"
              secondary
              disabled={busy}
              onPress={() => void load().catch(() => {})}
            />
          </Card>
        ) : (
          <Card style={{ gap: 10 }}>
            <Skeleton width="60%" height={18} />
            <Skeleton width="90%" height={14} />
            <Body muted>Checking reviewer access…</Body>
          </Card>
        )
      ) : (
        <>
          <Card style={{ gap: 12 }}>
            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <View style={[styles.row, { flex: 1, gap: 8 }]}>
                <Icon
                  name="shield-checkmark-outline"
                  size={17}
                  color={theme.green}
                />
                <Body muted style={{ flex: 1, fontSize: 12 }}>
                  Staff audit mode · Oldest 50 shown first
                </Body>
              </View>
              <View style={[styles.row, { gap: 8 }]}>
                <Touch
                  label="Refresh review queue"
                  disabled={busy}
                  onPress={() => {
                    setNotice("");
                    void load().catch(() => {});
                  }}
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 11,
                    backgroundColor: theme.mint,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="refresh-outline" size={18} color={theme.green} />
                </Touch>
                <Touch
                  label="Sign out"
                  onPress={() =>
                    void cloud.signOut().then(() => router.replace("/sign-in"))
                  }
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 11,
                    backgroundColor: "#FEE2E2",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="log-out-outline" size={18} color="#DC2626" />
                </Touch>
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Body muted style={{ fontSize: 11, fontWeight: "700" }}>
                STATUS
              </Body>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8, paddingRight: 8 }}
              >
                {[
                  "Submitted",
                  "Needs information",
                  "Approved",
                  "Rejected",
                  "Suspended",
                ].map((s) => {
                  const active = status === s;
                  return (
                    <Touch
                      key={s}
                      label={`Filter status: ${s}`}
                      selected={active}
                      onPress={() => setStatus(s)}
                      style={{
                        paddingHorizontal: 13,
                        paddingVertical: 8,
                        borderRadius: 999,
                        backgroundColor: active ? theme.green : "#F8FAFC",
                        borderWidth: 1,
                        borderColor: active ? theme.green : "#E2E8F0",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "600",
                          color: active ? "white" : theme.ink,
                        }}
                      >
                        {s}
                      </Text>
                    </Touch>
                  );
                })}
              </ScrollView>
            </View>

            <View style={{ gap: 6 }}>
              <Body muted style={{ fontSize: 11, fontWeight: "700" }}>
                ROLE
              </Body>
              <View
                style={{
                  flexDirection: "row",
                  backgroundColor: "#F1F5F9",
                  borderRadius: 12,
                  padding: 4,
                  gap: 4,
                }}
              >
                {["All", "Doctor", "Nurse", "Patient"].map((r) => {
                  const active = kindFilter === r;
                  return (
                    <Touch
                      key={r}
                      label={`Filter role: ${r}`}
                      selected={active}
                      onPress={() => setKindFilter(r)}
                      style={{
                        flex: 1,
                        paddingVertical: 8,
                        borderRadius: 9,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: active ? theme.green : "transparent",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: active ? "700" : "600",
                          color: active ? "white" : theme.muted,
                        }}
                      >
                        {r}
                      </Text>
                    </Touch>
                  );
                })}
              </View>
            </View>
          </Card>
          {!!notice && (
            <Card
              style={{
                backgroundColor: "#F0FDF4",
                borderColor: "#86EFAC",
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingVertical: 12,
              }}
            >
              <Icon name="checkmark-circle" size={20} color="#166534" />
              <Body style={{ color: "#166534", flex: 1, fontWeight: "600" }}>
                {notice}
              </Body>
              <Touch label="Dismiss notice" onPress={() => setNotice("")}>
                <Icon name="close" size={18} color="#166534" />
              </Touch>
            </Card>
          )}
          {busy && !error && (
            <Card style={{ gap: 10 }}>
              <Skeleton width="60%" height={18} />
              <Skeleton width="40%" height={14} />
              <Skeleton width="90%" height={14} />
              <Body muted>Loading verification queue…</Body>
            </Card>
          )}
          {!!error && (
            <Card>
              <Title small>Failed to load queue</Title>
              <Body>{error}</Body>
              <Button
                title="Retry"
                secondary
                disabled={busy}
                onPress={() => void load().catch(() => {})}
              />
            </Card>
          )}
          {!busy && !error && !visibleApplications.length && (
            <Card>
              <Title small>
                {status === "Submitted"
                  ? "No pending applications"
                  : "No applications in this queue"}
              </Title>
              <Body muted>
                {status === "Submitted"
                  ? "New and resubmitted applications will appear here for review."
                  : `No ${kindFilter === "All" ? "" : kindFilter.toLowerCase() + " "}applications with status "${status}".`}
              </Body>
            </Card>
          )}
          {visibleApplications.map((application) => (
            <ReviewCard
              key={`${application.id}:${application.revision}`}
              application={application}
              initialDraft={drafts[application.id]?.draft}
              onDraftChange={handleDraftChange}
              onDone={load}
            />
          ))}
        </>
      )}
    </Screen>
  );
}
