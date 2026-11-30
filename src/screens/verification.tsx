import React, { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { CloudError } from "../cloud-api";
import { useClinic } from "../store";
import {
  Body,
  Button,
  Card,
  Chip,
  Chips,
  Confirm,
  Field,
  Icon,
  Screen,
  styles,
  theme,
  Title,
  Touch,
} from "../components";
import type {
  VerificationApplication,
  VerificationDetails,
  VerificationKind,
  VerificationSnapshot,
  VerificationStatus,
} from "../verification-types";
import { verificationDay } from "../verification-types";
import {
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
function useEvidence() {
  const { cloud } = useClinic();
  const [opening, setOpening] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const confirmation = (
    <Confirm
      visible={!!opening}
      title="Open verification evidence?"
      body="This uses your phone's document sharing menu. Only open evidence needed for this review; copies outside the app cannot be recalled."
      confirm="Open document"
      onClose={() => setOpening(null)}
      onConfirm={() => {
        const doc = opening;
        setOpening(null);
        if (!doc || !cloud) return;
        setBusy(true);
        setError("");
        void (async () => {
          const uri = await cloud.verification.download(doc.id);
          if (!(await Sharing.isAvailableAsync()))
            throw new Error("Document viewing is unavailable on this device.");
          await Sharing.shareAsync(uri, { dialogTitle: doc.name });
        })()
          .catch((e) => setError(failure(e)))
          .finally(() => setBusy(false));
      }}
    />
  );
  return { setOpening, error, busy, confirmation };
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
    const local = getOrganization(params.orgId);
    if (local) return local;
    return {
      id: params.orgId,
      name: params.orgName || "Selected organization",
      city: "",
      state: "",
      type: "Clinic System",
      licenseNumber: "",
      verified: true,
      departments: [],
      description: "",
      badge: (params.orgName || "OR").slice(0, 2).toUpperCase(),
    };
  });
  const [orgHydrated, setOrgHydrated] = useState<boolean>(!!params.orgId);
  const [kind, setKind] = useState<VerificationKind>(
    params.kind === "Doctor"
      ? "Doctor"
      : params.kind === "Nurse"
        ? "Nurse"
        : "Patient",
  );
  const [details, setDetails] = useState<VerificationDetails>(() => {
    const org = params.orgId ? getOrganization(params.orgId) : undefined;
    return {
      ...empty,
      organizationId: org?.id || params.orgId,
      organizationName: org?.name || params.orgName,
    };
  });

  useEffect(() => {
    let active = true;
    if (!params.orgId) {
      void getSelectedOrganization().then((saved) => {
        if (!active) return;
        if (saved) {
          setSelectedOrg(saved);
          setDetails((d) => ({
            ...d,
            organizationId: saved.id,
            organizationName: saved.name,
          }));
        }
        setOrgHydrated(true);
      });
    }
    return () => {
      active = false;
    };
  }, [params.orgId]);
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
  const load = useCallback(async () => {
    if (!client.current) return;
    setError("");
    try {
      setSnapshot(await client.current.request<VerificationSnapshot>(""));
    } catch (e) {
      setError(failure(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const application = snapshot?.applications.find((a) => a.kind === kind);
  const editable =
    !!snapshot &&
    (!application ||
      ["Rejected", "Needs information"].includes(application.status));

  const prefilledRevision = useRef<number | null>(null);
  useEffect(() => {
    if (
      !application ||
      !["Rejected", "Needs information"].includes(application.status) ||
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
  }, [application]);

  // Cannot-skip guard: new doctor applicants must select an organization before reaching upload form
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
  async function act(action: () => Promise<void>) {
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
  return (
    <Screen
      title="Verification"
      subtitle="Reviewed by people. Recorded securely."
      back
      noGuard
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
          <Card>
            <Title small>Your verification applications</Title>
            <Body muted>
              Identity review is separate from Google or email sign-in.
              Professional approval also requires checking registration and
              qualifications.
            </Body>
            <Chips
              values={["Patient", "Doctor", "Nurse"]}
              value={kind}
              onChange={choose}
            />
            <Button
              title="Refresh verification status"
              secondary
              disabled={busy}
              onPress={() => void act(load)}
            />
            {snapshot?.reviewer && (
              <Button
                title="Open staff review queue"
                onPress={() => router.push("/verification-review")}
              />
            )}
          </Card>
          {application && (
            <Card style={{ gap: 10 }}>
              <View style={[styles.row, { justifyContent: "space-between" }]}>
                <Title small>
                  {application.kind} Verification
                </Title>
                <Chip title={application.status} />
              </View>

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

              <Body>{application.details.fullName}</Body>
              {application.details.authority ? (
                <Body muted style={{ fontSize: 12 }}>
                  {application.details.authority} · Reg: {application.details.registrationNumber}
                </Body>
              ) : null}

              {!!application.reason && (
                <View
                  style={{
                    backgroundColor: "#FFFBEB",
                    padding: 10,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: "#FDE68A",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "700", color: "#B45309" }}>
                    Reviewer Note:
                  </Text>
                  <Body style={{ fontSize: 13, marginTop: 2 }}>{application.reason}</Body>
                </View>
              )}

              {!!application.validUntil && (
                <Body muted>
                  {application.validUntil <= verificationDay()
                    ? "Review expired on "
                    : "Review valid until "}
                  {application.validUntil}
                </Body>
              )}
              <Body muted style={{ fontSize: 11 }}>Application revision {application.revision}</Body>
              {application.documents.map((doc) => (
                <Button
                  key={doc.id}
                  title={"Open: " + doc.name}
                  secondary
                  disabled={evidence.busy}
                  onPress={() => evidence.setOpening(doc)}
                />
              ))}
              <Button
                title="View application history"
                secondary
                disabled={busy}
                onPress={() =>
                  void act(async () =>
                    setHistory(
                      await cloud.verification.request(
                        "/" + application.id + "/history",
                      ),
                    ),
                  )
                }
              />
              {history.map((event) => (
                <Body key={event.revision}>
                  {event.action} · {event.created_at}
                  {"\n"}
                  {event.reason}
                </Body>
              ))}
            </Card>
          )}
          {editable && (
            <Card style={{ gap: 10 }}>
              <Title small>
                {application
                  ? "Submit corrected evidence"
                  : "Apply for " + kind.toLowerCase() + " verification"}
              </Title>

              {kind === "Doctor" && selectedOrg && (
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
                    {selectedOrg.name}
                  </Text>
                  {(selectedOrg.city || selectedOrg.licenseNumber) && (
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

              <Body muted>
                Country: India. Supply only the evidence needed for review. Do
                not enter Aadhaar numbers in these fields. Use masked identity
                documents where appropriate.
              </Body>
              <Field
                label="Full legal name"
                value={details.fullName}
                onChange={(fullName) => setDetails((d) => ({ ...d, fullName }))}
              />
              {kind !== "Patient" && (
                <>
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
                                  paddingVertical: 10,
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
                                    fontSize: 11.5,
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
                </>
              )}
              <Body muted>
                {kind === "Patient"
                  ? "Attach identity evidence for a staff identity review."
                  : "Attach identity evidence and your professional registration / qualification evidence. NUID alone does not establish nursing licence status."}{" "}
                PDF, JPEG or PNG; up to 4 files, 5 MB each.
              </Body>
              {documents.map((doc) => (
                <View key={doc.id}>
                  <Body>{doc.name}</Body>
                  <Button
                    title="Remove attachment from submission"
                    secondary
                    disabled={busy}
                    onPress={() =>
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
                </View>
              ))}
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
              <Button
                title="Attach verification evidence"
                icon="document-attach-outline"
                secondary
                disabled={busy || documents.length >= 4}
                onPress={() => void act(attach)}
              />
              {!!error && (
                <View
                  style={{
                    backgroundColor: "#FEF2F2",
                    borderColor: "#FECACA",
                    borderWidth: 1,
                    borderRadius: 12,
                    padding: 10,
                  }}
                >
                  <Text
                    style={{
                      color: "#DC2626",
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    {error}
                  </Text>
                </View>
              )}
              <Button
                title={
                  application
                    ? "Submit corrected application"
                    : "Submit for manual review"
                }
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
          )}
          {!snapshot && !error && (
            <Body muted>Loading verification settings…</Body>
          )}
        </>
      )}
      {!!message && <Body>{message}</Body>}
      {!!error && <Body>{error}</Body>}
      {!!evidence.error && <Body>{evidence.error}</Body>}
      {evidence.confirmation}
    </Screen>
  );
}
type ReviewHistoryEvent = {
  revision: number;
  action: string;
  reason: string;
  created_at: string;
};

function ReviewCard({
  application,
  onDone,
}: {
  application: VerificationApplication;
  onDone: () => Promise<void>;
}) {
  const { cloud, state } = useClinic();
  const evidence = useEvidence();
  const [reason, setReason] = useState(""),
    [identityReference, setIdentity] = useState(""),
    [registrationReference, setRegistration] = useState(""),
    [validUntil, setExpiry] = useState("");
  const [decision, setDecision] = useState<VerificationStatus>(
    application.status === "Approved" ? "Suspended" : "Needs information",
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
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
  const own = application.userId === state.session?.identifier;

  const loadHistory = useCallback(async () => {
    if (!cloud?.verification) return;
    await Promise.resolve();
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const items = await cloud.verification.request<ReviewHistoryEvent[]>(
        "/" + encodeURIComponent(application.id) + "/history",
      );
      setHistoryItems(items);
    } catch (e) {
      setHistoryError(failure(e));
    } finally {
      setHistoryLoading(false);
    }
  }, [application.id, cloud]);

  useEffect(() => {
    if (!showHistory || !cloud?.verification) return;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      setHistoryLoading(true);
      setHistoryError("");
      try {
        const items = await cloud.verification.request<ReviewHistoryEvent[]>(
          "/" + encodeURIComponent(application.id) + "/history",
        );
        if (active) setHistoryItems(items);
      } catch (e) {
        if (active) setHistoryError(failure(e));
      } finally {
        if (active) setHistoryLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [application.id, application.revision, cloud, showHistory]);

  const approvalReady =
    activeDecision !== "Approved" ||
    (!!identityReference.trim() &&
      (application.kind === "Patient" || !!registrationReference.trim()) &&
      /^\d{4}-\d{2}-\d{2}$/.test(validUntil.trim()));

  const submitDecision = () => {
    setConfirm(false);
    setBusy(true);
    setError("");
    setStaleConflict(false);
    void cloud?.verification
      .request("/review", {
        id: application.id,
        revision: application.revision,
        status: activeDecision,
        reason,
        identityReference,
        registrationReference,
        validUntil,
      })
      .then(() => {
        setReason("");
        setIdentity("");
        setRegistration("");
        setExpiry("");
        return onDone();
      })
      .catch((e) => {
        if (e instanceof CloudError && e.status === 409) {
          setStaleConflict(true);
        }
        setError(failure(e));
      })
      .finally(() => setBusy(false));
  };

  return (
    <Card>
      <View style={[styles.row, { justifyContent: "space-between" }]}>
        <View style={{ flex: 1 }}>
          <Title small>
            {application.details.fullName} · {application.kind}
          </Title>
        </View>
        <Chip title={application.status} />
      </View>
      <Body muted>Revision {application.revision}</Body>
      <Body>
        Organization:{" "}
        {application.details.organizationName ||
          application.details.organizationId ||
          "Not specified"}
        {"\n"}
        Authority: {application.details.authority}
        {"\n"}
        Registration: {application.details.registrationNumber}
        {"\n"}
        Qualification: {application.details.qualification}
        {application.details.specialty
          ? `\nSpecialty: ${application.details.specialty}`
          : ""}
      </Body>
      {!!application.reason && <Body>Last decision: {application.reason}</Body>}
      {application.documents.length > 0 ? (
        application.documents.map((doc) => (
          <Button
            key={doc.id}
            title={"Review evidence: " + doc.name}
            secondary
            disabled={busy || evidence.busy}
            onPress={() => evidence.setOpening(doc)}
          />
        ))
      ) : (
        <Body muted>No supporting documents attached.</Body>
      )}

      <Button
        title={showHistory ? "Hide decision history" : "View decision history"}
        secondary
        disabled={historyLoading}
        onPress={() => setShowHistory((v) => !v)}
      />
      {showHistory && (
        <View
          style={{
            backgroundColor: "#F8FAFC",
            borderRadius: 12,
            padding: 12,
            borderWidth: 1,
            borderColor: "#E2E8F0",
            gap: 8,
          }}
        >
          <View style={[styles.row, { justifyContent: "space-between" }]}>
            <Title small>Decision history</Title>
            <Touch
              label="Refresh decision history"
              onPress={() => void loadHistory()}
            >
              <Text style={{ color: theme.green, fontWeight: "700", fontSize: 12 }}>
                Refresh
              </Text>
            </Touch>
          </View>
          {historyLoading && <Body muted>Loading history…</Body>}
          {!!historyError && (
            <View style={{ gap: 6 }}>
              <Body>{historyError}</Body>
              <Button
                title="Retry history"
                secondary
                onPress={() => void loadHistory()}
              />
            </View>
          )}
          {!historyLoading && !historyError && historyItems.length === 0 && (
            <Body muted>No prior decisions recorded.</Body>
          )}
          {!historyLoading &&
            !historyError &&
            historyItems.map((item) => (
              <View
                key={`${item.revision}:${item.created_at}`}
                style={{
                  borderTopWidth: 1,
                  borderTopColor: "#E2E8F0",
                  paddingTop: 6,
                  gap: 2,
                }}
              >
                <Body>
                  Rev {item.revision} · {item.action} ·{" "}
                  {item.created_at.slice(0, 10)}
                </Body>
                {!!item.reason && <Body muted>{item.reason}</Body>}
              </View>
            ))}
        </View>
      )}

      {!!decisions.length && !own && (
        <>
          <Chips
            values={decisions}
            value={activeDecision}
            onChange={(value) => setDecision(value as VerificationStatus)}
          />
          <Field
            label="Reason visible to applicant"
            value={reason}
            onChange={setReason}
            multiline
          />
          {reason.trim().length > 0 && reason.trim().length < 10 && (
            <Body muted>
              Enter at least 10 characters explaining the decision.
            </Body>
          )}
          {activeDecision === "Approved" && (
            <>
              <Body muted>
                Record checks you actually completed. An uploaded document alone
                is not sufficient. Do not include identity numbers or document
                contents in references.
              </Body>
              <Field
                label="Completed identity check reference"
                value={identityReference}
                onChange={setIdentity}
              />
              {application.kind !== "Patient" && (
                <Field
                  label="Completed professional register check reference"
                  value={registrationReference}
                  onChange={setRegistration}
                />
              )}
              <Field
                label="Review expiry (YYYY-MM-DD)"
                value={validUntil}
                onChange={setExpiry}
              />
            </>
          )}
          <Button
            title="Record review decision"
            loading={busy}
            disabled={busy || reason.trim().length < 10 || !approvalReady}
            onPress={() => setConfirm(true)}
          />
        </>
      )}
      {own && (
        <Body muted>
          A different authorised reviewer must review your application.
        </Body>
      )}
      {!!error && (
        <View style={{ gap: 8 }}>
          <Body>{error}</Body>
          <Button
            title={
              staleConflict
                ? "Refresh case & keep draft"
                : "Retry with current draft"
            }
            secondary
            disabled={busy}
            onPress={() => {
              if (staleConflict) {
                setError("");
                setStaleConflict(false);
                void onDone();
              } else {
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
        onClose={() => setConfirm(false)}
        onConfirm={submitDecision}
      />
    </Card>
  );
}
export function VerificationReviewScreen() {
  const { cloud } = useClinic(),
    client = useRef(cloud?.verification);
  useEffect(() => {
    client.current = cloud?.verification;
  }, [cloud]);
  const [status, setStatus] = useState("Submitted"),
    [kindFilter, setKindFilter] = useState("Doctor"),
    [applications, setApplications] = useState<VerificationApplication[]>([]),
    [error, setError] = useState(""),
    [unauthorized, setUnauthorized] = useState(false),
    [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!client.current) return;
    setBusy(true);
    setError("");
    setUnauthorized(false);
    try {
      const result = await client.current.request<{
        applications: VerificationApplication[];
      }>("/review?status=" + encodeURIComponent(status));
      setApplications(result.applications);
    } catch (e) {
      setApplications([]);
      if (e instanceof CloudError && e.status === 403) {
        setUnauthorized(true);
      }
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }, [status]);
  useEffect(() => {
    void load();
  }, [load]);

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
          <Title small>Reviewer access required</Title>
          <Body muted>
            {error ||
              "Only explicitly authorised verification reviewers can access pending applications or record decisions."}
          </Body>
          <Button title="Back" secondary onPress={() => router.back()} />
        </Card>
      ) : (
        <>
          <Card>
            <Body muted>
              Only explicitly authorised verification reviewers can access
              evidence. Credential approval is separate from workspace
              membership and does not grant access to patient care records.
            </Body>
            <Chips
              values={[
                "Submitted",
                "Needs information",
                "Approved",
                "Rejected",
                "Suspended",
              ]}
              value={status}
              onChange={setStatus}
            />
            <Chips
              values={["Doctor", "All", "Nurse", "Patient"]}
              value={kindFilter}
              onChange={setKindFilter}
            />
            <Button
              title="Refresh review queue"
              secondary
              loading={busy}
              disabled={busy}
              onPress={() => void load()}
            />
            <Body muted>
              Shows the first 50 matching applications. Review oldest items
              first.
            </Body>
          </Card>
          {!!error && (
            <Card>
              <Body>{error}</Body>
              <Button
                title="Retry"
                secondary
                disabled={busy}
                onPress={() => void load()}
              />
            </Card>
          )}
          {!busy && !error && !visibleApplications.length && (
            <Card>
              <Body>No applications in this queue.</Body>
            </Card>
          )}
          {visibleApplications.map((application) => (
            <ReviewCard
              key={application.id}
              application={application}
              onDone={load}
            />
          ))}
        </>
      )}
    </Screen>
  );
}
