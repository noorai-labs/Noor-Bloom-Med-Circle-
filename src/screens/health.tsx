import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { RecordAttachment, RecordThumbnail } from "../components/record-attachment";
import { RecordFileArt, fileLabels } from "../components/record-file-art";
import { CloudError } from "../cloud-api";
import { useClinic, type DoctorMatch, type PrescriptionDraft } from "../store";
import { dayKey, formatDate, doseCount, doseTimes, doseKey, scheduledDoses, validateDoseTimes } from "../clinic";
import { ReminderSettings } from "../medicine-reminder-controls";
import { useCareClock } from "../use-care-clock";
import { useMedicineReminders } from "../medicine-reminders";
import { reminderTimes } from "../reminder-plan";
import {
  Body,
  Button,
  Card,
  Chip,
  Chips,
  Confirm,
  Empty,
  Field,
  Icon,
  Label,
  Screen,
  styles,
  theme,
  Title,
  Touch,
  useReducedMotion,
} from "../components";
import { RECORD_TYPES, RecordList } from "./record-list";

const SCANNABLE_PRESCRIPTION_TYPES = ["image/jpeg", "image/png", "image/webp"];

const RECORD_TITLE_SUGGESTIONS: Record<string, string[]> = {
  "Lab report": ["Complete Blood Count (CBC)", "Lipid panel", "Thyroid function test", "HbA1c"],
  Prescription: ["Medication prescription", "Repeat prescription", "Specialist prescription"],
  "Doctor note": ["Consultation note", "Follow-up note", "Referral letter"],
  "Discharge summary": ["Hospital discharge summary", "Surgery discharge summary"],
  Other: ["Vaccination record", "Imaging report", "Medical certificate"],
};

function useRecordCaptureProtection() {
  const id = useId();
  const activation = useRef(0);
  const native = Platform.OS === "android" || Platform.OS === "ios";
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">(
    native ? "loading" : "ready",
  );

  useFocusEffect(useCallback(() => {
    if (!native) return;
    let focused = true;
    const key = `medical-records-${id}-${++activation.current}`;
    const protection = import("expo-screen-capture").then(async (capture) => {
      if (!focused) return;
      await capture.preventScreenCaptureAsync(key);
      if (focused) setStatus("ready");
      return capture;
    }).catch(() => {
      if (focused) setStatus("unavailable");
    });
    return () => {
      focused = false;
      setStatus("loading");
      void protection.then((capture) => capture?.allowScreenCaptureAsync(key)).catch(() => {});
    };
  }, [id, native]));

  return status;
}

function PrivateRecordsPlaceholder({ unavailable }: { unavailable: boolean }) {
  return (
    <Screen title="Medical records" back>
      <Empty
        title={unavailable ? "Screen protection unavailable" : "Opening medical records"}
        body={unavailable ? "Update the MedBloom app to open protected records on this device." : "Enabling screen capture protection."}
        icon="shield-checkmark-outline"
      />
    </Screen>
  );
}

export function RecordsScreen() {
  const protection = useRecordCaptureProtection();
  return protection === "ready"
    ? <RecordsContent />
    : <PrivateRecordsPlaceholder unavailable={protection === "unavailable"} />;
}

function RecordsContent() {
  const { upload } = useLocalSearchParams<{ upload?: string }>();
  const { state, dispatch, notify, cloud } = useClinic();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 360 || fontScale > 1.2;
  const [uploadStage, setUploadStage] = useState<"validating" | "saving" | null>(null);
  const uploadInFlight = useRef(false);
  const busy = uploadStage !== null;
  const [uploadConsent, setUploadConsent] = useState(false);
  const [savedPrescriptionFileId, setSavedPrescriptionFileId] = useState<string>();
  const savedPrescription = savedPrescriptionFileId
    ? state.records.find((record) => record.fileId === savedPrescriptionFileId)
    : undefined;

  const [showUploadModal, setShowUploadModal] = useState(upload === "1");
  const [category, setCategory] = useState("Lab report");
  const [docTitle, setDocTitle] = useState("");
  const [showTitleSuggestions, setShowTitleSuggestions] = useState(true);
  const titleQuery = docTitle.trim().toLowerCase();
  const titleSuggestions = (RECORD_TITLE_SUGGESTIONS[category] ?? []).filter(
    (title) => title.toLowerCase().includes(titleQuery) && title.toLowerCase() !== titleQuery,
  );
  const [clinicianName, setClinicianName] = useState("");
  const [pickedAsset, setPickedAsset] =
    useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [uploadError, setUploadError] = useState("");

  const canUpload =
    state.session?.role === "Patient" ||
    (!cloud && state.session?.role === "Admin");

  function closeUploadModal() {
    setSavedPrescriptionFileId(undefined);
    setShowUploadModal(false);
    setUploadConsent(false);
    setCategory("Lab report");
    setDocTitle("");
    setShowTitleSuggestions(true);
    setClinicianName("");
    setPickedAsset(null);
    setUploadError("");
  }

  async function pickFile() {
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/*"],
        copyToCacheDirectory: true,
      });
      if (picked.canceled) return;
      const asset = picked.assets[0];
      if (asset.size && asset.size > 15 * 1024 * 1024) {
        setPickedAsset(null);
        setUploadError("Choose a file smaller than 15 MB.");
        return;
      }
      setPickedAsset(asset);
      setUploadError("");
    } catch (e) {
      setUploadError(
        e instanceof Error
          ? e.message
          : "Could not open document picker. Please try again.",
      );
    }
  }

  async function saveDocument() {
    if (uploadInFlight.current) return;
    const finalTitle = docTitle.trim() || pickedAsset?.name || "";
    if (finalTitle.length < 2) {
      setUploadError("Enter a document title or choose a file to upload.");
      return;
    }
    if (!pickedAsset) {
      setUploadError("Choose a PDF or image file to attach.");
      return;
    }
    if (!cloud) {
      setUploadError("Sign in to cloud care to validate and upload a medical record.");
      return;
    }
    uploadInFlight.current = true;
    setUploadStage("validating");
    setUploadError("");
    try {
      const { fileId, mime } = await cloud.upload(pickedAsset);
      setUploadStage("saving");
      const sourceNote = clinicianName.trim() ? `From ${clinicianName.trim()}. ` : "";
      const storageNote = "Private cloud attachment. Available to authorized members of this care space.";

      await new Promise<void>((resolve, reject) => {
        const accepted = dispatch({
          type: "record",
          record: {
            name: finalTitle,
            category,
            date: dayKey(),
            mime,
            fileId,
            detail: sourceNote + storageNote,
          },
        }, (error) => {
          if (error) reject(new Error(error));
          else resolve();
        });
        if (!accepted) reject(new Error("Could not save record. Please check your details."));
      });
      if (category === "Prescription" && SCANNABLE_PRESCRIPTION_TYPES.includes(mime)) {
        setSavedPrescriptionFileId(fileId);
      } else {
        closeUploadModal();
        notify("Record saved. Bloom is preparing its summary. Check Summary & access shortly.");
      }
    } catch (e) {
      if (e instanceof CloudError && [413, 415, 422].includes(e.status)) {
        setPickedAsset(null);
      }
      setUploadError(
        e instanceof Error
          ? e.message
          : "Could not save that file. Please try again.",
      );
    } finally {
      uploadInFlight.current = false;
      setUploadStage(null);
    }
  }

  return (
    <Screen
      title="Health records"
      headerAction={canUpload && (
        <Touch
          label="Upload medical record"
          onPress={() => {
            setUploadError("");
            setShowUploadModal(true);
          }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
            minHeight: 44,
            minWidth: 44,
            paddingHorizontal: compact ? 0 : 15,
            borderRadius: 24,
            backgroundColor: theme.green,
          }}
        >
          <Icon name="add" size={21} color="white" />
          {!compact && (
            <Text style={{ fontSize: 14, fontWeight: "700", color: "white" }}>Upload</Text>
          )}
        </Touch>
      )}
    >
      {cloud && !cloud.recordsAccessible ? (
        <Empty
          title="Records are private"
          body="Health records are not shared with you."
          icon="lock-closed-outline"
        />
      ) : (
        <RecordList state={state} />
      )}
      {canUpload && (
        <Modal
          visible={showUploadModal}
          transparent
          animationType="fade"
          onRequestClose={() => { if (!uploadInFlight.current) closeUploadModal(); }}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            style={{ flex: 1 }}
          >
            <View
              style={{
                flex: 1,
                backgroundColor: busy ? theme.bg : "rgba(10, 24, 20, 0.45)",
                justifyContent: "center",
                padding: 20,
              }}
            >
              {uploadStage ? (
                <DocumentValidationProgress stage={uploadStage} />
              ) : savedPrescriptionFileId ? (
                <Card style={{ borderRadius: 24, padding: 22, gap: 12 }}>
                  <View style={styles.iconBox}>
                    <Icon name="checkmark-circle-outline" color={theme.green} size={26} />
                  </View>
                  <Title>Prescription saved</Title>
                  <Body muted>Open the prescription to scan it and review medicines for your reminders.</Body>
                  <Button
                    title="Open prescription"
                    disabled={!savedPrescription}
                    onPress={() => {
                      if (!savedPrescription) return;
                      closeUploadModal();
                      router.push({ pathname: "/record/[id]", params: { id: savedPrescription.id } });
                    }}
                  />
                  <Button title="Later" secondary onPress={closeUploadModal} />
                </Card>
              ) : (
              <Card
                style={{
                  maxHeight: "88%",
                  borderRadius: 24,
                  padding: 22,
                  gap: 12,
                }}
              >
                <View
                  style={[
                    styles.row,
                    { justifyContent: "space-between", marginBottom: 4 },
                  ]}
                >
                  <Title small>Upload medical record</Title>
                  <Touch
                    label="Close upload form"
                    onPress={closeUploadModal}
                    style={{ padding: 4 }}
                  >
                    <Icon name="close" size={20} color={theme.muted} />
                  </Touch>
                </View>
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={{ gap: 10 }}>
                    <View style={{ gap: 8 }}>
                      <Label>RECORD TYPE</Label>
                      <Chips
                        values={RECORD_TYPES}
                        value={category}
                        onChange={(item) => {
                          setCategory(item);
                          setShowTitleSuggestions(true);
                          if (RECORD_TITLE_SUGGESTIONS[category]?.includes(docTitle)) setDocTitle("");
                        }}
                      />
                    </View>
                    <Field
                      label="Document title"
                      value={docTitle}
                      onChange={(value) => {
                        setDocTitle(value);
                        setShowTitleSuggestions(true);
                      }}
                      placeholder="Type a document title"
                    />
                    {showTitleSuggestions && (
                      <View style={styles.wrap}>
                        {titleSuggestions.map((title) => (
                          <Chip
                            key={title}
                            title={title}
                            active={false}
                            onPress={() => {
                              setDocTitle(title);
                              setShowTitleSuggestions(false);
                            }}
                          />
                        ))}
                        {!titleQuery && (
                          <Chip title="Other title" active={false} onPress={() => setShowTitleSuggestions(false)} />
                        )}
                      </View>
                    )}
                    <Field
                      label="Doctor or clinic name (optional)"
                      value={clinicianName}
                      onChange={setClinicianName}
                      placeholder="e.g. Dr. Aisha Khan · MedBloom Clinic"
                    />
                    {pickedAsset && (
                      <View style={[styles.row, { gap: 10, padding: 12, borderWidth: 1, borderColor: theme.border, borderRadius: 14, backgroundColor: "white" }]}>
                        <Icon name="document-attach-outline" color={theme.green} size={20} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Label>Selected file</Label>
                          <Body style={{ fontSize: 13 }}>{pickedAsset.name}</Body>
                        </View>
                      </View>
                    )}
                    {!!uploadError && (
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
                          {uploadError}
                        </Text>
                      </View>
                    )}
                    <Button
                      title={pickedAsset || uploadError ? "Choose another file" : "Choose file (PDF or image)"}
                      icon="document-attach-outline"
                      secondary={!!pickedAsset}
                      disabled={busy}
                      onPress={() => void pickFile()}
                    />
                    <View style={{ marginTop: 6, gap: 8 }}>
                      <Button
                        title="Save medical record"
                        loading={busy}
                        disabled={busy || !pickedAsset}
                        onPress={() => setUploadConsent(true)}
                      />
                      <Button
                        title="Cancel"
                        secondary
                        disabled={busy}
                        onPress={closeUploadModal}
                      />
                    </View>
                  </View>
                </ScrollView>
              </Card>
              )}
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
      <Confirm
        visible={uploadConsent}
        title="Validate and upload medical record?"
        body="Google Gemini will receive the full file, including personal information, to check readability and summarize the record. Bloom saves your summary privately and looks for doctors matching any specialist referral it finds."
        confirm="Validate and upload"
        onClose={() => setUploadConsent(false)}
        onConfirm={() => {
          setUploadConsent(false);
          void saveDocument();
        }}
      />
    </Screen>
  );
}
function DocumentValidationProgress({ stage }: { stage: "validating" | "saving" }) {
  const reducedMotion = useReducedMotion();
  const [scanLine] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (reducedMotion || stage !== "validating") return;
    const sweep = Animated.loop(Animated.timing(scanLine, {
      toValue: 1,
      duration: 1550,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    }));
    sweep.start();
    return () => sweep.stop();
  }, [reducedMotion, scanLine, stage]);

  return (
    <View style={{ alignItems: "center", gap: 14, alignSelf: "center", width: "100%", maxWidth: 340 }}>
      <View style={validationStyles.frame}>
        {stage === "validating" ? (
          <View style={validationStyles.paper}>
            <View style={validationStyles.paperMark}>
              <Icon name="add" size={15} color={theme.green} />
            </View>
            {[56, 46, 52, 35].map((width) => (
              <View key={width} style={[validationStyles.paperLine, { width }]} />
            ))}
            {!reducedMotion && (
              <Animated.View
                pointerEvents="none"
                style={[
                  validationStyles.scanBand,
                  {
                    opacity: scanLine.interpolate({
                      inputRange: [0, 0.15, 0.78, 1],
                      outputRange: [0, 1, 1, 0],
                    }),
                    transform: [{ translateY: scanLine.interpolate({ inputRange: [0, 1], outputRange: [-20, 112] }) }],
                  },
                ]}
              >
                <View style={validationStyles.beam} />
              </Animated.View>
            )}
          </View>
        ) : (
          <Icon name="shield-checkmark-outline" size={52} color={theme.green} />
        )}
      </View>
      <View accessibilityLiveRegion="polite" style={{ alignItems: "center", gap: 6 }}>
        <Title style={{ textAlign: "center" }}>
          {stage === "validating" ? "Validating your document" : "Saving your medical record"}
        </Title>
        <Body muted style={{ textAlign: "center" }}>
          {stage === "validating"
            ? "Checking that this is a readable medical record."
            : "Adding the validated file to your health folder."}
        </Body>
      </View>
    </View>
  );
}

const validationStyles = {
  frame: {
    width: 168, height: 168, borderRadius: 36, borderWidth: 1,
    borderColor: "#C7E3D9", backgroundColor: "#EAF5F0",
    alignItems: "center", justifyContent: "center", marginBottom: 6,
  },
  paper: {
    width: 86, height: 112, borderRadius: 14, borderWidth: 1,
    borderColor: "#B8D6CC", backgroundColor: "white",
    padding: 12, gap: 7, overflow: "hidden",
  },
  paperMark: {
    width: 22, height: 22, borderRadius: 7, backgroundColor: theme.mint,
    alignItems: "center", justifyContent: "center", marginBottom: 3,
  },
  paperLine: { height: 3, borderRadius: 2, backgroundColor: "#C4DCD3" },
  scanBand: { position: "absolute", left: 0, right: 0, top: 0, height: 24, backgroundColor: "rgba(42, 173, 135, 0.15)", justifyContent: "flex-end" },
  beam: { height: 2, backgroundColor: theme.green },
} as const;

function PrescriptionScan({ recordId }: { recordId: string }) {
  const { cloud, dispatch, state } = useClinic();
  const [consent, setConsent] = useState(false);
  const [rows, setRows] = useState<(PrescriptionDraft & { time: string; saved?: boolean })[]>([]);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const update = (index: number, values: Partial<(typeof rows)[number]>) =>
    setRows((current) => current.map((row, i) => i === index ? { ...row, ...values } : row));

  async function scan() {
    if (!cloud || working) return;
    setWorking(true);
    setMessage("");
    try {
      const medicines = await cloud.scanPrescription(recordId);
      setRows(medicines.map((row) => ({ ...row, time: "" })));
      if (!medicines.length) setMessage("No readable medicines found. Try a clearer image or enter them manually.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not scan this prescription.");
    } finally {
      setWorking(false);
    }
  }

  function save(index: number) {
    const row = rows[index];
    if (working || row.saved) return;
    const { name, dosage, frequency, duration, time } = row;
    const times = doseCount(frequency) ? time.split(",").map((value) => value.trim()) : [];
    try {
      validateDoseTimes(frequency, times);
    } catch (error) {
      setMessage((error as Error).message);
      return;
    }
    if (name.trim().length < 2 || !dosage.trim() || !frequency.trim() || !duration.trim()) {
      setMessage("Check the prescription and complete each field.");
      return;
    }
    if (state.medicines.some((item) => item.active && item.name.trim().toLowerCase() === name.trim().toLowerCase())) {
      setMessage("This medicine is already active. Review its schedule in Medicines before adding another reminder.");
      return;
    }
    setWorking(true);
    setMessage("");
    const accepted = dispatch({
      type: "medicine",
      medicine: { name: name.trim(), dosage: dosage.trim(), frequency: frequency.trim(), duration: duration.trim(), time: times[0] ?? "", times },
    }, (error) => {
      setWorking(false);
      if (error) setMessage(error);
      else update(index, { saved: true });
    });
    if (!accepted) {
      setWorking(false);
      setMessage("Could not save the medicine reminder.");
    }
  }

  return (
    <Card>
      <Title small>Prescription scan</Title>
      <Body muted>Review the scan against your prescription before saving a medicine or choosing an alert time.</Body>
      {!rows.length && (
        <Button title="Scan prescription image" icon="scan-outline" loading={working} onPress={() => setConsent(true)} />
      )}
      <Confirm
        visible={consent}
        title="Scan with Google Gemini?"
        body="This sends the full prescription image, including any personal information it contains, to Google Gemini for text extraction."
        confirm="Send image and scan"
        onClose={() => setConsent(false)}
        onConfirm={() => { setConsent(false); void scan(); }}
      />
      {rows.map((row, index) => (
        <Card key={index}>
          {row.saved ? (
            <>
              <Chip title="Medicine saved" icon="checkmark-circle" />
              <Body>{row.name} · {doseCount(row.frequency) ? row.time : "As needed"}</Body>
              <Body muted>Notifications follow your medicine reminder settings.</Body>
            </>
          ) : (
            <>
              <Title small>Review medicine {index + 1}</Title>
              <Field label="Medicine name" value={row.name} onChange={(name) => update(index, { name })} />
              <Field label="Prescribed dose" value={row.dosage} onChange={(dosage) => update(index, { dosage })} />
              <Field label="Prescribed frequency" value={row.frequency} onChange={(frequency) => update(index, { frequency })} />
              <Field label="Prescribed duration" value={row.duration} onChange={(duration) => update(index, { duration })} />
              {doseCount(row.frequency) > 0 && (
                <Field label={`Daily times: enter ${doseCount(row.frequency)} (HH:MM, comma-separated)`} value={row.time} onChange={(time) => update(index, { time })} />
              )}
              <Button title="Confirm medicine and reminder" disabled={working} onPress={() => save(index)} />
            </>
          )}
        </Card>
      ))}
      {!!message && <Body>{message}</Body>}
    </Card>
  );
}

export function RecordScreen() {
  const protection = useRecordCaptureProtection();
  return protection === "ready"
    ? <RecordContent />
    : <PrivateRecordsPlaceholder unavailable={protection === "unavailable"} />;
}

function ReportSummary({ recordId, matchReport }: { recordId: string; matchReport: import("../store").CloudControls["matchReport"] }) {
  const [result, setResult] = useState<DoctorMatch | "loading" | "missing" | "error">("loading");
  const [consent, setConsent] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    matchReport(recordId, "read").then(
      (report) => { if (active) setResult(report); },
      (error) => {
        if (active) setResult(error instanceof CloudError && error.status === 404 ? "missing" : "error");
      },
    );
    return () => { active = false; };
  }, [matchReport, recordId, retry]);

  async function generate() {
    setConsent(false);
    setResult("loading");
    try {
      setResult(await matchReport(recordId, "generate"));
    } catch {
      setResult("error");
    }
  }

  return (
    <Card style={{ backgroundColor: "white", gap: 12, borderRadius: 20 }}>
      <View style={styles.row}>
        <View style={[styles.iconBox, { backgroundColor: theme.mint }]}>
          <Icon name="sparkles-outline" color={theme.green} />
        </View>
        <Title small>Bloom summary</Title>
      </View>
      {typeof result === "object" ? (
        <>
          <Body>{result.summary}</Body>
          <Body muted>AI can make mistakes. Check the details against your original document.</Body>
          {result.specialty ? (
            <>
              <Label>Referral in this record · {result.specialty}</Label>
              {result.doctors.length === 0 && <Body muted>No matching doctors are listed right now.</Body>}
              {result.doctors.map((doctor) => (
                <Button key={doctor.id} title={doctor.name} icon="person-outline"
                  onPress={() => router.push({ pathname: "/professional/[id]", params: { id: doctor.id } })} />
              ))}
            </>
          ) : <Body muted>Bloom found no clear specialist referral in this document.</Body>}
        </>
      ) : result === "loading" ? <Body muted>Loading summary…</Body> : (
        <>
          <Body muted>{result === "missing" ? "This record has no saved summary yet. If you just added it, check back shortly or generate one now." : "Bloom couldn’t load the summary. Your original file is unchanged."}</Body>
          {result === "missing" ? (
            <Button title="Generate summary" onPress={() => setConsent(true)} />
          ) : (
            <Button title="Try again" onPress={() => { setResult("loading"); setRetry((n) => n + 1); }} />
          )}
          <Confirm visible={consent} title="Summarize this record?"
            body="Google Gemini will receive the full document, including personal information, to summarize it and identify any specialist referral. Bloom saves your summary privately."
            confirm="Send and summarize" onClose={() => setConsent(false)} onConfirm={generate} />
        </>
      )}
    </Card>
  );
}

function RecordContent() {
  const { id: recordId } = useLocalSearchParams<{ id: string }>();
  const { state, dispatch, notify, cloud } = useClinic();
  const record = state.records.find((r) => r.id === recordId);
  const [remove, setRemove] = useState(false);
  const [details, setDetails] = useState(false);
  const [closing, setClosing] = useState(false);
  const [progress] = useState(() => new Animated.Value(0));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!details && !closing) return;
    const motion = Animated.timing(progress, {
      toValue: details ? 1 : 0,
      duration: reduced ? 0 : 310,
      easing: Easing.bezier(0.22, 0.68, 0.25, 1),
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    });
    motion.start(({ finished }) => {
      if (finished && !details) setClosing(false);
    });
    return () => motion.stop();
  }, [closing, details, progress, reduced]);
  if (!record)
    return (
      <Screen title="Health record" back>
        <Empty
          title="Record not found"
          body="This record may have been removed."
          icon="document-text-outline"
          action="Back to records"
          onPress={() => router.replace("/(tabs)/records")}
        />
      </Screen>
    );
  const attached = !!(record.uri || record.fileId);
  const canSummarize = cloud?.recordsAccessible && state.session?.role === "Patient" && !!record.fileId;
  const detailsLabel = details ? "Back to preview" : canSummarize ? "Summary & access" : "Details & access";
  return (
    <Screen scrollable={false} maxWidth={1100}>
      <View
        style={[
          styles.row,
          {
            paddingHorizontal: 14,
            paddingVertical: 10,
            backgroundColor: "white",
          },
        ]}
      >
        <Touch
          label="Go back"
          style={styles.iconButton}
          onPress={() =>
            router.canGoBack()
              ? router.back()
              : router.replace("/(tabs)/records")
          }
        >
          <Icon name="arrow-back" color={theme.ink} />
        </Touch>
        <View style={{ flex: 1, gap: 3 }}>
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={{ fontSize: 16, fontWeight: "700", color: theme.ink }}
          >
            {record.name}
          </Text>
          <Text style={{ fontSize: 13, color: theme.muted }}>
            {record.category} · {formatDate(record.date)}
          </Text>
        </View>
        <View
          style={{
            width: 46,
            height: 46,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 9,
            borderWidth: 1,
            borderColor: theme.border,
            overflow: "hidden",
          }}
        >
          <RecordThumbnail record={record}>
            <RecordFileArt
              category={record.category}
              format={fileLabels[record.mime ?? ""]}
            />
          </RecordThumbnail>
        </View>
      </View>
      <View style={{ flex: 1, overflow: "hidden" }}>
        {attached && (
          <Animated.View
            style={{
              flex: 1,
              opacity: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [1, 0],
              }),
              transform: [
                {
                  translateY: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, -12],
                  }),
                },
              ],
            }}
            pointerEvents={details || closing ? "none" : "auto"}
            accessibilityElementsHidden={details}
            importantForAccessibility={details ? "no-hide-descendants" : "auto"}
          >
            <RecordAttachment
              key={JSON.stringify([record.id, record.fileId, cloud?.spaceId])}
              record={record}
            />
          </Animated.View>
        )}
        {(!attached || details || closing) && (
          <Animated.View
            pointerEvents={closing ? "none" : "auto"}
            style={
              attached
                ? {
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: 0,
                    right: 0,
                    backgroundColor: theme.bg,
                    opacity: progress,
                    transform: [
                      {
                        translateY: progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: [26, 0],
                        }),
                      },
                    ],
                  }
                : { flex: 1 }
            }
          >
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ padding: 16, gap: 18 }}
            >
              <Card
                style={{ backgroundColor: "white", gap: 12, borderRadius: 20 }}
              >
                <View style={styles.row}>
                  <View
                    style={[styles.iconBox, { backgroundColor: theme.mint }]}
                  >
                    <Icon name="lock-closed-outline" color={theme.green} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Title small>Record details</Title>
                    <Body muted>
                      {record.category} · {formatDate(record.date)}
                    </Body>
                  </View>
                </View>
                {!!record.detail && (
                  <Body>
                    {record.detail ===
                    "Private cloud attachment. Available to authorized members of this care space."
                      ? "Only authorized members of your care space can view this file."
                      : record.detail}
                  </Body>
                )}
                {state.session?.role !== "Patient" && (
                  <Chip
                    title={
                      state.profile.consent
                        ? "Family access enabled"
                        : "Family access disabled"
                    }
                  />
                )}
              </Card>
              {canSummarize && (
                <ReportSummary
                  key={JSON.stringify([cloud.spaceId, record.id, record.fileId])}
                  recordId={record.id}
                  matchReport={cloud.matchReport}
                />
              )}
              {cloud &&
                state.session?.role === "Patient" &&
                record.category === "Prescription" &&
                !!record.fileId &&
                SCANNABLE_PRESCRIPTION_TYPES.includes(record.mime || "") && (
                  <PrescriptionScan key={record.id} recordId={record.id} />
                )}
              {state.session?.role === "Patient" && (
                <Card
                  style={{
                    backgroundColor: "white",
                    gap: 12,
                    borderRadius: 20,
                  }}
                >
                  <View style={styles.row}>
                    <View
                      style={[styles.iconBox, { backgroundColor: theme.mint }]}
                    >
                      <Icon
                        name="shield-checkmark-outline"
                        color={theme.green}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Title small>Family access</Title>
                      <Body muted>
                        {state.profile.consent ? "On" : "Off"} · Entire profile
                      </Body>
                    </View>
                    <Switch
                      accessibilityLabel="Family access consent"
                      value={state.profile.consent}
                      trackColor={{ false: "#D9E2E5", true: theme.green }}
                      onValueChange={(consent) => {
                        const ok = dispatch({
                          type: "profile",
                          profile: { ...state.profile, consent },
                        });
                        if (!ok) return;
                        notify(
                          consent
                            ? "Family access enabled."
                            : "Family access disabled.",
                        );
                      }}
                    />
                  </View>
                  <Body muted>
                    Family members also need permission to view records. This
                    setting doesn’t change clinician access.
                  </Body>
                </Card>
              )}
              {(state.session?.role === "Patient" ||
                (!cloud && state.session?.role === "Admin")) && (
                <Touch
                  label="Remove this record"
                  style={[
                    styles.row,
                    {
                      justifyContent: "center",
                      minHeight: 50,
                      borderRadius: 16,
                      backgroundColor: "#FFF3F2",
                    },
                  ]}
                  onPress={() => setRemove(true)}
                >
                  <Icon name="trash-outline" color="#AC3542" size={18} />
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "600",
                      color: "#AC3542",
                    }}
                  >
                    Remove this record
                  </Text>
                </Touch>
              )}
            </ScrollView>
          </Animated.View>
        )}
      </View>
      {attached && (
        <Touch
          label={detailsLabel}
          onPress={() => {
            setClosing(details);
            setDetails(!details);
          }}
          style={[
            styles.row,
            {
              paddingHorizontal: 16,
              marginHorizontal: 14,
              marginVertical: 8,
              minHeight: 52,
              borderRadius: 16,
              backgroundColor: theme.mint,
            },
          ]}
        >
          <Icon
            name={
              details ? "document-text-outline" : "shield-checkmark-outline"
            }
            color={theme.green}
          />
          <Text
            style={{
              flex: 1,
              fontSize: 15,
              fontWeight: "600",
              color: theme.ink,
            }}
          >
            {detailsLabel}
          </Text>
          <Icon
            name={details ? "chevron-down" : "chevron-up"}
            color={theme.green}
            size={18}
          />
        </Touch>
      )}
      <Confirm
        visible={remove}
        title="Remove this record?"
        body={
          cloud
            ? "This removes the record and its cloud attachment for everyone in this care space. Your original selected document is unchanged."
            : "This removes the record and its local copy from this app. Your original selected document is unchanged."
        }
        confirm="Remove record"
        danger
        onClose={() => setRemove(false)}
        onConfirm={() => {
          if (dispatch({ type: "deleteRecord", recordId })) {
            try {
              if (record.uri && Platform.OS !== "web") {
                const file = new File(record.uri);
                if (file.exists) file.delete();
              }
            } catch {
              notify("Record removed; the local file could not be cleaned up.");
            }
            router.back();
          }
        }}
      />
    </Screen>
  );
}
export function MedicinesScreen() {
  const { state, dispatch } = useClinic();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [dosage, setDosage] = useState("");
  const [times, setTimes] = useState(["", "", ""]);
  const [frequency, setFrequency] = useState("Once daily");
  const [duration, setDuration] = useState("As prescribed");
  const [formError, setFormError] = useState("");
  const [archive, setArchive] = useState("");
  const meds = state.medicines.filter((m) => m.active);
  const date = dayKey(useCareClock());
  const { prefs } = useMedicineReminders();
  const doses = scheduledDoses(meds, date);
  const done = doses.filter((dose) => dose.status).length;
  const readonly = ["Doctor", "Nurse", "Admin"].includes(
    state.session?.role || "",
  );

  function closeForm() {
    setShowForm(false);
    setName("");
    setDosage("");
    setTimes(["", "", ""]);
    setFrequency("Once daily");
    setDuration("As prescribed");
    setFormError("");
  }

  function handleSaveMedicine() {
    if (name.trim().length < 2) {
      setFormError("Enter the prescribed medicine name.");
      return;
    }
    if (!dosage.trim()) {
      setFormError("Enter the prescribed dosage (e.g. 500mg after meals).");
      return;
    }
    const schedule = times.slice(0, doseCount(frequency)).map((time) => time.trim());
    try {
      validateDoseTimes(frequency, schedule);
    } catch (error) {
      setFormError((error as Error).message);
      return;
    }
    if (!duration.trim()) {
      setFormError("Enter the duration (e.g. 7 days or As prescribed).");
      return;
    }
    setFormError("");
    if (
      dispatch({
        type: "medicine",
        medicine: {
          name: name.trim(),
          dosage: dosage.trim(),
          time: schedule[0] ?? "",
          times: schedule,
          frequency,
          duration: duration.trim(),
        },
      })
    ) {
      closeForm();
    } else {
      setFormError("Could not save reminder. Please check your details.");
    }
  }

  return (
    <Screen
      title="Small steps, better days"
      subtitle="Your medicine routine, made simpler."
      back
    >
      <Image
        source={require("../../assets/wellness-routine.png")}
        accessibilityLabel="A calm daily wellness routine with a medicine organizer and water"
        resizeMode="cover"
        style={{ width: "100%", height: 150, borderRadius: 22 }}
      />
      <Card style={{ backgroundColor: theme.mint, gap: 10 }}>
        <View style={styles.row}>
          <Icon name="sunny-outline" />
          <Title small>{formatDate(date)}</Title>
        </View>
        <Title>
          {done} / {doses.length} scheduled doses updated
        </Title>
        <Body muted>
          Follow your clinician’s prescribed dosage and schedule.
        </Body>
        {!readonly && (
          <Button
            title="+ Add a prescribed medicine"
            icon="add-circle-outline"
            onPress={() => {
              setFormError("");
              setShowForm(true);
            }}
          />
        )}
      </Card>
      {state.session?.role === "Patient" && <ReminderSettings />}
      {meds.map((m) => (
        <Card key={m.id}>
          <View style={styles.row}>
            <View style={[styles.iconBox, { backgroundColor: theme.lilac }]}>
              <Icon name="medical-outline" color="#7960AD" />
            </View>
            <View style={{ flex: 1 }}>
              <Title small>{m.name}</Title>
              <Body muted>{m.dosage}</Body>
            </View>
          </View>
          <Body>{m.frequency}</Body>
          <Body muted>{m.duration}</Body>
          {state.session?.role === "Patient" && prefs.enabled && !m.times && doseCount(m.frequency) > 0 && (
            <Body muted>Saved alert times: {reminderTimes(m, prefs).join(", ") || "Off"}</Body>
          )}
          {doseTimes(m).length < doseCount(m.frequency) && (
            <Body>Incomplete schedule. Only saved times are tracked. Review this reminder before relying on it.</Body>
          )}
          {(doseCount(m.frequency) ? doseTimes(m) : [""]).map((time) => (
            <View key={time} style={{ gap: 8 }}>
              <Body>{time || "As needed · no scheduled alert"} · {m.logs[doseKey(date, time, m)] || (time ? "Pending" : "Not logged")}</Body>
              {!readonly && (
                  <View style={styles.wrap}>
                    {(time ? ["Taken", "Skipped", "Pending"] : ["Taken", "Pending"]).map((status) => (
                      <Chip
                        key={status}
                        title={status === "Pending" ? "Undo" : status}
                        active={m.logs[doseKey(date, time, m)] === status}
                        onPress={() =>
                          dispatch({
                            type: "dose",
                            medicineId: m.id,
                            time,
                            date,
                            status: status as "Taken" | "Skipped" | "Pending",
                          })
                        }
                      />
                    ))}
                  </View>
              )}
              <View style={styles.row}>
                {Array.from({ length: 7 }, (_, i) => {
                  const d = new Date();
                  d.setDate(d.getDate() - 6 + i);
                  const key = doseKey(dayKey(d), time, m);
                  return (
                    <View
                      key={key}
                      style={{ flex: 1, alignItems: "center", gap: 7 }}
                    >
                      <Text style={{ color: theme.muted, fontSize: 10 }}>
                        {d.toLocaleDateString("en-IN", { weekday: "narrow" })}
                      </Text>
                      <View
                        style={{
                          height: 18,
                          width: 18,
                          borderRadius: 9,
                          backgroundColor:
                            m.logs[key] === "Taken"
                              ? theme.green
                              : m.logs[key] === "Skipped"
                                ? "#EAB580"
                                : theme.border,
                        }}
                      />
                    </View>
                  );
                })}
              </View>
            </View>
          ))}
          <Body muted>Past 7 days · Green: taken · Amber: skipped</Body>
          {!readonly && <Chip title="Archive" onPress={() => setArchive(m.id)} />}
        </Card>
      ))}
      {!meds.length && (
        <Empty
          title="No medicine reminders yet"
          body="Track daily doses, stay on schedule, and keep your care team informed."
          icon="medical-outline"
          action={!readonly ? "Add a medicine reminder" : undefined}
          onPress={!readonly ? () => setShowForm(true) : undefined}
        />
      )}
      {!readonly && (
        <Modal
          visible={showForm}
          transparent
          animationType="fade"
          onRequestClose={closeForm}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            style={{ flex: 1 }}
          >
            <View
              style={{
                flex: 1,
                backgroundColor: "rgba(10, 24, 20, 0.45)",
                justifyContent: "center",
                padding: 20,
              }}
            >
              <Card
                style={{
                  maxHeight: "88%",
                  borderRadius: 24,
                  padding: 22,
                  gap: 12,
                }}
              >
                <View
                  style={[
                    styles.row,
                    { justifyContent: "space-between", marginBottom: 4 },
                  ]}
                >
                  <Title small>Add a prescribed medicine</Title>
                  <Touch
                    label="Close form"
                    onPress={closeForm}
                    style={{ padding: 4 }}
                  >
                    <Icon name="close" size={20} color={theme.muted} />
                  </Touch>
                </View>
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={{ gap: 10 }}>
                    <Field
                      label="Medicine name"
                      value={name}
                      onChange={setName}
                      placeholder="e.g. Metformin"
                    />
                    <Field
                      label="Prescribed dosage"
                      value={dosage}
                      onChange={setDosage}
                      placeholder="e.g. 500mg after meals"
                    />
                    <View style={{ gap: 8 }}>
                      <Label>FREQUENCY</Label>
                      {[
                        ["Once daily", "Twice daily"],
                        ["Three times daily", "As needed"],
                      ].map((row) => (
                        <View key={row[0]} style={{ flexDirection: "row", gap: 8 }}>
                          {row.map((item) => {
                            const active = frequency === item;
                            return (
                              <Touch
                                key={item}
                                label={item}
                                selected={active}
                                onPress={() => setFrequency(item)}
                                style={{
                                  flex: 1,
                                  paddingVertical: 11,
                                  paddingHorizontal: 10,
                                  borderRadius: 14,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  backgroundColor: active ? theme.green : "white",
                                  borderWidth: 1,
                                  borderColor: active ? theme.green : theme.border,
                                }}
                              >
                                <Text
                                  numberOfLines={1}
                                  style={{
                                    fontSize: 13,
                                    fontWeight: "600",
                                    color: active ? "white" : theme.ink,
                                    textAlign: "center",
                                  }}
                                >
                                  {item}
                                </Text>
                              </Touch>
                            );
                          })}
                        </View>
                      ))}
                    </View>
                    {doseCount(frequency) === 0 && <Body muted>No recurring reminder. Log use when needed.</Body>}
                    {times.slice(0, doseCount(frequency)).map((time, index) => (
                      <Field
                        key={index}
                        label={`Dose ${index + 1} time (HH:MM)`}
                        value={time}
                        onChange={(value) => setTimes((previous) => previous.map((old, position) => position === index ? value : old))}
                        placeholder="HH:MM"
                      />
                    ))}
                    <Field
                      label="Duration"
                      value={duration}
                      onChange={setDuration}
                      placeholder="e.g. 14 days or As prescribed"
                    />
                    {!!formError && (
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
                          {formError}
                        </Text>
                      </View>
                    )}
                    <View style={{ marginTop: 6, gap: 8 }}>
                      <Button
                        title="Save medicine reminder"
                        onPress={handleSaveMedicine}
                      />
                      <Button
                        title="Cancel"
                        secondary
                        onPress={closeForm}
                      />
                    </View>
                  </View>
                </ScrollView>
              </Card>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
      <Body muted>
        Scheduled alerts repeat daily until archived or disabled. Duration is a note, not an automatic stop date.
      </Body>
      <Confirm
        visible={!!archive}
        title="Archive this reminder?"
        body="It will leave your active routine. Your recorded dose history stays in local storage."
        confirm="Archive reminder"
        onClose={() => setArchive("")}
        onConfirm={() => {
          dispatch({ type: "archiveMedicine", medicineId: archive });
          setArchive("");
        }}
      />
    </Screen>
  );
}
