import React, { useState } from "react";
import {
  Image,
  Keyboard,
  Modal,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  Text,
  View,
} from "react-native";
import { useUser } from "@clerk/expo";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { Redirect, router } from "expo-router";
import { AuthLayout } from "../auth-layout";
import {
  AUTH_ROLE_DETAILS,
  AuthBrandHeader,
  AuthFooter,
  AuthSignInShell,
  PortalRoleGrid,
  RoleChooserModal,
} from "../auth-chrome";
import { useClinic } from "../store";
import { cloudMode } from "../cloud-config";
import { unknownMessage } from "../cloud-save";
import { GoogleLogin } from "./google-login";
import {
  ageFromBirthDate,
  doctors,
  nurses,
  Role,
  validateProfile,
} from "../clinic";
import {
  Avatar,
  Body,
  Button,
  Card,
  Chips,
  Confirm,
  Field,
  Entrance,
  ErrorBanner,
  Icon,
  Label,
  OtpInput,
  Screen,
  SlideDownFade,
  Touch,
  styles,
  theme,
} from "../components";
import { WelcomeGate } from "../welcome";

export function StaffProfileSelector({
  kind,
  providerId,
  onSelect,
}: {
  kind: "Doctor" | "Nurse";
  providerId: string;
  onSelect: (id: string) => void;
}) {
  const list = kind === "Nurse" ? nurses : doctors;
  const fallbackId = kind === "Nurse" ? "n1" : "1";
  return (
    <SlideDownFade>
      <View
        style={{
          marginLeft: 14,
          paddingLeft: 12,
          borderLeftWidth: 2.5,
          borderLeftColor: theme.green,
          gap: 8,
          marginTop: 2,
          marginBottom: 4,
        }}
      >
        <View style={{ gap: 2 }}>
          <Text
            style={{
              fontWeight: "700",
              fontSize: 13,
              color: theme.ink,
            }}
          >
            {kind === "Doctor"
              ? "Choose Doctor Profile"
              : "Choose Nurse Profile"}
          </Text>
          <Text style={{ fontSize: 11, color: theme.muted }}>
            {kind === "Doctor"
              ? "Visits and consultations are scoped to this physician."
              : "Home visit queues are scoped to this nurse."}
          </Text>
        </View>
        <View style={{ gap: 6 }}>
          {list.map((p) => {
            const selected = p.id === (providerId || fallbackId);
            return (
              <Touch
                key={p.id}
                label={"Select " + p.name}
                selected={selected}
                onPress={() => onSelect(p.id)}
                style={{
                  padding: 10,
                  borderRadius: 12,
                  backgroundColor: selected ? "#E5F5EF" : "#FFFFFF",
                  borderWidth: 1.5,
                  borderColor: selected ? theme.green : "#E4EDE8",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <Avatar providerId={p.id} size={36} />
                <View style={{ flex: 1 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <Text
                      style={{
                        fontWeight: "700",
                        fontSize: 13,
                        color: selected ? theme.green : theme.ink,
                      }}
                    >
                      {p.name}
                    </Text>
                    <View
                      style={{
                        backgroundColor: "#F0F4F2",
                        paddingHorizontal: 5,
                        paddingVertical: 1,
                        borderRadius: 5,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10,
                          color: theme.muted,
                          fontWeight: "600",
                        }}
                      >
                        ★ {p.rating}
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={{
                      fontSize: 11,
                      color: theme.muted,
                      marginTop: 1,
                    }}
                  >
                    {p.specialty} · {p.experience} yrs exp
                  </Text>
                </View>
                {selected && (
                  <Icon name="checkmark-circle" size={18} color={theme.green} />
                )}
              </Touch>
            );
          })}
        </View>
      </View>
    </SlideDownFade>
  );
}

export default function AuthScreen() {
  return (
    <WelcomeGate>
      {cloudMode ? <GoogleLogin /> : <DemoAuthScreen />}
    </WelcomeGate>
  );
}

function DemoAuthScreen() {
  const { state, dispatch } = useClinic();
  const [step, setStep] = useState<"options" | "email" | "otp">("options");
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [role, setRole] = useState<Role>("Patient");
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [providerId, setProviderId] = useState("1");
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const { height } = useWindowDimensions();

  function selectRole(next: Role) {
    setRole(next);
    if (next === "Nurse") setProviderId("n1");
    else if (next === "Doctor") setProviderId(doctors[0]?.id || "1");
    setError("");
  }

  function continueWithGoogle() {
    setError("");
    Keyboard.dismiss();
    dispatch({
      type: "session",
      session: {
        role,
        providerId: ["Doctor", "Nurse"].includes(role) ? providerId : "",
        identifier: identifier.trim() || AUTH_ROLE_DETAILS[role].defaultEmail,
      },
    });
  }

  function handleLoginSubmit(targetCode: string) {
    if (targetCode !== "123456") {
      setError("Enter demo code 123456.");
      return;
    }
    setError("");
    Keyboard.dismiss();
    const finalIdentifier =
      identifier.trim() || AUTH_ROLE_DETAILS[role].defaultEmail;
    dispatch({
      type: "session",
      session: {
        role,
        providerId: ["Doctor", "Nurse"].includes(role) ? providerId : "",
        identifier: finalIdentifier,
      },
    });
  }

  function continueLogin() {
    const clean = identifier.trim();
    if (!clean) {
      setIdentifier(AUTH_ROLE_DETAILS[role].defaultEmail);
      setError("");
      Keyboard.dismiss();
      setStep("otp");
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(clean) && !/^\+?\d[\d\s-]{8,14}$/.test(clean)) {
      setError("Enter a valid email or mobile number.");
      return;
    }
    setIdentifier(clean);
    setError("");
    Keyboard.dismiss();
    setStep("otp");
  }

  if (state.session)
    return (
      <Redirect
        href={
          state.session.role === "Patient" && !state.onboarded
            ? "/onboarding"
            : "/(tabs)"
        }
      />
    );

  const details = AUTH_ROLE_DETAILS[role];

  return (
    <AuthLayout>
      {step === "options" ? (
        <AuthSignInShell
          role={role}
          height={height}
          error={error}
          onDismissError={() => setError("")}
          onRoleChange={selectRole}
          onOpenMoreRoles={() => setChoosing(true)}
          googleTitle="Enter demo"
          onGooglePress={continueWithGoogle}
          onEmailPress={() => {
            setCreatingAccount(false);
            setError("");
            setStep("email");
          }}
          onCreateAccountPress={() => {
            setCreatingAccount(true);
            setError("");
            setStep("email");
          }}
          onHelpPress={() => setHelpOpen(true)}
          footerNote="Local demo · Fictional data only"
        />
      ) : (
        <>
          <AuthBrandHeader />
          <Entrance key={step}>
            <Card style={{ borderRadius: 24, padding: 20, gap: 16 }}>
              <View style={{ gap: 6 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <Touch
                    label="Go back"
                    onPress={() => {
                      setError("");
                      setStep(step === "otp" ? "email" : "options");
                    }}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 17,
                      backgroundColor: "#EEF4F1",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon name="arrow-back" size={18} color={theme.ink} />
                  </Touch>
                  <Text
                    style={[
                      styles.title,
                      { fontSize: 20, lineHeight: 26, flexShrink: 1 },
                    ]}
                  >
                    {step === "email"
                      ? creatingAccount
                        ? "Create your account"
                        : "Continue with email"
                      : "Verify your identity"}
                  </Text>
                </View>
                <Body muted>
                  {step === "email"
                    ? `${creatingAccount ? (role !== "Patient" ? "Choose your role and enter" : "Join the demo with") : "Enter"} your email or mobile number. No email or SMS code will arrive. On the next screen, enter 123456 or use the demo autofill button.`
                    : `Demo for ${identifier || "your account"}: no email or SMS code will arrive. Enter 123456 or use the demo autofill button.`}
                </Body>
              </View>

              {!!error && (
                <ErrorBanner message={error} onDismiss={() => setError("")} />
              )}

              {step === "email" ? (
                <>
                  {creatingAccount && role !== "Patient" && (
                    <PortalRoleGrid role={role} onSelect={selectRole} />
                  )}
                  <Field
                    label={details.emailLabel}
                    value={identifier}
                    onChange={(value) => {
                      setIdentifier(value);
                      setError("");
                    }}
                    placeholder={details.defaultEmail}
                    error={error}
                    inputProps={{
                      autoCapitalize: "none",
                      autoCorrect: false,
                      keyboardType: "email-address",
                      autoComplete: "email",
                      returnKeyType: "go",
                      onSubmitEditing: continueLogin,
                    }}
                  />

                  <Button
                    title={
                      creatingAccount
                        ? `Create ${details.title} account`
                        : `Continue as ${details.title}`
                    }
                    icon="arrow-forward"
                    onPress={continueLogin}
                  />
                </>
              ) : (
                <>
                  <View
                    style={{
                      padding: 12,
                      backgroundColor: "#F4F8F6",
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: "#D8EAE0",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <View
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 18,
                        backgroundColor: details.badgeColor,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon
                        name={details.icon}
                        size={18}
                        color={details.iconColor}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontSize: 10,
                          color: theme.muted,
                          textTransform: "uppercase",
                          fontWeight: "700",
                          letterSpacing: 0.5,
                        }}
                      >
                        Signing in as {details.title}
                      </Text>
                      <Text
                        style={{
                          fontWeight: "700",
                          fontSize: 13,
                          color: theme.ink,
                        }}
                        numberOfLines={1}
                      >
                        {identifier || details.defaultEmail}
                      </Text>
                    </View>
                    <Touch
                      label="Change role or account"
                      onPress={() => {
                        setError("");
                        setStep("email");
                      }}
                      style={{
                        backgroundColor: "white",
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: "#D8EAE0",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: "700",
                          color: theme.green,
                        }}
                      >
                        Change
                      </Text>
                    </Touch>
                  </View>

                  <View style={{ gap: 8 }}>
                    <Label>6-digit verification code</Label>
                    <OtpInput
                      value={code}
                      onChange={(value) => {
                        setCode(value);
                        setError("");
                      }}
                      onComplete={(val) => {
                        handleLoginSubmit(val);
                      }}
                      error={error}
                      autoFocus
                    />
                  </View>

                  <Touch
                    label="Auto-fill demo verification code"
                    onPress={() => {
                      setCode("123456");
                      setError("");
                      handleLoginSubmit("123456");
                    }}
                    style={{
                      alignSelf: "flex-start",
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      backgroundColor: "#E5F5EF",
                      borderRadius: 10,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <Icon name="key-outline" size={15} color={theme.green} />
                    <Text
                      style={{
                        fontSize: 12,
                        color: theme.green,
                        fontWeight: "700",
                      }}
                    >
                      Fill demo OTP (123456) & enter
                    </Text>
                  </Touch>

                  <Button
                    title={
                      role === "Doctor"
                        ? "Enter Doctor Portal"
                        : role === "Nurse"
                          ? "Enter Nurse Portal"
                          : "Enter my care space"
                    }
                    icon="arrow-forward"
                    disabled={code.length < 6}
                    onPress={() => handleLoginSubmit(code)}
                  />

                  <Button
                    title="Change login details"
                    secondary
                    onPress={() => {
                      setError("");
                      setStep("email");
                    }}
                  />
                </>
              )}
            </Card>
          </Entrance>

          {step === "email" && (
            <View style={{ alignItems: "center", gap: 4 }}>
              <Touch
                label={
                  creatingAccount
                    ? "Sign in with an existing account"
                    : "Create a MedBloom account"
                }
                onPress={() => {
                  setCreatingAccount(!creatingAccount);
                  setError("");
                }}
                style={{ paddingVertical: 8, paddingHorizontal: 14 }}
              >
                <Text style={{ fontSize: 13, color: theme.muted }}>
                  {creatingAccount
                    ? "Already have an account? "
                    : "New to MedBloom? "}
                  <Text style={{ color: theme.green, fontWeight: "700" }}>
                    {creatingAccount ? "Sign in" : "Create account"}
                  </Text>
                </Text>
              </Touch>
            </View>
          )}

          <AuthFooter note="Local demo · Fictional data only" />
        </>
      )}

      <RoleChooserModal
        visible={choosing}
        role={role}
        onSelect={selectRole}
        onClose={() => setChoosing(false)}
      />

      <Modal
        visible={helpOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setHelpOpen(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#162C3580",
            justifyContent: "center",
            padding: 24,
          }}
        >
          <Card style={{ maxHeight: "85%", borderRadius: 24, padding: 20 }}>
            <ScrollView>
              <View style={{ gap: 14 }}>
                <Text style={[styles.title, { fontSize: 19, lineHeight: 25 }]}>
                  Get back to your care space
                </Text>
                <Body>
                  In local demo mode, choose Patient or Doctor (or tap Other
                  roles) and continue with Google or email using demo code
                  123456.
                </Body>
                <Body muted>
                  In cloud mode, use the same Google account or verified email
                  address you originally used with MedBloom.
                </Body>
              </View>
            </ScrollView>
            <Button
              title="Back to login"
              secondary
              onPress={() => setHelpOpen(false)}
            />
          </Card>
        </View>
      </Modal>
    </AuthLayout>
  );
}

export function ProfileForm({ onboarding = false }: { onboarding?: boolean }) {
  const { width } = useWindowDimensions();
  const { state, dispatch, notify } = useClinic();
  const [edits, setEdits] = useState<Partial<typeof state.profile>>({});
  const profile = { ...state.profile, ...edits };
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<"save" | "discard" | null>(
    null,
  );
  const set = (key: keyof typeof profile, value: string | boolean) => {
    setEdits((p) => ({ ...p, [key]: value }));
  };
  function saveProfile() {
    setConfirmation(null);
    if (onboarding && !profile.dateOfBirth) {
      notify("Select your date of birth.", "error");
      return;
    }
    const check = validateProfile(profile.name, profile.age);
    if (!check.valid) {
      notify(check.error, "error");
      return;
    }
    setSaving(true);
    const accepted = dispatch(
      { type: "profile", profile: edits, onboarding },
      (error) => {
        setSaving(false);
        if (error) {
          notify(
            error === unknownMessage
              ? error
              : (onboarding
                  ? "Couldn’t create your profile. "
                  : "Couldn’t save your profile. ") + error,
            "error",
          );
          return;
        }
        setEdits({});
        notify(
          onboarding ? "Your profile is ready." : "Profile saved.",
          "success",
        );
        router.replace(onboarding ? "/(tabs)" : "/(tabs)/profile");
      },
    );
    if (!accepted) setSaving(false);
  }
  return (
    <Screen
      title={onboarding ? "Make yourself at home" : "Edit your health profile"}
      subtitle="A little context helps your care team."
      back={!onboarding}
      allowed={["Patient"]}
    >
      <Card style={profileStyles.section}>
        <View style={styles.row}>
          {cloudMode ? <CloudProfilePhoto /> : <ProfilePhoto />}
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Your personal details</Text>
            <Body muted>
              {cloudMode
                ? "Contact and home visit information."
                : "Use fictional details in this demo."}
            </Body>
          </View>
        </View>
        <View
          style={
            width >= 350 ? profileStyles.fieldRow : profileStyles.fieldStack
          }
        >
          <View style={profileStyles.nameField}>
            <Field
              label="Full name"
              value={profile.name}
              onChange={(v) => set("name", v)}
              inputProps={{ autoComplete: "name" }}
            />
          </View>
          <View style={width >= 350 ? profileStyles.ageField : undefined}>
            <BirthDateField
              age={profile.age}
              dateOfBirth={profile.dateOfBirth}
              onChange={(dateOfBirth, age) => {
                setEdits((current) => ({ ...current, dateOfBirth, age }));
              }}
            />
          </View>
        </View>
        <Field
          label="Emergency contact"
          value={profile.contact}
          onChange={(v) => set("contact", v)}
          inputProps={{ keyboardType: "phone-pad" }}
        />
        <Field
          label="Home visit address"
          value={profile.address}
          onChange={(v) => set("address", v)}
        />
        <Label>Gender</Label>
        <Chips
          values={["Female", "Male", "Other", "Prefer not to say"]}
          value={profile.gender}
          onChange={(v) => set("gender", v)}
        />
        <Label>Preferred language</Label>
        <Chips
          values={["English", "Hindi", "Malayalam"]}
          value={profile.language}
          onChange={(v) => set("language", v)}
        />
      </Card>
      <Card style={profileStyles.section}>
        <View style={styles.row}>
          <View style={profileStyles.sectionIcon}>
            <Icon name="heart-outline" color={theme.green} size={22} />
          </View>
          <View style={profileStyles.nameField}>
            <Text style={styles.cardTitle}>Your health context</Text>
            <Body muted>Optional details for your care team.</Body>
          </View>
        </View>
        {(["conditions", "allergies", "medicines", "notes"] as const).map(
          (key) => (
            <Field
              key={key}
              label={
                {
                  conditions: "Conditions",
                  allergies: "Allergies",
                  medicines: "Current medicines",
                  notes: "Care notes",
                }[key]
              }
              value={profile[key]}
              onChange={(v) => set(key, v)}
              multiline={key === "notes"}
            />
          ),
        )}
      </Card>
      <Button
        title={onboarding ? "Let’s begin" : "Save profile"}
        icon="checkmark"
        loading={saving}
        loadingTitle="Saving profile..."
        onPress={() => {
          if (onboarding) saveProfile();
          else setConfirmation("save");
        }}
      />
      {!onboarding && (
        <>
          <Button
            title="Discard changes"
            outline
            disabled={saving}
            onPress={() => setConfirmation("discard")}
          />
          <Confirm
            visible={confirmation !== null}
            title={
              confirmation === "discard"
                ? "Discard changes?"
                : "Save profile changes?"
            }
            body={
              confirmation === "discard"
                ? "Your unsaved form edits will be lost."
                : "This will update the details in your health profile."
            }
            confirm={
              confirmation === "discard" ? "Discard changes" : "Confirm save"
            }
            cancel="Keep editing"
            danger={confirmation === "discard"}
            onClose={() => setConfirmation(null)}
            onConfirm={() => {
              if (confirmation === "save") saveProfile();
              if (confirmation === "discard") {
                setConfirmation(null);
                router.replace("/(tabs)/profile");
              }
            }}
          />
        </>
      )}
      <View style={profileStyles.privacy}>
        <Icon name="lock-closed-outline" size={15} color={theme.muted} />
        <Text style={profileStyles.privacyText}>Your care, kept private.</Text>
      </View>
    </Screen>
  );
}

function CloudProfilePhoto() {
  const { user } = useUser();
  return (
    <ProfilePhoto
      imageUrl={user?.hasImage ? user.imageUrl : undefined}
      disabled={!user}
      upload={
        user
          ? async (asset) => {
              const file =
                asset.file ??
                "data:" +
                  asset.mimeType +
                  ";base64," +
                  (await new File(asset.uri).base64());
              await user.setProfileImage({ file });
            }
          : undefined
      }
    />
  );
}

function ProfilePhoto({
  imageUrl,
  upload,
  disabled,
}: {
  imageUrl?: string;
  upload?: (asset: DocumentPicker.DocumentPickerAsset) => Promise<void>;
  disabled?: boolean;
}) {
  const { notify } = useClinic();
  const [preview, setPreview] = useState<string>();
  const [busy, setBusy] = useState(false);
  const uri = preview ?? imageUrl;
  async function choose() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["image/jpeg", "image/png", "image/webp"],
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (
        !asset.mimeType ||
        !["image/jpeg", "image/png", "image/webp"].includes(asset.mimeType) ||
        (asset.size ?? asset.file?.size ?? new File(asset.uri).size) >
          5 * 1024 * 1024
      ) {
        notify("Choose a JPG, PNG, or WebP image up to 5 MB.");
        return;
      }
      if (upload) await upload(asset);
      setPreview(asset.uri);
      if (upload) notify("Profile photo updated.", "success");
    } catch {
      notify("Could not save the profile photo. Please try again.", "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Touch
      label={uri ? "Change profile photo" : "Add profile photo"}
      disabled={busy || disabled}
      onPress={() => void choose()}
      style={profileStyles.photoButton}
    >
      {uri ? (
        <Image source={{ uri }} style={profileStyles.photoImage} />
      ) : (
        <View style={profileStyles.sectionIcon}>
          <Icon name="camera-outline" color={theme.green} size={22} />
        </View>
      )}
      <Text style={profileStyles.photoLabel}>
        {busy ? "Saving…" : uri ? "Change photo" : "Add photo"}
      </Text>
    </Touch>
  );
}

function BirthDateField({
  age,
  dateOfBirth,
  onChange,
}: {
  age: string;
  dateOfBirth?: string;
  onChange: (dateOfBirth: string, age: string) => void;
}) {
  const [mode, setMode] = useState<"Type" | "Select">("Type");
  const [visible, setVisible] = useState(false);
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [day, setDay] = useState("");
  const date = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  const calculated = ageFromBirthDate(date);
  const completeDate = day !== "" && month !== "" && year.length === 4;
  const invalidDate = completeDate && calculated === null;
  const dateMessage = invalidDate
    ? "Please enter a valid date of birth."
    : calculated === null
      ? "Enter or select your day, month, and year of birth."
      : "Calculated age: " +
        calculated +
        (calculated === 1 ? " year" : " years");
  function open() {
    const [savedYear = "", savedMonth = "", savedDay = ""] =
      dateOfBirth?.split("-") ?? [];
    setYear(savedYear);
    setMonth(savedMonth);
    setDay(savedDay);
    setVisible(true);
  }
  return (
    <View style={{ gap: 8 }}>
      <Label>Age</Label>
      <Touch
        label="Select date of birth"
        onPress={open}
        style={[styles.input, profileStyles.dateTrigger]}
      >
        <Text style={{ color: age ? theme.ink : theme.muted }}>
          {age || "Select"}
        </Text>
        <Icon name="calendar-outline" size={16} color={theme.green} />
      </Touch>
      <Modal
        transparent
        visible={visible}
        animationType="fade"
        onRequestClose={() => setVisible(false)}
      >
        <View style={profileStyles.dateBackdrop}>
          <Card style={profileStyles.dateCard}>
            <View style={[styles.row, { gap: 12, alignItems: "center" }]}>
              <View style={profileStyles.sectionIcon}>
                <Icon name="calendar-outline" size={22} color={theme.green} />
              </View>
              <Text accessibilityRole="header" style={styles.cardTitle}>
                Date of birth
              </Text>
            </View>
            <Chips
              values={["Type", "Select"]}
              value={mode}
              onChange={(value) =>
                setMode(value === "Select" ? "Select" : "Type")
              }
            />
            {mode === "Type" ? (
              <View style={profileStyles.fieldRow}>
                {[
                  {
                    label: "Day",
                    value: day,
                    set: setDay,
                    hint: "DD",
                    limit: 2,
                  },
                  {
                    label: "Month",
                    value: month,
                    set: setMonth,
                    hint: "MM",
                    limit: 2,
                  },
                  {
                    label: "Year",
                    value: year,
                    set: setYear,
                    hint: "YYYY",
                    limit: 4,
                  },
                ].map((field) => (
                  <View key={field.label} style={profileStyles.nameField}>
                    <Field
                      label={field.label}
                      value={field.value}
                      placeholder={field.hint}
                      numeric
                      inputProps={{ maxLength: field.limit }}
                      onChange={(value) => field.set(value.replace(/\D/g, ""))}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <View style={profileStyles.fieldRow}>
                {[
                  {
                    label: "Day",
                    value: day,
                    set: setDay,
                    values: Array.from({ length: 31 }, (_, index) =>
                      String(index + 1),
                    ),
                  },
                  {
                    label: "Month",
                    value: month,
                    set: setMonth,
                    values: Array.from({ length: 12 }, (_, index) =>
                      String(index + 1),
                    ),
                  },
                  {
                    label: "Year",
                    value: year,
                    set: setYear,
                    values: Array.from({ length: 121 }, (_, index) =>
                      String(new Date().getFullYear() - 1 - index),
                    ),
                  },
                ].map((column) => (
                  <View key={column.label} style={profileStyles.nameField}>
                    <Label>{column.label}</Label>
                    <ScrollView
                      style={profileStyles.dateOptions}
                      nestedScrollEnabled
                    >
                      {column.values.map((value) => (
                        <Touch
                          key={value}
                          label={column.label + " " + value}
                          onPress={() => column.set(value)}
                          style={[
                            profileStyles.dateOption,
                            Number(value) === Number(column.value) &&
                              profileStyles.dateOptionSelected,
                          ]}
                        >
                          <Text style={{ color: theme.ink }}>{value}</Text>
                        </Touch>
                      ))}
                    </ScrollView>
                  </View>
                ))}
              </View>
            )}
            <View
              accessibilityLiveRegion="polite"
              style={[
                profileStyles.dateSummary,
                invalidDate && profileStyles.invalidDateSummary,
                calculated !== null && profileStyles.validDateSummary,
              ]}
            >
              {invalidDate && (
                <Icon name="alert-circle-outline" color={theme.red} size={18} />
              )}
              {calculated !== null && (
                <Icon
                  name="checkmark-circle-outline"
                  color={theme.green}
                  size={18}
                />
              )}
              <Text
                style={[
                  profileStyles.dateMessage,
                  invalidDate && { color: theme.red },
                ]}
              >
                {dateMessage}
              </Text>
            </View>
            <Button
              title="Use this date"
              disabled={calculated === null}
              onPress={() => {
                if (calculated === null) return;
                onChange(date, String(calculated));
                setVisible(false);
              }}
            />
            <Button title="Cancel" outline onPress={() => setVisible(false)} />
          </Card>
        </View>
      </Modal>
    </View>
  );
}

const profileStyles = StyleSheet.create({
  section: { backgroundColor: "white", borderRadius: 24, padding: 18, gap: 14 },
  sectionIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: theme.mint,
    alignItems: "center",
    justifyContent: "center",
  },
  fieldRow: { flexDirection: "row", gap: 12 },
  fieldStack: { gap: 14 },
  nameField: { flex: 1, minWidth: 0 },
  ageField: { width: 96 },
  dateTrigger: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
    paddingHorizontal: 10,
  },
  dateBackdrop: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#162C3580",
    padding: 18,
  },
  dateCard: { width: "100%", maxWidth: 420, backgroundColor: "white" },
  dateOptions: {
    height: 144,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 12,
    marginTop: 6,
  },
  dateOption: { paddingVertical: 7, alignItems: "center" },
  dateOptionSelected: { backgroundColor: theme.mint },
  photoButton: { alignItems: "center", gap: 4 },
  photoImage: { width: 44, height: 44, borderRadius: 14 },
  photoLabel: { color: theme.green, fontSize: 11, fontWeight: "700" },
  dateSummary: {
    backgroundColor: theme.bg,
    borderRadius: 12,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  invalidDateSummary: { backgroundColor: "#FEF2F2" },
  validDateSummary: { backgroundColor: theme.mint },
  dateMessage: { color: theme.muted, fontSize: 13, lineHeight: 18, flex: 1 },
  privacy: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  privacyText: { color: theme.muted, fontSize: 12 },
});
