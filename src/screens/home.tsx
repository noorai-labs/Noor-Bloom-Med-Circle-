import { requireOptionalNativeModule } from "expo";
import { providers, providerFor } from "../provider-display";
import { DoctorHome } from "./doctor";
import { VisitCard } from "./care-list-card";
import React, { useCallback, useEffect, useState } from "react";
import { LinearGradient } from "expo-linear-gradient";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useClinic } from "../store";
import { BloomLogo } from "../branding";
import { AccountAvatar } from "../components/account-avatar";
import { cloudMode } from "../cloud-config";
import { useLoginAudience } from "../login-audience";
import { canRead, dayKey, formatDate, visibleVisits } from "../clinic";
import {
  Body,
  Button,
  Card,
  Empty,
  Hero,
  Icon,
  IconName,
  Screen,
  Section,
  styles,
  theme,
  Title,
  Touch,
} from "../components";
export default function HomeScreen() {
  const { state, cloud } = useClinic();
  const { audience } = useLoginAudience();
  const isDoctor =
    state.session?.role === "Doctor" ||
    (cloudMode && audience === "Doctor" && !!cloud?.doctorApproved);
  return isDoctor ? <DoctorHome /> : <GeneralHomeScreen />;
}
function GeneralHomeScreen() {
  const { state, ready, dispatch, notify } = useClinic();
  const role = state.session?.role || "Patient";
  const personal = ["Patient", "Family"].includes(role);
  const todayKey = dayKey();
  const visits = visibleVisits(state);
  const next = visits
    .filter(
      (v) =>
        !["Completed", "Cancelled"].includes(v.status) && v.date >= todayKey,
    )
    .sort((a, b) =>
      (a.date + " " + a.time).localeCompare(b.date + " " + b.time),
    )[0];
  const meds = state.medicines.filter((m) => m.active);
  const pendingMeds = meds
    .filter((m) => !m.logs[todayKey])
    .sort((a, b) => a.time.localeCompare(b.time));
  const pendingMed = pendingMeds[0];
  const taken = meds.filter((m) => m.logs[todayKey] === "Taken").length;
  const unread = state.activities.filter((n) => !n.read).length;
  const provider = providers.find((p) => p.id === state.session?.providerId);
  const greetingName =
    role === "Patient" && ready && canRead(state)
      ? state.profile.name
      : role === "Nurse"
        ? provider?.name
        : undefined;
  const firstName = greetingName?.trim().split(/\s+/)[0];
  const { scene } = useLocalSearchParams<{ scene?: string }>();
  const preview =
    __DEV__ &&
    Platform.OS === "web" &&
    (scene === "morning" ||
      scene === "afternoon" ||
      scene === "evening" ||
      scene === "night")
      ? scene
      : undefined;
  const [localPeriod, setPeriod] = useState(() => greetingPeriod(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      const now = new Date();
      setPeriod(greetingPeriod(now));
      timer = setTimeout(
        update,
        60_000 - now.getSeconds() * 1000 - now.getMilliseconds(),
      );
    }
    const now = new Date();
    timer = setTimeout(
      update,
      60_000 - now.getSeconds() * 1000 - now.getMilliseconds(),
    );
    return () => clearTimeout(timer);
  }, []);
  const period = preview ?? localPeriod;
  const cloudDrift = useGreetingCloud(Boolean(preview));
  const [greetingWidth, setGreetingWidth] = useState(0);
  const greeting = personal
    ? `Good ${period}${firstName ? ", " + firstName : ""}`
    : firstName
      ? `Welcome, ${firstName}`
      : "Care overview";
  return (
    <Screen noGuard>
      <View style={greetingStyles.toolbar}>
        <View style={[styles.row, { flex: 1, minWidth: 0 }]}>
          <BloomLogo size={38} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={greetingStyles.brandTitle}>MedBloom</Text>
            <Text style={greetingStyles.toolbarDate}>
              {new Date().toLocaleDateString(undefined, {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}
            </Text>
          </View>
        </View>
        <View style={styles.row}>
          <Touch
            label="Activity inbox"
            onPress={() => router.push("/inbox")}
            style={[greetingStyles.toolbarAction, greetingStyles.inbox]}
          >
            <Icon name="notifications-outline" color={theme.ink} />
            {unread > 0 && (
              <View
                style={{
                  width: 7,
                  height: 7,
                  backgroundColor: theme.red,
                  borderRadius: 4,
                  position: "absolute",
                  top: 9,
                  right: 9,
                }}
              />
            )}
          </Touch>
          {personal && (
            <Touch
              label="Emergency SOS"
              style={[greetingStyles.toolbarAction, greetingStyles.sos]}
              onPress={() => router.push("/sos")}
            >
              <Icon name="add-circle-outline" color="white" size={18} />
              <Text style={greetingStyles.sosLabel}>SOS</Text>
            </Touch>
          )}
        </View>
      </View>
      <View
        style={[greetingStyles.row, { backgroundColor: daylight[period].tint }]}
        onLayout={
          cloudDrift
            ? ({ nativeEvent }) => setGreetingWidth(nativeEvent.layout.width)
            : undefined
        }
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <View style={greetingStyles.skyGlow}>
            <LinearGradient
              colors={["#FFFFFF00", daylight[period].glow, "#FFFFFF00"]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill}
            />
          </View>
          <Image
            source={daylight[period].source}
            accessible={false}
            fadeDuration={0}
            resizeMode="stretch"
            style={{
              position: "absolute",
              width: "65%",
              maxWidth: 250,
              height: 74,
              bottom: 0,
              right: 0,
            }}
          />
          {cloudDrift &&
            greetingWidth > 0 &&
            greetingClouds.map(({ phase, top, width, opacity }) => {
              const cycle = Animated.modulo(Animated.add(cloudDrift, phase), 1);
              return (
                <Animated.View
                  key={phase}
                  accessible={false}
                  style={{
                    position: "absolute",
                    top,
                    right: 0,
                    width,
                    height: width * 0.45,
                    opacity: cycle.interpolate({
                      inputRange: [0, 0.18, 0.78, 1],
                      outputRange: [0, opacity, opacity, 0],
                    }),
                    transform: [
                      {
                        translateX: cycle.interpolate({
                          inputRange: [0, 1],
                          outputRange: [width, -greetingWidth],
                        }),
                      },
                    ],
                  }}
                >
                  <Image
                    source={cloudSprite}
                    resizeMode="contain"
                    fadeDuration={0}
                    accessible={false}
                    style={{ width: "100%", height: "100%" }}
                  />
                  <Image
                    source={cloudSprite}
                    resizeMode="contain"
                    fadeDuration={0}
                    accessible={false}
                    style={{
                      ...StyleSheet.absoluteFill,
                      width: "100%",
                      height: "100%",
                      tintColor: daylight[period].cloudTint,
                      opacity: 0.32,
                    }}
                  />
                </Animated.View>
              );
            })}
          <LinearGradient
            colors={[
              daylight[period].tint,
              daylight[period].tint,
              daylight[period].tint + "00",
            ]}
            locations={[0, 0.32, 0.68]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </View>
        <AccountAvatar
          compact
          size={40}
          onOpenProfile={() => router.push("/(tabs)/profile")}
        />
        <View
          accessible
          accessibilityRole="header"
          accessibilityLabel={greeting}
          style={greetingStyles.copy}
        >
          {personal && firstName ? (
            <>
              <Text style={greetingStyles.label}>Good {period}</Text>
              <Text style={greetingStyles.heading}>{firstName}</Text>
              <Text
                style={greetingStyles.greetingNote}
                accessibilityLabel="Glad you’re here."
              >
                Glad you’re here. {"☺︎"}
              </Text>
            </>
          ) : (
            <Text style={greetingStyles.heading}>{greeting}</Text>
          )}
        </View>
      </View>
      {!canRead(state) ? (
        <Empty
          title="A little consent goes a long way"
          body="Connect with a patient invite code or wait for the patient to enable family access."
          icon="lock-closed-outline"
          action="Family linking & consent"
          onPress={() => router.push("/family-consent")}
        />
      ) : (
        <>
          {personal ? (
            <>
              {!ready ? (
                <Card
                  style={{
                    backgroundColor: theme.green,
                    borderRadius: 24,
                    padding: 22,
                    gap: 12,
                  }}
                >
                  <View
                    style={{
                      width: 120,
                      height: 12,
                      borderRadius: 6,
                      backgroundColor: "rgba(255,255,255,0.22)",
                    }}
                  />
                  <View
                    style={{
                      width: "75%",
                      height: 24,
                      borderRadius: 8,
                      backgroundColor: "rgba(255,255,255,0.28)",
                    }}
                  />
                  <View
                    style={{
                      width: "90%",
                      height: 14,
                      borderRadius: 6,
                      backgroundColor: "rgba(255,255,255,0.18)",
                    }}
                  />
                  <View
                    style={{
                      width: 160,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: "rgba(255,255,255,0.3)",
                      marginTop: 4,
                    }}
                  />
                </Card>
              ) : next ? (
                (() => {
                  const isRequested = next.status === "Requested";
                  const isConfirmedVideo =
                    next.service === "Online Consultation" &&
                    ["Confirmed", "In Progress"].includes(next.status);
                  const doctorName = providerFor(next).name;
                  return (
                    <Hero
                      eyebrow={
                        isRequested
                          ? "AWAITING CONFIRMATION"
                          : isConfirmedVideo
                            ? "ONLINE CONSULTATION"
                            : "UPCOMING CONSULTATION"
                      }
                      title={doctorName}
                      body={
                        isRequested
                          ? `${next.service} requested for ${formatDate(next.date)} at ${next.time}. Awaiting confirmation from your care team.`
                          : `${next.service} scheduled for ${formatDate(next.date)} at ${next.time}. Prepare your medical questions and records.`
                      }
                      button={
                        isConfirmedVideo
                          ? "Join consultation"
                          : "Open appointment"
                      }
                      onPress={() =>
                        isConfirmedVideo
                          ? router.push({
                              pathname: "/consultation-call",
                              params: { visitId: next.id },
                            })
                          : router.push({
                              pathname: "/visit/[id]",
                              params: { id: next.id },
                            })
                      }
                    />
                  );
                })()
              ) : pendingMed ? (
                <Hero
                  eyebrow={
                    pendingMeds.length > 1
                      ? `DOSE DUE TODAY · ${pendingMeds.length} PENDING`
                      : "DOSE DUE TODAY"
                  }
                  title={`${pendingMed.name} (${pendingMed.dosage})`}
                  body={`Scheduled for ${pendingMed.time}. Tap below to mark this dose as taken.`}
                  button="Mark taken"
                  onPress={() => {
                    if (
                      dispatch({
                        type: "dose",
                        medicineId: pendingMed.id,
                        status: "Taken",
                      })
                    ) {
                      notify(`${pendingMed.name} marked as taken.`);
                    }
                  }}
                />
              ) : (
                <Hero
                  eyebrow="CARE THAT COMES TO YOU"
                  title={"Better care.\nRight at home."}
                  body="Find a doctor who listens. Get the support you need, where you feel most comfortable."
                  button="Find your doctor"
                  onPress={() =>
                    router.push({
                      pathname: "/discover",
                      params: { kind: "doctor" },
                    })
                  }
                />
              )}
              <Section title="What do you need today?" />
              <View style={styles.wrap}>
                {(
                  [
                    {
                      title: "Doctor visit",
                      sub: "Expert care",
                      icon: "medkit-outline",
                      color: theme.mint,
                      href: "doctor",
                    },
                    {
                      title: "Home nursing",
                      sub: "A helping hand",
                      icon: "heart-outline",
                      color: "#FFF0E6",
                      href: "nurse",
                    },
                    {
                      title: "Medicines",
                      sub: "Your daily routine",
                      icon: "medical-outline",
                      color: theme.lilac,
                      href: "medicines",
                    },
                    {
                      title: "Ask Bloom",
                      sub: "Care companion",
                      icon: "sparkles-outline",
                      color: theme.blue,
                      href: "assistant",
                    },
                  ] as {
                    title: string;
                    sub: string;
                    icon: IconName;
                    color: string;
                    href: string;
                  }[]
                ).map((a) => (
                  <View key={a.title} style={{ width: "48%", flexGrow: 1 }}>
                    <Touch
                      onPress={() =>
                        a.href === "doctor" || a.href === "nurse"
                          ? router.push({
                              pathname: "/discover",
                              params: { kind: a.href },
                            })
                          : a.href === "medicines"
                            ? router.push("/medicines")
                            : router.push("/(tabs)/assistant")
                      }
                    >
                      <Card style={{ padding: 18 }}>
                        <View
                          style={[styles.iconBox, { backgroundColor: a.color }]}
                        >
                          <Icon name={a.icon} />
                        </View>
                        <View>
                          <Title small>{a.title}</Title>
                          <Body muted>{a.sub}</Body>
                        </View>
                      </Card>
                    </Touch>
                  </View>
                ))}
              </View>
              <Section
                title="Your next care moment"
                action="See all"
                onPress={() => router.push("/(tabs)/appointments")}
              />
              {next ? (
                <VisitCard visit={next} />
              ) : (
                <Empty
                  title="No visits scheduled yet"
                  body="Find a verified physician or nurse and schedule your next home visit."
                  icon="calendar-outline"
                  action="Find a doctor"
                  onPress={() =>
                    router.push({
                      pathname: "/discover",
                      params: { kind: "doctor" },
                    })
                  }
                  secondaryAction="Explore care options"
                  onSecondaryPress={() => router.push("/discover")}
                />
              )}
              <Card>
                <View style={styles.row}>
                  <View
                    style={[styles.iconBox, { backgroundColor: theme.lilac }]}
                  >
                    <Icon name="medical-outline" color="#7C66B2" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Title small>Small steps, better days</Title>
                    <Body muted>
                      {taken} of {meds.length} medicines taken today
                    </Body>
                  </View>
                </View>
                <View
                  style={{
                    height: 7,
                    borderRadius: 5,
                    backgroundColor: theme.border,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      height: "100%",
                      width: ((meds.length ? (taken / meds.length) * 100 : 0) +
                        "%") as "100%",
                      backgroundColor: theme.green,
                      borderRadius: 5,
                    }}
                  />
                </View>
                <Button
                  title="Open my medicines"
                  secondary
                  onPress={() => router.push("/medicines")}
                />
              </Card>
              <Section
                title="Your health folder"
                action="View records"
                onPress={() => router.push("/(tabs)/records")}
              />
              {state.records.slice(0, 2).map((r) => (
                <Touch
                  key={r.id}
                  onPress={() =>
                    router.push({
                      pathname: "/record/[id]",
                      params: { id: r.id },
                    })
                  }
                >
                  <Card>
                    <View style={styles.row}>
                      <View
                        style={[
                          styles.iconBox,
                          { backgroundColor: theme.blue },
                        ]}
                      >
                        <Icon name="document-text-outline" color="#557EB9" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Title small>{r.name}</Title>
                        <Body muted>
                          {r.category} · {formatDate(r.date)}
                        </Body>
                      </View>
                      <Icon name="chevron-forward" size={16} />
                    </View>
                  </Card>
                </Touch>
              ))}
            </>
          ) : role === "Admin" ? (
            <>
              <Hero
                eyebrow="PLATFORM OVERVIEW"
                title="Care, working together."
                body="Manage the local demo’s professionals, appointments and support requests."
              />
              <View style={styles.wrap}>
                {[
                  ["Visits", state.visits.length],
                  [
                    "Completed",
                    state.visits.filter((v) => v.status === "Completed").length,
                  ],
                  ["Professionals", state.approved.length],
                  [
                    "Open issues",
                    state.issues.filter((i) => !i.resolved).length,
                  ],
                ].map(([label, value]) => (
                  <View
                    key={String(label)}
                    style={[styles.stat, { minWidth: "45%" }]}
                  >
                    <Body muted>{label}</Body>
                    <Title>{value}</Title>
                  </View>
                ))}
              </View>
              <Button
                title="Manage professionals"
                onPress={() => router.push("/admin")}
              />
              <Section title="Recent care requests" />
              {visits.slice(-4).map((v) => (
                <VisitCard key={v.id} visit={v} />
              ))}
            </>
          ) : (
            <>
              <Hero
                eyebrow={
                  role === "Doctor"
                    ? "PREPARED FOR EVERY VISIT"
                    : "COMPASSION IN EVERY TASK"
                }
                title={
                  role === "Doctor"
                    ? "Your patients.\nYour care, connected."
                    : "A thoughtful visit\nstarts with you."
                }
                body={
                  role === "Doctor"
                    ? "Review records, complete your consultation and send a care plan in one place."
                    : "Accept a care request, work through the checklist and share a visit summary."
                }
                button="Open my visits"
                onPress={() => router.push("/(tabs)/appointments")}
              />
              <View style={[styles.row, { flexWrap: "wrap" }]}>
                {[
                  [
                    "Upcoming",
                    visits.filter((v) =>
                      ["Confirmed", "Requested"].includes(v.status),
                    ).length,
                  ],
                  [
                    "In progress",
                    visits.filter((v) => v.status === "In Progress").length,
                  ],
                  [
                    "Completed",
                    visits.filter((v) => v.status === "Completed").length,
                  ],
                ].map(([label, value]) => (
                  <View key={String(label)} style={styles.stat}>
                    <Body muted>{label}</Body>
                    <Title>{value}</Title>
                  </View>
                ))}
              </View>
              <Section title="Your care queue" />
              {visits
                .filter((v) => !["Completed", "Cancelled"].includes(v.status))
                .map((v) => (
                  <VisitCard key={v.id} visit={v} />
                ))}
              {!visits.some(
                (v) => !["Completed", "Cancelled"].includes(v.status),
              ) && (
                <Empty
                  title="A calm moment"
                  body="New patient bookings for this professional will appear here."
                  icon="calendar-outline"
                />
              )}
            </>
          )}
        </>
      )}
      <Body muted>
        {state.session?.identifier.startsWith("user_")
          ? "Private cloud care space"
          : "Local functional demo · All care data is fictional."}
      </Body>
    </Screen>
  );
}

const cloudSprite = require("../../assets/home-cloud.webp");

const greetingClouds = [
  { phase: 0.12, top: 7, width: 45, opacity: 0.72 },
  { phase: 0.29, top: 21, width: 55, opacity: 0.58 },
  { phase: 0.68, top: 10, width: 36, opacity: 0.52 },
] as const;

function useGreetingCloud(preview: boolean) {
  const [progress] = useState(() => new Animated.Value(0));
  const [hasMemory] = useState(() => {
    const memory =
      Platform.OS === "web"
        ? (typeof navigator === "undefined"
            ? 0
            : ((navigator as Navigator & { deviceMemory?: number })
                .deviceMemory ?? 0)) * 1_000_000_000
        : (requireOptionalNativeModule<{ totalMemory: number | null }>(
            "ExpoDevice",
          )?.totalMemory ?? 0);
    return memory >= 8_000_000_000;
  });
  const eligible = preview || hasMemory;
  useFocusEffect(
    useCallback(() => {
      if (!eligible) return;
      let active = true;
      let preferenceChanged = false;
      progress.setValue(0);
      const drift = Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: 13000,
          easing: Easing.linear,
          useNativeDriver: Platform.OS !== "web",
          isInteraction: false,
        }),
      );
      let reducedMotion = true;
      let running = false;
      const sync = () => {
        const shouldRun =
          active && !reducedMotion && AppState.currentState === "active";
        if (shouldRun === running) return;
        running = shouldRun;
        if (running) drift.start();
        else {
          drift.stop();
          drift.reset();
        }
      };
      const appState = AppState.addEventListener("change", sync);
      const subscription = AccessibilityInfo.addEventListener(
        "reduceMotionChanged",
        (reduced) => {
          preferenceChanged = true;
          reducedMotion = reduced;
          sync();
        },
      );
      void AccessibilityInfo.isReduceMotionEnabled()
        .then((reduced) => {
          if (!active || preferenceChanged) return;
          reducedMotion = reduced;
          sync();
        })
        .catch(() => {});
      return () => {
        active = false;
        appState.remove();
        subscription.remove();
        sync();
      };
    }, [eligible, progress]),
  );
  return eligible ? progress : null;
}

function greetingPeriod(now: Date): keyof typeof daylight {
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (minutes < 6 * 60 + 30 || minutes >= 18 * 60 + 40) return "night";
  if (minutes < 12 * 60) return "morning";
  if (minutes < 16 * 60 + 30) return "afternoon";
  return "evening";
}

const daylight = {
  morning: {
    tint: "#E9F4E9",
    glow: "#FFE9AACC",
    cloudTint: "#B8DAC7",
    source: require("../../assets/home-horizon-morning.webp"),
  },
  afternoon: {
    tint: "#F4F3DE",
    glow: "#FFF5BDE0",
    cloudTint: "#FFF5D7",
    source: require("../../assets/home-horizon-afternoon.webp"),
  },
  evening: {
    tint: "#FBE9DF",
    glow: "#FFCF90CC",
    cloudTint: "#F4B499",
    source: require("../../assets/home-horizon-evening.webp"),
  },
  night: {
    tint: "#E9ECFA",
    glow: "#F8FAFFE0",
    cloudTint: "#9AABDC",
    source: require("../../assets/home-horizon-night.webp"),
  },
} as const;

const greetingStyles = StyleSheet.create({
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginHorizontal: -20,
    paddingHorizontal: 20,
    paddingBottom: 9,
    borderBottomWidth: 1,
    borderBottomColor: "#C6D1CC",
  },
  toolbarAction: {
    minWidth: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  brandTitle: { color: theme.ink, fontWeight: "700", fontSize: 17 },
  greetingNote: {
    color: "#435C58",
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  toolbarDate: {
    color: theme.muted,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  inbox: {
    borderRadius: 13,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: "white",
  },
  sos: {
    minWidth: 76,
    paddingHorizontal: 12,
    flexDirection: "row",
    gap: 6,
    borderRadius: 22,
    backgroundColor: "#B91C24",
  },
  sosLabel: { color: "white", fontSize: 14, fontWeight: "700" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 9,
    minHeight: 74,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 17,
    overflow: "hidden",
  },
  sosIcon: {
    width: 22,
    height: 22,
    borderRadius: 7,
    backgroundColor: "#A62F42",
    alignItems: "center",
    justifyContent: "center",
  },
  skyGlow: {
    position: "absolute",
    right: "5%",
    top: 3,
    width: "32%",
    maxWidth: 112,
    height: 56,
    borderRadius: 30,
  },
  copy: { flex: 1, minWidth: 0, justifyContent: "center", gap: 2 },
  label: {
    color: "#526775",
    fontWeight: "500",
    fontSize: 13,
    lineHeight: 16,
  },
  heading: {
    color: theme.ink,
    fontWeight: "700",
    fontSize: 22,
    lineHeight: 25,
    letterSpacing: -0.65,
  },
});
