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
import { verificationExpired } from "../verification-types";
import {
  type Activity,
  type ClinicState,
  newTimeRequested,
  Role,
  roles,
  visibleVisits,
} from "../clinic";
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
  type IconName,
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

/** One line of the profile lists. It is a button only when it has onPress. */
function ProfileRow({
  title,
  body,
  icon,
  tone,
  onPress,
  right,
  first,
}: {
  title: string;
  body?: string;
  icon: IconName;
  tone?: "plain" | "danger";
  onPress?: () => void;
  right?: React.ReactNode;
  first?: boolean;
}) {
  const danger = tone === "danger";
  const content = (
    <>
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 11,
          backgroundColor: danger
            ? "#FEE2E2"
            : tone === "plain"
              ? "#F1F5F6"
              : theme.mint,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon
          name={icon}
          size={19}
          color={danger ? "#B91C24" : tone === "plain" ? theme.muted : theme.green}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 15,
            lineHeight: 21,
            fontWeight: "700",
            color: danger ? "#B91C24" : theme.ink,
          }}
        >
          {title}
        </Text>
        {!!body && (
          <Body muted style={{ fontSize: 13, lineHeight: 19 }}>
            {body}
          </Body>
        )}
      </View>
      {right ?? <Icon name="chevron-forward" size={18} color={theme.muted} />}
    </>
  );
  const row = [styles.row, { minHeight: 56, paddingVertical: 8 }];
  return (
    <>
      {!first && <View style={styles.divider} />}
      {onPress ? (
        <Touch
          label={body ? `${title}. ${body}` : title}
          onPress={onPress}
          style={row}
        >
          {content}
        </Touch>
      ) : (
        <View style={row}>{content}</View>
      )}
    </>
  );
}

function verificationSummary(application?: VerificationApplication) {
  if (!application) return "Not verified yet";
  if (verificationExpired(application)) return "Expired. Apply again";
  return {
    Submitted: "Under review",
    "Needs information": "More information needed",
    Approved: "Verified",
    Rejected: "Not approved. Apply again",
    Suspended: "Suspended",
  }[application.status];
}

const listCard = { gap: 0, paddingVertical: 6, backgroundColor: "white" };

export function ProfileScreen() {
  const { state, dispatch, cloud, notify } = useClinic();
  const clerkUser = useOptionalClerkUser();
  const [logout, setLogout] = useState(false);
  const [choosingSpace, setChoosingSpace] = useState(false);
  const [applications, setApplications] = useState<
    VerificationApplication[] | null
  >(null);
  const role = state.session?.role || "Patient";
  const clinician = role === "Doctor" || role === "Nurse";
  const application = applications?.find((a) => a.kind === role);
  const proApp = clinician ? application : undefined;
  const verificationClientRef = useRef(cloud?.verification);
  useEffect(() => {
    verificationClientRef.current = cloud?.verification;
  }, [cloud]);
  const loadApplications = useCallback(() => {
    if (!cloud || !["Patient", "Doctor", "Nurse"].includes(role)) {
      return;
    }
    let active = true;
    void verificationClientRef.current
      ?.request<VerificationSnapshot>("")
      .then((snap) => {
        if (active) setApplications(snap.applications);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cloud, role]);
  useFocusEffect(loadApplications);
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
      onRefresh={
        cloud &&
        (async () => {
          loadApplications();
          await cloud.refresh();
        })
      }
    >
      <Card style={{ gap: 14, backgroundColor: "white" }}>
        <View style={[styles.row, { gap: 14, flexWrap: "wrap" }]}>
          <AccountAvatar
            size={52}
            name={displayName === "Your profile" ? "" : displayName}
          />
          <View style={{ flex: 1, minWidth: 90, gap: 2 }}>
            <Title small>{displayName}</Title>
            <Body muted style={{ fontSize: 13 }}>
              {role === "Patient" ? role : displayIdentifier}
            </Body>
            {role !== "Patient" && (
              <View style={[styles.row, { marginTop: 2, gap: 6 }]}>
                <Chip title={role} />
                {proApp?.status === "Approved" &&
                  (verificationExpired(proApp) ? (
                    <Chip title="Expired" warn />
                  ) : (
                    <Chip title="Verified" />
                  ))}
              </View>
            )}
          </View>
          {role === "Patient" && (
            <Touch
              label="Edit profile"
              onPress={() => router.push("/edit-profile")}
              style={{
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 14,
                borderRadius: 22,
                backgroundColor: theme.mint,
              }}
            >
              <Text
                style={{ color: theme.green, fontSize: 13, fontWeight: "700" }}
              >
                Edit profile
              </Text>
            </Touch>
          )}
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
          <ProfileRow
            title="Manage availability"
            icon="calendar-outline"
            onPress={() => router.push("/doctor-availability")}
          />
        )}
      </Card>

      {(cloud || role === "Patient") && (
        <Card style={listCard}>
          {cloud && (
            <>
              <ProfileRow
                first
                title="Switch profile"
                body={
                  cloud.spaces.find((space) => space.id === cloud.spaceId)
                    ?.name || cloud.status
                }
                icon="swap-horizontal-outline"
                right={
                  <Icon
                    name={choosingSpace ? "chevron-down" : "chevron-forward"}
                    size={18}
                    color={theme.muted}
                  />
                }
                onPress={() => setChoosingSpace(!choosingSpace)}
              />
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
          {choosingSpace && (
            <View style={{ gap: 8, paddingBottom: 10 }}>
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
                        .then(() => setChoosingSpace(false))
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
              <ProfileRow
                title={
                  clinician ? "Professional verification" : "Identity verification"
                }
                body={
                  applications && role !== "Family" && role !== "Admin"
                    ? verificationSummary(application)
                    : "View your status"
                }
                icon="shield-checkmark-outline"
                onPress={() => router.push("/verification")}
              />
            </>
          )}
          {role === "Patient" && (
            <ProfileRow
              first={!cloud}
              title="Keep your family close"
              body={
                state.profile.consent
                  ? "Family access is on"
                  : "Share your care with family"
              }
              icon="people-outline"
              right={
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
              }
            />
          )}
          {role === "Patient" && !cloud && (
            <ProfileRow
              title="Family & caregivers"
              icon="heart-outline"
              onPress={() => router.push("/family-consent")}
            />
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
      <Card style={listCard}>
        <ProfileRow
          first
          title="Activity inbox"
          icon="notifications-outline"
          onPress={() => router.push("/inbox")}
        />
        <ProfileRow
          title="Help & support"
          icon="chatbubble-ellipses-outline"
          onPress={() => router.push("/support")}
        />
        {role === "Admin" && (
          <ProfileRow
            title="Manage professionals"
            icon="people-outline"
            onPress={() => router.push("/admin")}
          />
        )}
      </Card>
      <Card style={listCard}>
        <ProfileRow
          first
          title="Sign out"
          icon="log-out-outline"
          tone="plain"
          onPress={() => setLogout(true)}
        />
        {cloud &&
          state.session?.role === "Patient" &&
          !cloud.doctorApproved &&
          !cloud.spaces.some((s) =>
            ["Doctor", "Nurse", "Admin"].includes(s.role),
          ) && (
            <ProfileRow
              title="Delete account"
              icon="trash-outline"
              tone="danger"
              onPress={() => router.push("/delete-account")}
            />
          )}
      </Card>
      <Body muted style={{ textAlign: "center" }}>
        In an emergency, call 112.
      </Body>
      {!cloud && (
        <Body muted style={{ fontSize: 12, lineHeight: 18, textAlign: "center" }}>
          Local prototype · No real authentication, cloud syncing, medical AI or
          emergency services. Keep real health information out of this demo.
        </Body>
      )}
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
const supportTopics = ["Appointment", "Medicines", "Records", "Account"];
const requestIcons: Record<string, IconName> = {
  Appointment: "calendar-outline",
  Medicines: "medical-outline",
  Records: "folder-outline",
  Account: "person-outline",
};
/** The topic is saved as the start of the request. Older requests have none. */
function readRequest(subject: string) {
  const topic = supportTopics.find((t) => subject.startsWith(t + ": "));
  return { topic, message: topic ? subject.slice(topic.length + 2) : subject };
}
/** Requests have no time of their own. The activity saved with each one does, in the same order. */
function requestTimes(issues: ClinicState["issues"], activities: Activity[]) {
  const saved = activities.filter((a) => a.title === "Support request created");
  return new Map(
    issues.map((issue) => {
      const at = saved.findIndex((a) => a.body === issue.subject);
      const date = at < 0 ? "" : saved.splice(at, 1)[0].date;
      return [issue.id, date ? requestTime.format(new Date(date)) : ""];
    }),
  );
}
const requestTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
export function SupportScreen() {
  const { state, dispatch } = useClinic();
  const [topic, setTopic] = useState(supportTopics[0]);
  const [message, setMessage] = useState("");
  const [missing, setMissing] = useState(false);
  const times = requestTimes(state.issues, state.activities);
  return (
    <Screen title="Help & support" subtitle="Tell us what went wrong." back>
      <Card style={{ backgroundColor: "white" }}>
        <Title small>What do you need help with?</Title>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          {supportTopics.map((t) => {
            const active = t === topic;
            return (
              <Touch
                key={t}
                label={t}
                selected={active}
                onPress={() => setTopic(t)}
                style={{
                  width: "46%",
                  flexGrow: 1,
                  minHeight: 72,
                  paddingHorizontal: 8,
                  paddingVertical: 10,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: active ? theme.green : theme.border,
                  backgroundColor: active ? theme.green : "white",
                }}
              >
                <Icon
                  name={requestIcons[t]}
                  size={22}
                  color={active ? "white" : theme.green}
                />
                <Text
                  style={{
                    textAlign: "center",
                    fontSize: 14,
                    fontWeight: "600",
                    color: active ? "white" : theme.ink,
                  }}
                >
                  {t}
                </Text>
              </Touch>
            );
          })}
        </View>
        <Field
          label="Your message"
          value={message}
          onChange={(value) => {
            setMessage(value);
            setMissing(false);
          }}
          placeholder="Describe the problem in a few words"
          multiline
        />
        {missing && (
          <View accessibilityLiveRegion="polite">
            <Body style={{ color: "#B91C24" }}>Write a message first.</Body>
          </View>
        )}
        {/* Nobody at MedBloom can read these requests yet, so do not say that they are sent or answered. */}
        <Button
          title="Save request"
          icon="save-outline"
          onPress={() => {
            if (!message.trim()) setMissing(true);
            else if (dispatch({ type: "issue", subject: `${topic}: ${message.trim()}` }))
              setMessage("");
          }}
        />
        <Body muted style={{ textAlign: "center" }}>
          Saved in your care space. It is not sent to our team yet.
        </Body>
      </Card>
      {!!state.issues.length && <Section title="Your requests" />}
      {state.issues.map((i) => {
        const request = readRequest(i.subject);
        const details = times.get(i.id) ? `Saved ${times.get(i.id)}` : request.topic;
        return (
          <Card key={i.id} style={{ backgroundColor: "white", padding: 16 }}>
            <View style={styles.row}>
              <View style={styles.iconBox}>
                <Icon
                  name={
                    requestIcons[request.topic || ""] ||
                    "chatbubble-ellipses-outline"
                  }
                />
              </View>
              <View style={{ flex: 1 }}>
                <Title small>{request.message}</Title>
                {!!details && <Body muted>{details}</Body>}
              </View>
              <Chip title={i.resolved ? "Resolved" : "Open"} warn={!i.resolved} />
            </View>
            {state.session?.role === "Admin" && !i.resolved && (
              <Button
                title="Resolve issue"
                secondary
                onPress={() => dispatch({ type: "resolve", issueId: i.id })}
              />
            )}
          </Card>
        );
      })}
      <Touch label="Medical emergency? Call 112" onPress={() => router.push("/sos")}>
        <Card
          style={{
            backgroundColor: "#FFF0F2",
            borderColor: "#F7D9DE",
            padding: 16,
          }}
        >
          <View style={styles.row}>
            <View style={[styles.iconBox, { backgroundColor: "#FBE0E5" }]}>
              <Icon name="call-outline" color="#B91C24" />
            </View>
            <View style={{ flex: 1 }}>
              <Title small>Medical emergency?</Title>
              <Body muted>Call 112. Do not wait for a reply.</Body>
            </View>
            <Icon name="chevron-forward" size={18} color="#B91C24" />
          </View>
        </Card>
      </Touch>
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
