import { AccountAvatar } from "../components/account-avatar";
import { NavbarActions } from "../components/navbar-actions";
import { cloudMode } from "../cloud-config";
import { doctors, nurses, providers } from "../provider-display";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Switch, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useUser } from "@clerk/expo";
import { useClinic } from "../store";
import { clearFamilyCache } from "../family/family-api";
import type {
  VerificationApplication,
  VerificationSnapshot,
} from "../verification-types";
import { newTimeRequested, Role, roles, visibleVisits } from "../clinic";
import {
  Avatar,
  Body,
  Button,
  Card,
  Chip,
  Chips,
  Confirm,
  Empty,
  Field,
  Hero,
  Icon,
  Screen,
  Section,
  styles,
  theme,
  Title,
  Touch,
} from "../components";
function useOptionalClerkUser() {
  const hook = cloudMode ? useUser : null;
  return hook ? hook().user : null;
}

export function ProfileScreen() {
  const { state, dispatch, cloud, notify } = useClinic();
  const clerkUser = useOptionalClerkUser();
  const [logout, setLogout] = useState(false);
  const [proApp, setProApp] = useState<VerificationApplication | null>(null);
  const role = state.session?.role || "Patient";
  const verificationClientRef = useRef(cloud?.verification);
  useEffect(() => {
    verificationClientRef.current = cloud?.verification;
  }, [cloud]);
  const loadProApp = useCallback(() => {
    if (!cloud || !["Doctor", "Nurse"].includes(role)) {
      return;
    }
    let active = true;
    void verificationClientRef.current
      ?.request<VerificationSnapshot>("")
      .then((snap) => {
        if (!active) return;
        const match = snap.applications.find((a) => a.kind === role) || null;
        setProApp(match);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cloud, role]);
  useFocusEffect(loadProApp);
  const professional = providers.find(
    (p) => p.id === state.session?.providerId,
  );
  const clerkEmail = clerkUser?.primaryEmailAddress?.emailAddress || "";
  const clerkName =
    clerkUser?.fullName ||
    [clerkUser?.firstName, clerkUser?.lastName].filter(Boolean).join(" ") ||
    "";
  const displayName =
    professional?.name ||
    proApp?.details.fullName ||
    (["Doctor", "Nurse"].includes(role) ? "" : state.profile.name) ||
    clerkName ||
    (clerkEmail ? clerkEmail.split("@")[0] : "") ||
    (role === "Doctor"
      ? "Doctor workspace"
      : role === "Nurse"
        ? "Nurse workspace"
        : "Your profile");
  const rawIdentifier = state.session?.identifier;
  const displayIdentifier = !rawIdentifier
    ? "Local demo account"
    : clerkEmail
      ? clerkEmail
      : rawIdentifier.startsWith("user_")
        ? "Cloud account"
        : rawIdentifier;
  const formatSpaceLabel = (space: {
    id: string;
    name: string;
    role: string;
  }) => {
    const base = `${space.name} · ${space.role}`;
    const hasDuplicate =
      (cloud?.spaces.filter((other) => `${other.name} · ${other.role}` === base)
        .length || 0) > 1;
    return hasDuplicate ? `${base} · ${space.id.slice(-6)}` : base;
  };
  function switchRole(next: string) {
    dispatch({
      type: "session",
      session: {
        identifier: state.session?.identifier || "demo@example.com",
        role: next as Role,
        providerId: next === "Nurse" ? "n1" : next === "Doctor" ? "1" : "",
      },
    });
    router.replace("/(tabs)");
  }
  return (
    <Screen
      title="Your space"
      subtitle="A little more personal."
      headerAction={<NavbarActions />}
      noGuard
    >
      <Card style={{ gap: 14 }}>
        <View style={[styles.row, { gap: 14 }]}>
          <AccountAvatar size={64} />
          <View style={{ flex: 1, gap: 4 }}>
            <Title small>{displayName}</Title>
            <Body muted style={{ fontSize: 13 }}>
              {displayIdentifier}
            </Body>
            <View style={[styles.row, { marginTop: 2, gap: 6 }]}>
              <Chip title={role} />
              {proApp?.status === "Approved" && <Chip title="Verified" />}
            </View>
          </View>
        </View>
        {["Doctor", "Nurse"].includes(role) && proApp && (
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
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                rowGap: 10,
                columnGap: 12,
              }}
            >
              {[
                ...(proApp.organization?.name || proApp.details.organizationName
                  ? [
                      [
                        "Organization",
                        proApp.organization?.name ||
                          proApp.details.organizationName ||
                          "",
                      ],
                    ]
                  : []),
                ...(proApp.details.specialty
                  ? [["Specialty", proApp.details.specialty]]
                  : []),
                ...(proApp.details.qualification
                  ? [["Qualification", proApp.details.qualification]]
                  : []),
                ...(proApp.details.authority
                  ? [["Authority", proApp.details.authority]]
                  : []),
                ...(proApp.details.registrationNumber
                  ? [["Registration", proApp.details.registrationNumber]]
                  : []),
              ].map(([k, v]) => (
                <View key={k} style={{ width: "47%", gap: 2 }}>
                  <Body muted style={{ fontSize: 11, fontWeight: "700" }}>
                    {k.toUpperCase()}
                  </Body>
                  <Body style={{ fontSize: 13, fontWeight: "600" }}>{v}</Body>
                </View>
              ))}
            </View>
          </View>
        )}
        {role === "Doctor" && (
          <>
            <View style={{ height: 1, backgroundColor: "#F1F5F9" }} />
            <Touch
              label="Manage availability"
              onPress={() => router.push("/doctor-availability")}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingVertical: 4,
              }}
            >
              <View style={[styles.row, { gap: 10 }]}>
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    backgroundColor: theme.mint,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="calendar-outline" size={17} color={theme.green} />
                </View>
                <Text
                  style={{
                    color: theme.ink,
                    fontSize: 15,
                    fontWeight: "600",
                  }}
                >
                  Manage availability
                </Text>
              </View>
              <Icon name="chevron-forward" size={18} color={theme.muted} />
            </Touch>
          </>
        )}
        {role === "Patient" && (
          <>
            <View style={{ height: 1, backgroundColor: "#F1F5F9" }} />
            <Touch
              label="Edit health profile"
              onPress={() => router.push("/edit-profile")}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingVertical: 4,
              }}
            >
              <View style={[styles.row, { gap: 10 }]}>
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    backgroundColor: theme.mint,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="create-outline" size={17} color={theme.green} />
                </View>
                <Text
                  style={{
                    color: theme.ink,
                    fontSize: 15,
                    fontWeight: "600",
                  }}
                >
                  Edit health profile
                </Text>
              </View>
              <Icon name="chevron-forward" size={18} color={theme.muted} />
            </Touch>
          </>
        )}
      </Card>

      {cloud && (
        <Card style={{ gap: 12 }}>
          <View style={[styles.row, { justifyContent: "space-between" }]}>
            <View style={[styles.row, { flex: 1, gap: 10 }]}>
              <View
                style={[
                  styles.iconBox,
                  { width: 40, height: 40, borderRadius: 12 },
                ]}
              >
                <Icon name="cloud-done-outline" size={20} color={theme.green} />
              </View>
              <View style={{ flex: 1 }}>
                <Title small>Your workspaces</Title>
                <Body muted style={{ fontSize: 13 }}>
                  {cloud.status}
                </Body>
              </View>
            </View>
            <Touch
              label="Refresh cloud data"
              onPress={() => void cloud.refresh()}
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
          </View>
          {!!cloud.error && (
            <View
              style={{
                backgroundColor: "#FEF2F2",
                borderColor: "#FECACA",
                borderWidth: 1,
                borderRadius: 10,
                padding: 10,
              }}
            >
              <Body style={{ color: "#991B1B", fontSize: 13 }}>
                {cloud.error}
              </Body>
            </View>
          )}
          {cloud.spaces.length > 0 && (
            <View style={{ gap: 8 }}>
              <Body muted style={{ fontSize: 11, fontWeight: "700" }}>
                ACTIVE WORKSPACE
              </Body>
              {cloud.spaces.map((space) => {
                const active = space.id === cloud.spaceId;
                const isDoctorHub =
                  space.name === "Doctor Dashboard" ||
                  space.id.startsWith("doctor-dashboard");
                const isAssignedPatientSpace =
                  !isDoctorHub &&
                  (space.role === "Doctor" || space.role === "Nurse");
                const workspaceSubtitle = isDoctorHub
                  ? "Overview & availability"
                  : isAssignedPatientSpace
                    ? "Assigned patient care space"
                    : space.role === "Patient"
                      ? "Personal health space"
                      : "Family care space";
                const workspaceBadge = isAssignedPatientSpace
                  ? "Patient"
                  : space.role;
                const hasDuplicate =
                  cloud.spaces.filter(
                    (other) =>
                      other.name === space.name && other.role === space.role,
                  ).length > 1;
                return (
                  <Touch
                    key={space.id}
                    label={formatSpaceLabel(space)}
                    onPress={() => {
                      if (active) return;
                      void cloud
                        .select(space.id)
                        .catch(() =>
                          notify(
                            "Could not open this care space. Please try again.",
                          ),
                        );
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: 12,
                      borderWidth: active ? 1.5 : 1,
                      borderColor: active ? theme.green : "#E2E8F0",
                      backgroundColor: active ? "#F0FDF4" : "#F8FAFC",
                    }}
                  >
                    <View style={[styles.row, { flex: 1, gap: 10 }]}>
                      <Icon
                        name={active ? "checkmark-circle" : "ellipse-outline"}
                        size={20}
                        color={active ? theme.green : theme.muted}
                      />
                      <View style={{ flex: 1 }}>
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 14,
                            fontWeight: active ? "700" : "600",
                            color: theme.ink,
                          }}
                        >
                          {hasDuplicate
                            ? `${space.name} · ${space.id.slice(-6)}`
                            : space.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 12,
                            color: theme.muted,
                          }}
                        >
                          {workspaceSubtitle}
                        </Text>
                      </View>
                    </View>
                    <Chip title={workspaceBadge} />
                  </Touch>
                );
              })}
            </View>
          )}
        </Card>
      )}

      {cloud && (
        <Card style={{ gap: 12 }}>
          <View style={[styles.row, { gap: 12, alignItems: "flex-start" }]}>
            <View
              style={[
                styles.iconBox,
                { width: 42, height: 42, borderRadius: 12 },
              ]}
            >
              <Icon
                name="shield-checkmark-outline"
                size={21}
                color={theme.green}
              />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Title small>Identity & professional verification</Title>
              <Body muted style={{ fontSize: 13 }}>
                Submit evidence, track manual review, and respond to requests
                for corrections.
              </Body>
            </View>
          </View>
          <Button
            title="Open verification"
            icon="shield-checkmark-outline"
            onPress={() => router.push("/verification")}
          />
        </Card>
      )}

      {role === "Patient" && (
        <Card style={{ gap: 12 }}>
          <View style={styles.row}>
            <View
              style={[
                styles.iconBox,
                { width: 42, height: 42, borderRadius: 12 },
              ]}
            >
              <Icon name="people-outline" size={21} color={theme.green} />
            </View>
            <View style={{ flex: 1 }}>
              <Title small>Keep your family close</Title>
              <Body muted style={{ fontSize: 13 }}>
                {state.profile.consent
                  ? "Family access is enabled."
                  : "Family view is locked until enabled."}
              </Body>
            </View>
            <Switch
              accessibilityLabel="Family access consent"
              value={state.profile.consent}
              trackColor={{ false: "#D9E2E5", true: theme.green }}
              onValueChange={(consent) => {
                dispatch({
                  type: "profile",
                  profile: { ...state.profile, consent },
                });
              }}
            />
          </View>
          {!cloud && (
            <>
              <View style={{ height: 1, backgroundColor: "#F1F5F9" }} />
              <Touch
                label="Family & caregivers"
                onPress={() => router.push("/family-consent")}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingVertical: 4,
                }}
              >
                <View style={[styles.row, { gap: 10 }]}>
                  <View
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      backgroundColor: theme.mint,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon name="heart-outline" size={17} color={theme.green} />
                  </View>
                  <Text
                    style={{
                      color: theme.ink,
                      fontSize: 15,
                      fontWeight: "600",
                    }}
                  >
                    Family & caregivers
                  </Text>
                </View>
                <Icon name="chevron-forward" size={18} color={theme.muted} />
              </Touch>
            </>
          )}
        </Card>
      )}
      {role === "Family" && (
        <Card style={{ gap: 12 }}>
          <View style={styles.row}>
            <View style={styles.iconBox}>
              <Icon name="people-outline" />
            </View>
            <View style={{ flex: 1 }}>
              <Title small>Family & caregivers</Title>
              <Body muted>
                {state.profile.consent
                  ? "Patient consent is active for your read-only caregiver access."
                  : cloud
                    ? "Waiting for the patient to turn on family access in their profile."
                    : "Send a link request or wait for the patient to enable consent."}
              </Body>
            </View>
          </View>
          {!cloud && (
            <Button
              title="Link to a patient"
              icon="link-outline"
              secondary
              onPress={() => router.push("/family-consent")}
              style={{ minHeight: 44 }}
            />
          )}
        </Card>
      )}
      {!cloud && (
        <Card>
          <Section title="Explore another role" />
          <Body muted>
            Role switching shares the same local demo data so you can follow the
            whole care journey.
          </Body>
          <Chips values={roles} value={role} onChange={switchRole} />
          {["Doctor", "Nurse"].includes(role) && (
            <>
              <Body muted>Select your professional identity</Body>
              <Chips
                values={(role === "Doctor" ? doctors : nurses).map(
                  (p) => p.name,
                )}
                value={professional?.name || ""}
                onChange={(name) => {
                  const p = providers.find((item) => item.name === name)!;
                  dispatch({
                    type: "session",
                    session: { ...state.session!, providerId: p.id },
                  });
                  router.replace("/(tabs)");
                }}
              />
            </>
          )}
        </Card>
      )}
      <Card style={{ gap: 0, paddingVertical: 8 }}>
        {[
          {
            label: "Activity inbox",
            icon: "notifications-outline" as const,
            onPress: () => router.push("/inbox"),
          },
          {
            label: "Help & support",
            icon: "chatbubble-ellipses-outline" as const,
            onPress: () => router.push("/support"),
          },
          ...(role === "Admin"
            ? [
                {
                  label: "Manage professionals",
                  icon: "people-outline" as const,
                  onPress: () => router.push("/admin"),
                },
              ]
            : []),
          {
            label: "Sign out",
            icon: "log-out-outline" as const,
            danger: true,
            onPress: () => setLogout(true),
          },
          ...(cloud &&
          state.session?.role === "Patient" &&
          !cloud.doctorApproved &&
          !cloud.spaces.some((s) => ["Doctor", "Nurse", "Admin"].includes(s.role))
            ? [
                {
                  label: "Delete account",
                  icon: "trash-outline" as const,
                  danger: true,
                  onPress: () => router.push("/delete-account"),
                },
              ]
            : []),
        ].map((item, idx, arr) => (
          <View key={item.label}>
            <Touch
              label={item.label}
              onPress={item.onPress}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingVertical: 11,
              }}
            >
              <View style={[styles.row, { gap: 12 }]}>
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    backgroundColor: item.danger ? "#FEE2E2" : theme.mint,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon
                    name={item.icon}
                    size={18}
                    color={item.danger ? "#DC2626" : theme.green}
                  />
                </View>
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: "600",
                    color: item.danger ? "#DC2626" : theme.ink,
                  }}
                >
                  {item.label}
                </Text>
              </View>
              <Icon
                name="chevron-forward"
                size={18}
                color={item.danger ? "#DC2626" : theme.muted}
              />
            </Touch>
            {idx < arr.length - 1 && (
              <View style={{ height: 1, backgroundColor: "#F1F5F9" }} />
            )}
          </View>
        ))}
      </Card>
      <Body muted style={{ fontSize: 12, lineHeight: 18, textAlign: "center" }}>
        {cloud
          ? "Email or Google sign-in and private cloud storage. Provider discovery will show verified profiles when connected. Assistant and emergency dispatch are not connected."
          : "Local prototype · No real authentication, cloud syncing, medical AI or emergency services. Keep real health information out of this demo."}
      </Body>
      <Confirm
        visible={logout}
        title="Leave your care space?"
        body={
          cloud
            ? "Your care data stays in your account. Sign back in with the same email or Google account to access it."
            : "Your demo visits, records and care updates stay saved on this device."
        }
        confirm="Sign out"
        onClose={() => setLogout(false)}
        onConfirm={() => {
          setLogout(false);
          void clearFamilyCache();
          if (cloud) {
            void cloud
              .signOut()
              .then(() => {
                dispatch({ type: "session", session: null });
                router.replace("/sign-in");
              })
              .catch(() =>
                notify("Sign-out could not complete. Please try again."),
              );
            return;
          }
          dispatch({ type: "session", session: null });
          router.replace("/sign-in");
        }}
      />
    </Screen>
  );
}
export function InboxScreen() {
  const { state, dispatch, cloud } = useClinic();
  const [category, setCategory] = useState("All");
  const visibleIds = new Set(visibleVisits(state).map((v) => v.id));
  const items = state.activities.filter((n) => {
    if (n.visitId && !visibleIds.has(n.visitId)) return false;
    const isAccess =
      n.title.startsWith("Access:") ||
      /family|consent|access/i.test(n.title + " " + n.body);
    if (category === "Access") return isAccess;
    if (category === "Visits") return !!n.visitId;
    if (category === "General") return !isAccess && !n.visitId;
    return true;
  });
  return (
    <Screen
      title="Your care updates"
      subtitle="The little details that keep you connected."
      back
      onRefresh={cloud?.refresh}
    >
      <Chips
        values={["All", "Access", "Visits", "General"]}
        value={category}
        onChange={setCategory}
      />
      <Button
        title="Mark all as read"
        secondary
        onPress={() => dispatch({ type: "read" })}
      />
      {items.map((n) => (
        <Touch
          key={n.id}
          onPress={() => {
            dispatch({ type: "read", activityId: n.id });
            if (n.visitId)
              router.push({
                pathname: "/visit/[id]",
                params: { id: n.visitId },
              });
          }}
        >
          <Card style={{ backgroundColor: n.read ? "white" : "#EDF8F3" }}>
            <View style={styles.row}>
              <View style={styles.iconBox}>
                <Icon
                  name={
                    n.read
                      ? "checkmark-circle-outline"
                      : "notifications-outline"
                  }
                />
              </View>
              <View style={{ flex: 1 }}>
                <Title small>
                  {cloudMode && n.visitId ? "Appointment update" : n.title}
                </Title>
                <Body muted>
                  {new Date(n.date).toLocaleString("en-IN", {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </Body>
              </View>
              {!n.read && (
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: theme.green,
                  }}
                />
              )}
            </View>
            <Body>
              {cloudMode && n.visitId
                ? (() => {
                    const visit = state.visits.find((v) => v.id === n.visitId);
                    return visit
                      ? visit.service +
                          " - " +
                          visit.date +
                          " " +
                          visit.time +
                          " - " +
                          visit.status +
                          (newTimeRequested(visit) ? " - New time requested" : "")
                      : "Open this appointment to view its details.";
                  })()
                : n.body}
            </Body>
          </Card>
        </Touch>
      ))}
      {!items.length && (
        <Empty
          title="No activity updates yet"
          body="Appointment confirmations, medicine reminders, and care notes will appear here."
          icon="notifications-outline"
          action={
            ["Patient", "Family"].includes(state.session?.role || "")
              ? "Find care"
              : undefined
          }
          onPress={
            ["Patient", "Family"].includes(state.session?.role || "")
              ? () => router.push("/discover")
              : undefined
          }
        />
      )}
    </Screen>
  );
}
export function SupportScreen() {
  const { state, dispatch } = useClinic();
  const [subject, setSubject] = useState("");
  return (
    <Screen title="Here to help" subtitle="Local demo support desk." back>
      <Card>
        <Title small>Tell us what needs attention</Title>
        <Field
          label="Support request"
          value={subject}
          onChange={setSubject}
          placeholder="Describe an issue in the demo"
          multiline
        />
        <Button
          title="Save support request"
          onPress={() => {
            if (dispatch({ type: "issue", subject })) setSubject("");
          }}
        />
        <Body muted>
          Saved locally for the admin demo. No message is sent to an external
          team.
        </Body>
      </Card>
      <Section title="Support requests" />
      {state.issues.map((i) => (
        <Card key={i.id}>
          <Title small>{i.subject}</Title>
          <Chip title={i.resolved ? "Resolved" : "Open"} />
          {state.session?.role === "Admin" && !i.resolved && (
            <Button
              title="Resolve issue"
              secondary
              onPress={() => dispatch({ type: "resolve", issueId: i.id })}
            />
          )}
        </Card>
      ))}
      {!state.issues.length && (
        <Empty
          title="No open support requests"
          body="Need help with appointments or records? Describe an issue above. Requests are saved locally; no message is sent to an external team."
          icon="chatbubble-outline"
        />
      )}
    </Screen>
  );
}
export function AdminScreen() {
  const { state, dispatch } = useClinic();
  return (
    <Screen
      title="The people behind your care"
      subtitle="Local professional management."
      back
      allowed={["Admin"]}
    >
      <Hero
        eyebrow="CARE TEAM DIRECTORY"
        title="Good care starts\nwith good people."
        body="Approval controls whether a professional can receive new bookings. Existing appointments stay available."
      />
      {providers.map((p) => (
        <Card key={p.id}>
          <View style={styles.row}>
            <Avatar providerId={p.id} />
            <View style={{ flex: 1 }}>
              <Title small>{p.name}</Title>
              <Body muted>
                {p.specialty} · {p.experience} years
              </Body>
            </View>
            <Chip
              title={state.approved.includes(p.id) ? "Approved" : "Paused"}
            />
          </View>
          <Body muted>{p.skills}</Body>
          <Button
            title={
              state.approved.includes(p.id)
                ? "Pause new bookings"
                : "Approve new bookings"
            }
            secondary
            onPress={() => dispatch({ type: "approve", providerId: p.id })}
          />
        </Card>
      ))}
    </Screen>
  );
}
export function SosScreen() {
  return cloudMode ? <CloudSosScreen /> : <DemoSosScreen />;
}
function CloudSosScreen() {
  const [failed, setFailed] = useState(false);
  return (
    <Screen title="Emergency support" back anytime>
      <Card style={{ gap: 14 }}>
        <Title>Need urgent help?</Title>
        <Body>112 is India&apos;s emergency number.</Body>
        <Button
          danger
          title="Call 112"
          icon="call-outline"
          onPress={() => {
            setFailed(false);
            void Linking.openURL("tel:112").catch(() => setFailed(true));
          }}
          style={{ minHeight: 72 }}
        />
        <View accessibilityLiveRegion="assertive">
          {failed ? (
            <Title small>
              This device could not start the call. Dial 112 from any phone.
            </Title>
          ) : (
            <Body>If the call does not start, dial 112 from any phone.</Body>
          )}
        </View>
      </Card>
      <Card>
        <Body muted>
          MedBloom cannot request an ambulance or notify emergency contacts.
        </Body>
      </Card>
    </Screen>
  );
}
function DemoSosScreen() {
  const { state, dispatch } = useClinic();
  const [confirm, setConfirm] = useState(false);
  return (
    <Screen title="Emergency support" back allowed={["Patient", "Family"]}>
      <Card
        style={{
          backgroundColor: "#FFF0F2",
          borderColor: "#F7D9DE",
          paddingVertical: 30,
          alignItems: "center",
        }}
      >
        <View
          style={[
            styles.iconBox,
            {
              backgroundColor: "#FBE0E5",
              width: 90,
              height: 90,
              borderRadius: 45,
            },
          ]}
        >
          <Icon name="shield-outline" size={40} color={theme.red} />
        </View>
        <Title>
          {state.sos ? "Demo SOS is active" : "Your safety comes first"}
        </Title>
        <Body>
          This is a simulation. No ambulance, contact, call or message will be
          triggered.
        </Body>
        <Chip title={state.sos ? "Simulation active" : "Simulation ready"} />
      </Card>
      <Card>
        <Section title="Your emergency contact" />
        <Body>{state.profile.contact || "No emergency contact entered"}</Body>
        <Body muted>
          Home address: {state.profile.address || "None entered"}
        </Body>
      </Card>
      {state.sos ? (
        <>
          <Card>
            {[
              "Demo alert created",
              "Simulated contact notified",
              "Simulated help request queued",
            ].map((text, i) => (
              <View key={text} style={styles.row}>
                <Icon name="checkmark-circle" color={theme.green} />
                <View style={{ flex: 1 }}>
                  <Title small>{text}</Title>
                  <Body muted>Step {i + 1} · Simulation only</Body>
                </View>
              </View>
            ))}
          </Card>
          <Button
            title="End SOS simulation"
            secondary
            onPress={() => dispatch({ type: "sos", active: false })}
          />
        </>
      ) : (
        <Button
          title="Start SOS simulation"
          danger
          onPress={() => setConfirm(true)}
        />
      )}
      <Confirm
        visible={confirm}
        title="Start the SOS demonstration?"
        body="You will see a simulated emergency workflow. No real-world action will occur."
        confirm="Activate demo SOS"
        danger
        onClose={() => setConfirm(false)}
        onConfirm={() => {
          dispatch({ type: "sos", active: true });
          setConfirm(false);
        }}
      />
    </Screen>
  );
}
