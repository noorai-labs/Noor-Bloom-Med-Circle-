import { calendarEvent } from "../appointment-calendar";
import { useCareClock } from "../use-care-clock";
import { GoogleCalendar } from "../components/google-calendar";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { cloudMode } from "../cloud-config";
import type { AvailabilityDay } from "../cloud-api";
import {
  cacheCloudProviders,
  doctors,
  findProvider,
  nurses,
  providerFor,
  toDisplayProvider,
  type DisplayProvider,
} from "../provider-display";
import { DoctorAppointments } from "./doctor";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, AppState, Easing, Image, Platform, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { createURL } from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import { useClinic } from "../store";
import {
  canMoveStarted,
  formatDate,
  hasSavedConsultation,
  nextDays,
  nursing,
  nursingVisit,
  terminal,
  upcomingVisit,
  doseCount,
  visitStart,
  times,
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
  Icon,
  Label,
  Screen,
  Skeleton,
  styles,
  theme,
  Title,
  Touch,
  useReducedMotion,
} from "../components";
import { CareListSkeleton, ProviderCard, VisitCard } from "./care-list-card";
import { MissedConsultation } from "./missed-consultation";
import { consultationStatus, expectedButton, joinable, joinAllowed } from "./consultation-status";
import { useCallState, usePeerName } from "./use-call-state";
import { CheckingStatus, StartNow } from "./start-now";
import { ProviderLocation } from "./provider-location";
import { FrequencyPicker } from "../components/frequency-picker";
import { draftNote, editNote, saveNote } from "../note-draft";
import { SegmentedControl } from "../components/segmented-control";

export function DiscoverScreen() {
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  const { state, ready, cloud } = useClinic();
  const authKey =
    ready && state.session?.identifier ? state.session.identifier : "";
  const [mode, setMode] = useState(
    kind === "nurse" ? "Home nursing" : "Doctors",
  );
  const [search, setSearch] = useState("");
  const [specialty, setSpecialty] = useState("All");
  const [language, setLanguage] = useState("All");
  const [consultMode, setConsultMode] = useState("All");
  const [cloudList, setCloudList] = useState<DisplayProvider[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reloadTicket, setReloadTicket] = useState(0);

  const specialties =
    mode === "Doctors"
      ? ["All", "General Medicine", "Cardiology", "Pediatrics", "Diabetology", "Geriatrics"]
      : ["All", "Nursing Care", "Palliative Care", "Post-operative Care", "Elder Support"];

  const cloudRef = useRef(cloud);
  useEffect(() => {
    cloudRef.current = cloud;
  }, [cloud]);
  const hasCloud = !!cloud;

  const loadAllCloudProviders = useCallback(
    async (signal?: { active: boolean }) => {
      const currentCloud = cloudRef.current;
      if (!cloudMode || !currentCloud) return [];
      const baseQuery = {
        kind: (mode === "Doctors" ? "Doctor" : "Nurse") as "Doctor" | "Nurse",
        specialty: specialty === "All" ? undefined : specialty,
        language: language === "All" ? undefined : language,
        mode: (consultMode === "Home Visit"
          ? "in-person"
          : consultMode === "Online Consultation"
            ? "video"
            : "all") as "in-person" | "video" | "all",
        limit: 50,
      };
      const all: Parameters<typeof cacheCloudProviders>[0] = [];
      let offset = 0;
      for (let page = 0; page < 20; page++) {
        const response = await currentCloud.providers({ ...baseQuery, offset });
        if (signal && !signal.active) return all;
        all.push(...response.providers);
        if (!response.pagination?.hasMore || response.providers.length === 0) {
          break;
        }
        offset += response.providers.length;
      }
      return all;
    },
    [mode, specialty, language, consultMode],
  );

  const fetchProviders = useCallback(async () => {
    if (!cloudMode || !hasCloud) return;
    setLoading(true);
    setLoadError("");
    try {
      const providersList = await loadAllCloudProviders();
      setCloudList(cacheCloudProviders(providersList));
    } catch (e) {
      setCloudList([]);
      setLoadError(
        e instanceof Error
          ? e.message
          : "Couldn't load care professionals. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [hasCloud, loadAllCloudProviders]);

  useEffect(() => {
    if (!cloudMode || !hasCloud || !authKey) return;
    const signal = { active: true };
    void (async () => {
      await Promise.resolve();
      if (!signal.active) return;
      setLoading(true);
      setLoadError("");
      try {
        const providersList = await loadAllCloudProviders(signal);
        if (!signal.active) return;
        setCloudList(cacheCloudProviders(providersList));
      } catch (e) {
        if (!signal.active) return;
        setCloudList([]);
        setLoadError(
          e instanceof Error
            ? e.message
            : "Couldn't load care professionals. Please try again.",
        );
      } finally {
        if (signal.active) setLoading(false);
      }
    })();
    return () => {
      signal.active = false;
    };
  }, [authKey, hasCloud, loadAllCloudProviders, reloadTicket]);

  const rawList: DisplayProvider[] = cloudMode
    ? cloudList
    : mode === "Doctors"
      ? doctors
      : nurses;

  const list = rawList.filter((p) => {
    const isApproved = cloudMode
      ? p.verified !== false
      : state.approved.includes(p.id);
    const matchesSpecialty =
      specialty === "All" ||
      p.specialty.toLowerCase().includes(specialty.toLowerCase());
    const matchesSearch = (p.name + " " + p.specialty + " " + p.skills)
      .toLowerCase()
      .includes(search.toLowerCase());

    const providerLanguages = p.languages?.length
      ? p.languages
      : ["English", "Hindi", "Kannada", "Tamil"];
    const matchesLanguage =
      language === "All" ||
      providerLanguages.some((l) => l.toLowerCase() === language.toLowerCase());

    const matchesConsultMode =
      consultMode === "All" ||
      (p.modes?.length
        ? consultMode === "Home Visit"
          ? p.modes.includes("in-person")
          : p.modes.includes("video")
        : (consultMode === "Home Visit" &&
            !p.specialty.includes("Telehealth Only")) ||
          (consultMode === "Online Consultation" && !nursing(p.id)));

    return (
      isApproved &&
      matchesSpecialty &&
      matchesSearch &&
      matchesLanguage &&
      matchesConsultMode
    );
  });

  return (
    <Screen
      title="Find your kind of care"
      subtitle="Browse verified doctors and home nursing."
      back
      allowed={["Patient", "Family"]}
    >
      <SegmentedControl
        filters={["Doctors", "Home nursing"]}
        filter={mode}
        setFilter={(value) => {
          setMode(value);
          setSpecialty("All");
        }}
      />
      <Card style={{ backgroundColor: "white", gap: 14, padding: 14 }}>
        <Field
          label="Search professionals"
          value={search}
          onChange={setSearch}
          placeholder="Name, specialty or care skill"
        />

        <View style={{ gap: 8 }}>
          <Label>SPECIALTY</Label>
          <Chips values={specialties} value={specialty} onChange={setSpecialty} />
        </View>

        <View style={{ gap: 8 }}>
          <Label>SPOKEN LANGUAGE</Label>
          <Chips
            values={["All", "English", "Hindi", "Kannada", "Tamil"]}
            value={language}
            onChange={setLanguage}
          />
        </View>

        <View style={{ gap: 8 }}>
          <Label>CONSULTATION MODE</Label>
          <Chips
            values={["All", "Home Visit", "Online Consultation"]}
            value={consultMode}
            onChange={setConsultMode}
          />
        </View>
      </Card>

      {loading && (
        <View style={{ gap: 12 }}>
          {[0, 1, 2].map((idx) => (
            <CareListSkeleton key={idx} />
          ))}
        </View>
      )}

      {!loading && !!loadError && (
        <Empty
          title="Couldn't load care professionals"
          body={loadError}
          icon="cloud-offline-outline"
          action="Retry"
          onPress={() => {
            setReloadTicket((t) => t + 1);
            void fetchProviders();
          }}
        />
      )}

      {!loading && !loadError && list.length > 0 && (
        <View style={{ gap: 12 }}>
          <Text
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            style={{ fontSize: 16, lineHeight: 22, fontWeight: "700", color: theme.ink }}
          >
            {list.length} verified {list.length === 1 ? "professional" : "professionals"}
          </Text>
          {list.map((provider) => (
            <ProviderCard key={provider.id} provider={provider} />
          ))}
        </View>
      )}

      {!loading && !loadError && list.length === 0 && (
        <Empty
          title={
            mode === "Doctors"
              ? "No matching doctors"
              : "No matching home nurses"
          }
          body="No care professionals matched your search criteria. Clear filters or try another specialty, language, or mode."
          icon="search-outline"
          action={
            search ||
            specialty !== "All" ||
            language !== "All" ||
            consultMode !== "All"
              ? "Clear filters"
              : undefined
          }
          onPress={() => {
            setSearch("");
            setSpecialty("All");
            setLanguage("All");
            setConsultMode("All");
          }}
        />
      )}
    </Screen>
  );
}
export function ProfessionalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useClinic();
  return <ProfessionalDetails key={JSON.stringify([id, state.session?.identifier])} id={id} />;
}

function ProfessionalDetails({ id }: { id?: string }) {
  const { cloud, notify, state } = useClinic();
  const cloudRef = useRef(cloud);
  const account = state.session?.identifier;
  const hasCloud = !!cloud;
  const [provider, setProvider] = useState(() => findProvider(id));
  const [loading, setLoading] = useState(cloudMode && !!id && !provider);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const [favorite, setFavorite] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const favoriteVersion = useRef(0);
  const favoriteKey = `bloom-med:favorite:${encodeURIComponent(account ?? "")}:${encodeURIComponent(id ?? "")}`;

  useEffect(() => {
    cloudRef.current = cloud;
  }, [cloud]);

  useEffect(() => {
    if (!id || !account || (cloudMode && !hasCloud)) return;
    let active = true;
    const api = cloudRef.current;
    if (api) {
      void api.providerDetails(id).then(
        (result) => {
          if (!active) return;
          setProvider(toDisplayProvider(result));
          setLoadError("");
          setLoading(false);
        },
        (error: unknown) => {
          if (!active) return;
          setLoadError(
            error instanceof Error
              ? error.message
              : "Couldn't load this profile.",
          );
          setLoading(false);
        },
      );
    }
    const version = favoriteVersion.current;
    const favoriteStatus = api
      ? api.providerFavorite(id)
      : AsyncStorage.getItem(favoriteKey).then((value) => value === "saved");
    void favoriteStatus.then(
      (saved) => {
        if (active && version === favoriteVersion.current) setFavorite(saved);
      },
      () => {
        if (active && version === favoriteVersion.current) setFavorite(null);
      },
    );
    return () => {
      active = false;
    };
  }, [account, favoriteKey, hasCloud, id, reload]);

  async function toggleFavorite() {
    if (!id || savingRef.current) return;
    savingRef.current = true;
    favoriteVersion.current += 1;
    setSaving(true);
    try {
      if (cloud) {
        const current = favorite ?? (await cloud.providerFavorite(id));
        setFavorite(await cloud.providerFavorite(id, !current));
      } else if (!cloudMode) {
        const current =
          favorite ?? (await AsyncStorage.getItem(favoriteKey)) === "saved";
        const saved = !current;
        if (saved) await AsyncStorage.setItem(favoriteKey, "saved");
        else await AsyncStorage.removeItem(favoriteKey);
        setFavorite(saved);
      } else {
        throw new Error("Sign in to save a provider.");
      }
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : "Couldn't update favorites. Try again.",
        "error",
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function shareProfile() {
    if (!provider) return;
    const path = `/professional/${encodeURIComponent(provider.id)}`;
    const webOrigin = process.env.EXPO_PUBLIC_WEB_URL?.replace(/\/$/, "");
    const url =
      Platform.OS === "web"
        ? new URL(path, window.location.origin).href
        : webOrigin
          ? webOrigin + path
          : createURL(path);
    const title = `${provider.name} on MedBloom`;
    try {
      if (Platform.OS === "web") {
        if (navigator.share) await navigator.share({ title, url });
        else {
          await navigator.clipboard.writeText(url);
          notify("Profile link copied.");
        }
      } else {
        await Share.share({ title, message: `${title}\n${url}` });
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        notify("Couldn't share the profile. Try again.", "error");
      }
    }
  }

  const p = provider;
  if (!p || loadError) {
    return (
      <Screen back title="Care professional" allowed={["Patient", "Family"]}>
        {loading ? (
          <Skeleton width="100%" height={220} borderRadius={24} />
        ) : (
          <Empty
            title={
              loadError ? "Couldn't open this profile" : "Profile not found"
            }
            body={loadError || "Choose a professional from Find care."}
            icon="person-outline"
            action={loadError ? "Retry" : "Find care"}
            onPress={() => {
              if (!loadError) {
                router.replace("/discover");
                return;
              }
              setLoadError("");
              setLoading(true);
              setReload((value) => value + 1);
            }}
          />
        )}
      </Screen>
    );
  }

  const verified = p.verified || state.approved.includes(p.id);
  const photoUrl = p.publicPhotoUrl !== failedPhoto ? p.publicPhotoUrl : undefined;
  const showDemoPortrait =
    __DEV__ && !photoUrl && p.id === "user_3N0grhPpzP5Zvc9IAP62AT5w3Ar";
  const samplePortrait = "https://www.flickeringmyth.com/wp-content/uploads/2024/05/doom-1-1.jpg";
  const portraitUrl =
    photoUrl ?? (showDemoPortrait && failedPhoto !== samplePortrait ? samplePortrait : undefined);
  const profileImage = showDemoPortrait
    ? require("../../assets/doctor-preview.webp")
    : require("../../assets/wellness-routine.png");
  const experience = p.experienceYears ?? (p.experience > 0 ? p.experience : undefined);
  const rating = p.reportedRating ?? (Number(p.rating) > 0 ? Number(p.rating) : undefined);
  const credentials = [
    ...(p.patientsSeen !== undefined
      ? [{ label: "Patients seen", value: p.patientsSeen.toLocaleString() }]
      : []),
    ...(experience !== undefined
      ? [{ label: "Experience", value: `${experience} years` }]
      : []),
    ...(rating !== undefined
      ? [{ label: "Rating", value: `★ ${rating} / 5` }]
      : []),
  ];
  const reported = p.patientsSeen !== undefined || p.experienceYears !== undefined || p.reportedRating !== undefined;

  return (
    <Screen
      allowed={["Patient", "Family"]}
      fullBleed
      footer={
        <View style={[styles.row, { gap: 12, flexWrap: "wrap" }]}>
          <View style={{ flex: 1, minWidth: 100 }}>
            <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 17, fontWeight: "600" }}>
              Consultation fee
            </Text>
            <Text style={{ color: theme.green, fontSize: 19, lineHeight: 24, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
              {p.fee > 0 ? `₹${p.fee}` : "On booking"}
            </Text>
          </View>
          <View style={{ flex: 2, minWidth: 165 }}>
            <Button
              title="Book appointment"
              disabled={!verified}
              onPress={() =>
                router.push({
                  pathname: "/booking",
                  params: { providerId: p.id },
                })
              }
            />
          </View>
        </View>
      }
    >
      <View
        style={{ overflow: "hidden" }}
      >
        <View
          style={{
            aspectRatio: 1.18,
            minHeight: 252,
            maxHeight: 420,
            backgroundColor: "#D8E9E0",
            overflow: "hidden",
          }}
        >
          <Image
            source={portraitUrl ? { uri: portraitUrl } : profileImage}
            accessibilityLabel={
              showDemoPortrait ? "Sample doctor portrait" : photoUrl ? `Portrait of ${p.name}` : undefined
            }
            accessible={!!photoUrl || showDemoPortrait}
            resizeMode="cover"
            style={[StyleSheet.absoluteFill, { width: "100%", height: "100%" }]}
            onError={portraitUrl ? () => setFailedPhoto(portraitUrl) : undefined}
          />
          <LinearGradient
            colors={["rgba(8,29,25,0.64)", "rgba(8,29,25,0)"]}
            style={{ position: "absolute", top: 0, left: 0, right: 0, height: 98 }}
          />
          <LinearGradient
            pointerEvents="none"
            colors={["rgba(63,41,23,0)", "rgba(46,28,16,0.68)"]}
            style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: "62%" }}
          />
          <View style={[styles.row, { justifyContent: "space-between", padding: 14 }]}>
            <Touch
              label="Go back"
              onPress={() =>
                router.canGoBack() ? router.back() : router.replace("/discover")
              }
              style={professionalActionStyle}
            >
              <Icon name="arrow-back" color="white" size={20} />
            </Touch>
            <View style={[styles.row, { gap: 8 }]}>
              <Touch
                label={favorite ? "Remove from favorites" : "Add to favorites"}
                selected={favorite ?? false}
                disabled={saving || !account || (cloudMode && !cloud)}
                onPress={() => void toggleFavorite()}
                style={professionalActionStyle}
              >
                <Icon
                  name={favorite ? "heart" : "heart-outline"}
                  color={favorite ? "#FFD5D5" : "white"}
                  size={20}
                />
              </Touch>
              <Touch
                label="Share profile"
                onPress={() => void shareProfile()}
                style={professionalActionStyle}
              >
                <Icon name="share-social-outline" color="white" size={20} />
              </Touch>
            </View>
          </View>
        </View>
        <View
          style={{
            marginTop: -18,
            borderRadius: 32,
            backgroundColor: "white",
            paddingHorizontal: 20,
            paddingVertical: 18,
            gap: 14,
          }}
        >
          <View style={{ gap: 4 }}>
            <Title style={{ fontSize: 30, lineHeight: 36, letterSpacing: -0.7 }}>
              {p.name}
            </Title>
            <Body muted style={{ fontSize: 14, lineHeight: 20, fontWeight: "500" }}>
              {p.specialty}
              {p.authority ? ` · ${p.authority}` : ""}
            </Body>
          </View>
          {(verified || showDemoPortrait) && (
            <View style={[styles.row, { gap: 8, flexWrap: "wrap" }]}>
              {verified && <Chip title="Verified" />}
              {showDemoPortrait && <Chip title="Sample photo" />}
            </View>
          )}
          {credentials.length > 0 && (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                borderTopWidth: 1,
                borderBottomWidth: 1,
                borderColor: theme.border,
                paddingVertical: 12,
                rowGap: 8,
              }}
            >
              {credentials.map(({ label, value }, index) => (
                <View
                  key={label}
                  style={{
                    flex: 1,
                    minWidth: 84,
                    gap: 4,
                    alignItems: "center",
                    paddingHorizontal: 6,
                    borderLeftWidth: index ? 1 : 0,
                    borderColor: theme.border,
                  }}
                >
                  <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 16, fontWeight: "600", textAlign: "center" }}>
                    {label}
                  </Text>
                  <Text style={{ color: theme.ink, fontSize: 17, lineHeight: 22, fontWeight: "700", fontVariant: ["tabular-nums"], textAlign: "center" }}>
                    {value}
                  </Text>
                </View>
              ))}
            </View>
          )}
          {reported && (
            <Body muted style={{ fontSize: 12, lineHeight: 17, marginTop: -6 }}>
              Provider-reported statistics
            </Body>
          )}
          <View style={{ gap: 6 }}>
            <Title small style={{ fontSize: 17, lineHeight: 23 }}>About</Title>
            <Body style={{ fontSize: 15, lineHeight: 23 }}>{p.about}</Body>
          </View>
          {!!p.languages?.length && (
            <Body muted>{p.languages.join(" · ")}</Body>
          )}
          {!!p.modes?.length && (
            <Body muted>
              {p.modes
                .map((mode) =>
                  mode === "video" ? "Video consultation" : "Home visit",
                )
                .join(" · ")}
            </Body>
          )}
        </View>
      </View>
      <View style={{ paddingHorizontal: 18, paddingTop: 12 }}>
        <ProviderLocation location={p.clinicLocation} />
      </View>
    </Screen>
  );
}

const professionalActionStyle = {
  width: 44,
  height: 44,
  borderRadius: 22,
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: "rgba(255,255,255,0.18)",
} as const;

function to24Hour(slot: string): string {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(slot);
  if (!m) return "";
  let hour = Number(m[1]);
  if (m[3] === "PM" && hour < 12) hour += 12;
  if (m[3] === "AM" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${m[2]}`;
}

const WEEKDAY_KEYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function DateTime({
  providerId,
  date,
  setDate,
  time,
  setTime,
  ignoreId,
  onLoadingChange,
}: {
  providerId: string;
  date: string;
  setDate: (d: string) => void;
  time: string;
  setTime: (t: string) => void;
  ignoreId?: string;
  onLoadingChange?: (loading: boolean) => void;
}) {
  const { state, ready, cloud } = useClinic();
  const authKey =
    ready && state.session?.identifier ? state.session.identifier : "";
  const cloudRef = useRef(cloud);
  useEffect(() => {
    cloudRef.current = cloud;
  }, [cloud]);
  const hasCloud = !!cloud;
  const onLoadingChangeRef = useRef(onLoadingChange);
  useEffect(() => {
    onLoadingChangeRef.current = onLoadingChange;
  }, [onLoadingChange]);
  const isStaticProvider =
    doctors.some((p) => p.id === providerId) ||
    nurses.some((p) => p.id === providerId);
  const [providerSchedule, setProviderSchedule] = useState<
    AvailabilityDay[] | null
  >(null);
  const [scheduleError, setScheduleError] = useState(false);
  const [scheduleLoading, setScheduleLoading] = useState(
    cloudMode && hasCloud && !!authKey && !!providerId && !isStaticProvider,
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      const currentCloud = cloudRef.current;
      if (!cloudMode || !currentCloud || !authKey || !providerId || isStaticProvider) {
        setScheduleError(false);
        setScheduleLoading(false);
        onLoadingChangeRef.current?.(false);
        return;
      }
      setScheduleError(false);
      setScheduleLoading(true);
      onLoadingChangeRef.current?.(true);
      try {
        const res = await currentCloud.availability.get(providerId);
        if (active) setProviderSchedule(res.schedule);
      } catch {
        if (active) {
          setProviderSchedule(null);
          setScheduleError(true);
        }
      } finally {
        if (active) {
          setScheduleLoading(false);
          onLoadingChangeRef.current?.(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [authKey, hasCloud, isStaticProvider, providerId]);

  const weekdayKey = WEEKDAY_KEYS[new Date(date + "T12:00:00").getDay()];
  const dayRule =
    providerSchedule && providerSchedule.length > 0
      ? providerSchedule.find((d) => d.day === weekdayKey)
      : undefined;

  const availableTimes =
    !cloudMode || isStaticProvider
      ? times
      : scheduleError || !providerSchedule || providerSchedule.length === 0
        ? []
        : !dayRule || !dayRule.enabled
          ? []
          : times.filter((slot) => {
              const hhmm = to24Hour(slot);
              return hhmm >= dayRule.startTime && hhmm < dayRule.endTime;
            });

  const timeStillValid = !time || availableTimes.includes(time);

  useEffect(() => {
    if (!scheduleLoading && !timeStillValid) {
      setTime("");
    }
  }, [scheduleLoading, setTime, timeStillValid]);

  return (
    <>
      <Label>CHOOSE A DAY</Label>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 9, paddingVertical: 4 }}
      >
        {nextDays().map((d) => {
          const obj = new Date(d + "T12:00:00");
          return (
            <Touch
              key={d}
              label={formatDate(d)}
              selected={date === d}
              onPress={() => {
                setDate(d);
                setTime("");
              }}
              style={{
                width: 66,
                borderRadius: 17,
                paddingVertical: 14,
                alignItems: "center",
                gap: 7,
                backgroundColor: date === d ? theme.green : "white",
                borderWidth: 1,
                borderColor: date === d ? theme.green : theme.border,
              }}
            >
              <Text
                style={{
                  color: date === d ? "#CDEFE5" : theme.muted,
                  fontSize: 11,
                }}
              >
                {obj.toLocaleDateString("en-IN", { weekday: "short" })}
              </Text>
              <Text
                style={{
                  fontSize: 20,
                  fontWeight: "700",
                  color: date === d ? "white" : theme.ink,
                }}
              >
                {obj.getDate()}
              </Text>
              <Text
                style={{
                  color: date === d ? "#CDEFE5" : theme.muted,
                  fontSize: 10,
                }}
              >
                {obj.toLocaleDateString("en-IN", { month: "short" })}
              </Text>
            </Touch>
          );
        })}
      </ScrollView>
      <Label>CHOOSE A TIME</Label>
      {scheduleLoading ? (
        <Body muted>Loading available times…</Body>
      ) : availableTimes.length === 0 ? (
        <Body muted>
          {scheduleError
            ? "Could not load doctor's availability. Please try again later."
            : "Doctor is not available on this day. Please select another day."}
        </Body>
      ) : (
        <View style={styles.wrap}>
          {availableTimes.map((t) => {
            const busy = state.visits.some(
              (v) =>
                v.id !== ignoreId &&
                v.providerId === providerId &&
                v.date === date &&
                v.time === t &&
                !terminal(v),
            );
            const selected = !busy && time === t;
            return (
              <Touch
                key={t}
                disabled={busy}
                label={t + (busy ? " · Booked" : "")}
                selected={selected}
                onPress={() => setTime(t)}
                style={[
                  styles.chip,
                  {
                    minHeight: 44,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: busy ? theme.border : selected ? theme.green : "#75B7AA",
                    backgroundColor: selected ? theme.green : "transparent",
                  },
                ]}
              >
                <Text
                  style={{
                    color: busy ? theme.muted : selected ? "white" : theme.green,
                    fontWeight: selected ? "700" : "600",
                    fontVariant: ["tabular-nums"],
                    fontSize: 12,
                  }}
                >
                  {t}
                  {busy ? " · Booked" : ""}
                </Text>
              </Touch>
            );
          })}
        </View>
      )}
    </>
  );
}
export function BookingScreen() {
  const params = useLocalSearchParams<{ providerId: string; date?: string; time?: string }>();
  const { state, cloud, dispatch, notify } = useClinic();
  const p = findProvider(params.providerId);
  const isNurse = p?.kind === "Nurse" || nursing(params.providerId || "");
  const hasPendingWithProvider = state.visits.some(
    (v) => v.providerId === params.providerId && v.status === "Requested",
  );
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  const [confirmationDelayed, setConfirmationDelayed] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [confirmedVisit, setConfirmedVisit] = useState<
    (typeof state.visits)[number] | null
  >(null);
  const preSubmitIdsRef = useRef<Set<string>>(new Set());
  const submittedSlotRef = useRef<{
    providerId: string;
    date: string;
    time: string;
  } | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [service, setService] = useState(
    isNurse ? "Home nursing" : "Home Visit",
  );
  const [frequency, setFrequency] = useState("One visit");
  const [date, setDate] = useState(
    nextDays().includes(params.date || "") ? params.date! : nextDays()[0],
  );
  const [time, setTime] = useState(() => params.time ?? "");
  const [address, setAddress] = useState(state.profile.address);
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (!awaitingConfirm) return;
    const timer = setTimeout(() => setConfirmationDelayed(true), 12_000);
    return () => clearTimeout(timer);
  }, [awaitingConfirm]);

  useEffect(() => {
    if (!awaitingConfirm) return;
    const target = submittedSlotRef.current;
    if (!target) return;
    const matched = state.visits.find(
      (visit) =>
        !preSubmitIdsRef.current.has(visit.id) &&
        visit.providerId === target.providerId &&
        visit.date === target.date &&
        visit.time === target.time &&
        !terminal(visit),
    );
    if (!matched) return;
    const timer = setTimeout(() => {
      setConfirmedVisit(matched);
      setAwaitingConfirm(false);
      setSubmitting(false);
      setStep(2);
    }, 0);
    return () => clearTimeout(timer);
  }, [awaitingConfirm, state.visits]);
  if (!p)
    return (
      <Screen title="Book care" back>
        <Empty
          title="Choose a professional first"
          body="Browse care to find your preferred professional."
          action="Find care"
          onPress={() => router.replace("/discover")}
        />
      </Screen>
    );
  if (step === 2 && confirmedVisit) {
    return <BookingReceipt visit={confirmedVisit} provider={p} />;
  }
  const fee = p.fee > 0 ? `₹${p.fee} / visit` : "Confirmed on booking";
  return (
    <Screen
      title={step === 1 ? "Confirm booking" : "Book appointment"}
      back
      maxWidth={560}
      allowed={["Patient", "Family"]}
      footer={step === 0 ? (
        <Button
          title="Review appointment"
          disabled={
            scheduleLoading ||
            !time ||
            (service !== "Online Consultation" && !address.trim())
          }
          onPress={() =>
            reason.trim()
              ? setStep(1)
              : notify("Add a reason so your care team can prepare.")
          }
        />
      ) : undefined}
    >
      <View style={styles.row}>
        {["Visit details", "Review"].map((label, i) => (
          <View key={label} style={{ flex: 1, gap: 6 }}>
            <View
              style={{
                height: 3,
                borderRadius: 3,
                backgroundColor: step >= i ? theme.green : theme.border,
              }}
            />
            <Text
              style={{
                color: step === i ? theme.green : theme.muted,
                fontSize: 11,
                fontWeight: step === i ? "700" : "500",
              }}
            >
              {label}
            </Text>
          </View>
        ))}
      </View>
      <Card style={{ backgroundColor: "white", padding: 14, borderRadius: 18 }}>
        <View style={[styles.row, { gap: 12 }]}>
          <Avatar providerId={p.id} name={p.name} size={48} circular />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Title small>{p.name}</Title>
            <Body muted style={{ fontSize: 13 }}>{p.specialty}</Body>
            {p.reportedRating !== undefined && (
              <Body style={{ color: theme.green, fontSize: 12 }}>
                {p.reportedRating}/5 · Provider-reported
              </Body>
            )}
          </View>
        </View>
      </Card>
      {step === 0 ? (
        <>
          <View style={{ gap: 8 }}>
            <Label>VISIT TYPE</Label>
            {isNurse ? (
              <Chips
                values={["Home nursing", "Elder care", "Post-operative care"]}
                value={service}
                onChange={setService}
              />
            ) : (
              <SegmentedControl
                filters={["Home Visit", "Online Consultation"]}
                filter={service}
                setFilter={setService}
                presentation={{
                  "Home Visit": { label: "Home visit", icon: "home-outline" },
                  "Online Consultation": { label: "Video visit", icon: "videocam-outline" },
                }}
              />
            )}
          </View>
          {isNurse && (
            <View style={{ gap: 8 }}>
              <Label>VISIT DURATION / FREQUENCY</Label>
              <Chips
                values={["One visit", "2 hours", "Daily · 1 week", "Daily · 1 month"]}
                value={frequency}
                onChange={setFrequency}
              />
            </View>
          )}
          <Card style={{ backgroundColor: "white", borderRadius: 18 }}>
            <DateTime
              providerId={p.id}
              date={date}
              setDate={setDate}
              time={time}
              setTime={setTime}
              onLoadingChange={setScheduleLoading}
            />
            {service !== "Online Consultation" && (
              <Field
                label="Home visit address"
                value={address}
                onChange={setAddress}
                multiline
              />
            )}
          </Card>
          <Field
            label="REASON FOR VISIT"
            value={reason}
            onChange={setReason}
            placeholder="Briefly describe what you need help with"
            multiline
          />
          <Card style={{ backgroundColor: "#EEF4F1", borderRadius: 18, padding: 14 }}>
            <View style={[styles.row, { justifyContent: "space-between", flexWrap: "wrap" }]}>
              <Body muted>Consultation fee</Body>
              <Body style={{ fontWeight: "700" }}>{fee}</Body>
            </View>
          </Card>
        </>
      ) : (
        <Card style={{ backgroundColor: "white", borderRadius: 18 }}>
          <Title small>Appointment summary</Title>
          {[
            ["Visit type", service === "Online Consultation" ? "Video visit" : service],
            ["Selected slot", formatDate(date) + " · " + time],
            ...(isNurse ? [["Frequency", frequency]] : []),
            ...(service === "Online Consultation" ? [] : [["Address", address]]),
            ["Reason for visit", reason],
          ].map(([label, value]) => (
            <View key={label} style={{ gap: 4 }}>
              <Label>{label}</Label>
              <Body>{value}</Body>
            </View>
          ))}
          <View style={styles.divider} />
          <View style={[styles.row, { justifyContent: "space-between", flexWrap: "wrap" }]}>
            <Body muted>Consultation fee</Body>
            <Body style={{ fontWeight: "700" }}>{fee}</Body>
          </View>
          {hasPendingWithProvider && (
            <View
              style={{
                backgroundColor: "#FFFBEB",
                borderColor: "#FDE68A",
                borderWidth: 1,
                borderRadius: 12,
                padding: 10,
              }}
            >
              <Body style={{ fontSize: 12, color: "#B45309" }}>
                You already have a pending request with {p.name}. Sending this
                creates an additional request.
              </Body>
            </View>
          )}
          <Body>
            {p.name} will review your request before confirming. No payment is
            collected.
          </Body>
          <Body muted style={{ fontSize: 12 }}>
            For emergencies, use SOS or call 112.
          </Body>
          {submitError ? (
            <View
              style={{
                backgroundColor: "#FEF2F2",
                borderColor: "#FECACA",
                borderWidth: 1,
                borderRadius: 12,
                padding: 12,
              }}
            >
              <Body style={{ color: "#991B1B", fontSize: 13 }}>
                {submitError}
              </Body>
            </View>
          ) : null}
          {confirmationDelayed ? (
            <>
              <Text accessibilityLiveRegion="polite" style={{ color: theme.ink }}>
                Your request was saved. It’s taking longer to appear in Care.
                Check your bookings for an update.
              </Text>
              <Button
                title="Go to my bookings"
                onPress={() => router.replace("/(tabs)/appointments")}
              />
            </>
          ) : (
            <>
              <Button
                title="Confirm care request"
                loading={submitting}
                disabled={submitting}
                onPress={() => {
                  if (submitting) return;
                  setSubmitError("");
                  setSubmitting(true);
                  preSubmitIdsRef.current = new Set(state.visits.map((v) => v.id));
                  submittedSlotRef.current = { providerId: p.id, date, time };
                  const ok = dispatch({
                    type: "book",
                    visit: {
                      providerId: p.id,
                      providerName: p.name,
                      date,
                      time,
                      service,
                      frequency,
                      address,
                      reason,
                    },
                  }, (saveError) => {
                    if (saveError) {
                      setSubmitting(false);
                      setSubmitError(saveError);
                    } else {
                      setAwaitingConfirm(true);
                    }
                  });
                  if (!ok) {
                    setSubmitting(false);
                    setSubmitError(
                      cloud?.error ||
                        "Could not submit care request. Please review your details and try again.",
                    );
                  }
                }}
              />
              <Button
                title="Edit visit details"
                secondary
                disabled={submitting}
                onPress={() => setStep(0)}
              />
            </>
          )}
        </Card>
      )}
    </Screen>
  );
}
function AppointmentCalendar({ visit }: { visit: import("../clinic").Visit }) {
  const { notify, cloud } = useClinic();
  const [exporting, setExporting] = useState(false);
  const time = to24Hour(visit.time);
  const now = useCareClock();
  if (!time || terminal(visit) || visitStart(visit) < now.getTime()) return null;
  async function addToCalendar() {
    setExporting(true);
    try {
      const { contents, name } = calendarEvent(visit, time);
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(new Blob([contents], { type: "text/calendar;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing unavailable");
        const file = new File(Paths.cache, name);
        await file.write(contents);
        await Sharing.shareAsync(file.uri, {
          mimeType: "text/calendar",
          UTI: "com.apple.ical.ics",
          dialogTitle: "Add visit to calendar",
        });
      }
    } catch {
      notify("Couldn't export this appointment to your calendar.", "error");
    } finally {
      setExporting(false);
    }
  }

  const clientId = process.env.EXPO_PUBLIC_GOOGLE_CALENDAR_CLIENT_ID;
  return (
    <View style={{ gap: 8 }}>
      <Body muted>Save a private 30-minute calendar copy in India time. Changes won’t sync. Requests are tentative.</Body>
      {cloud && clientId ? (
        <GoogleCalendar key={visit.id + visit.date + time} clientId={clientId} getToken={cloud.calendarToken} visit={visit} time={time} />
      ) : (
        <Button title="Connect Google Calendar" outline onPress={() => notify("Google Calendar isn’t configured for this build. Use the ICS file instead.")} />
      )}
      <Button title="Export ICS file" outline loading={exporting} disabled={exporting} onPress={() => void addToCalendar()} />
    </View>
  );
}

function BookingReceipt({
  visit,
  provider,
}: {
  visit: import("../clinic").Visit;
  provider: DisplayProvider;
}) {
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  const [ringTurn] = useState(() => new Animated.Value(0));
  const pending = visit.status === "Requested";
  const video = visit.service === "Online Consultation";
  const stages = [
    "Request sent",
    "Doctor reviews and confirms",
    video ? "Join your video visit" : "Doctor visits you at home",
  ];

  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 950,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
    });
    const ring = Animated.timing(ringTurn, {
      toValue: 1,
      duration: 4300,
      easing: Easing.linear,
      isInteraction: false,
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    ring.start();
    return () => {
      animation.stop();
      ring.stop();
    };
  }, [progress, reduced, ringTurn]);


  return (
    <Screen
      maxWidth={420}
      allowed={["Patient", "Family"]}
      footer={
        <View style={{ gap: 10 }}>
          <Button
            title="Go to my bookings"
            onPress={() => router.replace("/(tabs)/appointments")}
          />
          <Touch
            label="Back to home"
            onPress={() => router.replace("/(tabs)")}
            style={{ minHeight: 44, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ color: theme.green, fontWeight: "700" }}>Back to home</Text>
          </Touch>
        </View>
      }
    >
      <Body muted style={{ textAlign: "center", fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"] }}>
        {pending ? "Request" : "Booking"} #{visit.id.slice(-8).toUpperCase()}
      </Body>
      <View style={{ alignItems: "center", gap: 8 }}>
        <View style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: theme.mint, alignItems: "center", justifyContent: "center" }}>
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                borderWidth: 2,
                borderRadius: 31,
                borderColor: theme.green,
                borderRightColor: "transparent",
                transform: [{
                  rotate: reduced
                    ? "-22deg"
                    : ringTurn.interpolate({
                        inputRange: [0, 1],
                        outputRange: ["-22deg", "1058deg"],
                      }),
                }],
              },
            ]}
          />
          <Animated.View
            style={{
              opacity: progress,
              transform: [
                { scale: progress.interpolate({ inputRange: [0, 0.55, 1], outputRange: [0.55, 1.15, 1] }) },
              ],
            }}
          >
            <Icon name="checkmark" size={31} color={theme.green} />
          </Animated.View>
        </View>
        <Title style={{ textAlign: "center", fontSize: 23, lineHeight: 29 }}>
          {pending ? `Request sent to ${provider.name}` : "Booking confirmed"}
        </Title>
        <Body muted style={{ textAlign: "center", maxWidth: 305 }}>
          {pending
            ? "Check My bookings for an update once your visit is confirmed."
            : `Your appointment with ${provider.name} is scheduled.`}
        </Body>
      </View>
      <Animated.View
        style={{
          opacity: progress.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0, 1] }),
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 0.25, 1], outputRange: [14, 14, 0] }) }],
        }}
      >
        <Card style={{ backgroundColor: "white", borderRadius: 20, padding: 14, gap: 12 }}>
          <View style={[styles.row, { gap: 10 }]}>
            <Avatar providerId={provider.id} name={provider.name} size={41} circular />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Title small>{provider.name}</Title>
              <Body muted style={{ fontSize: 12, lineHeight: 17 }}>
                {provider.specialty} · {video ? "Video visit" : visit.service}
              </Body>
            </View>
            {pending ? (
              <View style={[styles.row, { backgroundColor: "#FBF0D8", borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4, gap: 4 }]}>
                <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: "#946000" }} />
                <Text style={{ color: "#754D00", fontSize: 11, fontWeight: "700" }}>Pending</Text>
              </View>
            ) : <Chip title="Confirmed" icon="checkmark" />}
          </View>
          <View style={styles.divider} />
          <View style={[styles.row, { gap: 10 }]}>
            <Icon name="calendar-outline" color={theme.green} size={20} />
            <View style={{ flex: 1 }}>
              <Body style={{ fontWeight: "700" }}>{formatDate(visit.date)}</Body>
              <Body muted style={{ fontSize: 12 }}>
                {visit.time} · {pending ? "Requested slot" : "Confirmed slot"}
              </Body>
            </View>
          </View>
          {!video && !!visit.address && (
            <View style={[styles.row, { alignItems: "flex-start", gap: 10 }]}>
              <Icon name="location-outline" color={theme.green} size={20} />
              <View style={{ flex: 1 }}>
                <Body style={{ fontWeight: "700" }}>Visit address</Body>
                <Body muted style={{ fontSize: 12 }}>{visit.address}</Body>
              </View>
            </View>
          )}
          <AppointmentCalendar visit={visit} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button title="View details" outline style={{ flex: 1, minWidth: 105, minHeight: 44, paddingVertical: 8, paddingHorizontal: 8 }} onPress={() => router.replace({ pathname: "/visit/[id]", params: { id: visit.id } })} />
          </View>
        </Card>
      </Animated.View>
      <VisitTimeline title="What happens next" stages={stages} current={pending ? 1 : 2} motion={progress} />
    </Screen>
  );
}

function VisitTimeline({
  title,
  stages,
  current,
  completed = false,
  motion,
}: {
  title: string;
  stages: string[];
  current: number;
  completed?: boolean;
  motion?: Animated.Value;
}) {
  return (
    <View style={{ gap: 9 }}>
        <Title small>{title}</Title>
        {stages.map((stage, index) => {
          const done = index < current || completed;
          const next = index === current && !completed;
          return (
            <View key={stage} style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
              {index < stages.length - 1 && (
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 10,
                    top: 21,
                    bottom: -10,
                    width: 2,
                    borderRadius: 1,
                    backgroundColor: done && !motion ? theme.green : "#C9D9D2",
                  }}
                >
                  {done && motion && (
                    <Animated.View
                      style={{
                        flex: 1,
                        borderRadius: 1,
                        backgroundColor: theme.green,
                        transformOrigin: "center top",
                        transform: [{
                          scaleY: motion.interpolate({
                            inputRange: [0, 0.3 + index * 0.3, 0.58 + index * 0.3, 1],
                            outputRange: [0, 0, 1, 1],
                          }),
                        }],
                      }}
                    />
                  )}
                </View>
              )}
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1, borderColor: done || next ? theme.green : "#C9D9D2", backgroundColor: done ? theme.green : "white", alignItems: "center", justifyContent: "center" }}>
                {done && <Icon name="checkmark" size={13} color="white" />}
                {next && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.green }} />}
              </View>
              <Body muted={!done && !next} style={{ flex: 1, fontSize: 13, lineHeight: 22, fontWeight: next ? "700" : "500" }}>{stage}</Body>
            </View>
          );
        })}
      </View>
  );
}

export function AppointmentsScreen() {
  const { state } = useClinic();
  return state.session?.role === "Doctor" ? (
    <DoctorAppointments />
  ) : (
    <GeneralAppointmentsScreen />
  );
}
function GeneralAppointmentsScreen() {
  const { state, cloud } = useClinic();
  const [filter, setFilter] = useState("Upcoming");
  const now = useCareClock();
  const filters = ["Upcoming", "Completed", "Cancelled", "All"];
  const allVisits = visibleVisits(state);
  const list = allVisits.filter(
    (v) =>
      filter === "All" ||
      (filter === "Upcoming" ? upcomingVisit(v, now, state.joinWindow) : v.status === filter),
  );
  const hasHistory = allVisits.length > 0;
  const isHistoryFilter = filter === "Completed" || filter === "Cancelled";
  const isPatientOrFamily = ["Patient", "Family"].includes(
    state.session?.role || "",
  );
  const canBookFirst = !hasHistory && isPatientOrFamily && !isHistoryFilter;
  return (
    <Screen
      title={
        ["Doctor", "Nurse"].includes(state.session?.role || "")
          ? "Your visits"
          : "Your care calendar"
      }
      subtitle="View and manage your appointments."
      onRefresh={cloud?.refresh}
    >
      {isPatientOrFamily && hasHistory && (
        <Card
          style={{
            backgroundColor: "#F2F9F5",
            borderColor: "#D2E9DC",
            padding: 14,
            gap: 8,
          }}
        >
          <Button
            title="Book another care moment"
            icon="add-circle-outline"
            onPress={() => router.push("/discover")}
            style={{ minHeight: 48 }}
          />
          <Body muted style={{ fontSize: 12, textAlign: "center" }}>
            Find verified doctors or home nursing care
          </Body>
        </Card>
      )}
      <SegmentedControl filters={filters} filter={filter} setFilter={setFilter} />
      {list.map((v) => (
        <VisitCard key={v.id} visit={v} />
      ))}
      {!list.length && (
        <Empty
          title={
            filter === "All"
              ? "No visits yet"
              : `No ${filter.toLowerCase()} visits`
          }
          body={
            isHistoryFilter
              ? `${filter} appointments will appear here.`
              : canBookFirst
                ? "Find a verified doctor or home nurse to book your first visit."
                : "New appointments will appear here when they’re scheduled."
          }
          style={{ backgroundColor: "#FFFFFF", borderColor: "#DDE9E2" }}
          icon="calendar-outline"
          action={canBookFirst ? "Find a doctor" : undefined}
          onPress={
            canBookFirst
              ? () =>
                  router.push({
                    pathname: "/discover",
                    params: { kind: "doctor" },
                  })
              : undefined
          }
          secondaryAction={canBookFirst ? "Find a home nurse" : undefined}
          onSecondaryPress={
            canBookFirst
              ? () =>
                  router.push({
                    pathname: "/discover",
                    params: { kind: "nurse" },
                  })
              : undefined
          }
        />
      )}
    </Screen>
  );
}
function NurseSummary({ visit }: { visit: import("../clinic").Visit }) {
  const { dispatch, notify } = useClinic();
  const [draft, setDraft] = useState(() => draftNote(visit.id));
  const text = draft ?? visit.notes;
  const save = () =>
    saveNote(visit.id, dispatch, (error) => {
      setDraft(draftNote(visit.id));
      if (error) notify(error + " Your visit summary is not saved yet. It is kept here so you can try again.", "error");
    });
  const latestSave = useRef(save);
  useEffect(() => {
    latestSave.current = save;
  });
  useEffect(() => {
    const listener = AppState.addEventListener("change", (value) => {
      if (value !== "active") latestSave.current();
    });
    return () => {
      listener.remove();
      latestSave.current();
    };
  }, []);
  return (
    <>
      <Field
        label="Visit summary"
        value={text}
        onChange={(value) => {
          editNote(visit.id, value);
          setDraft(value);
        }}
        inputProps={{ onBlur: save }}
        multiline
      />
      {draft !== undefined && <Button title="Save summary" secondary onPress={save} />}
      <Button
        title="Complete care visit"
        disabled={!visit.checklist.every(Boolean) || !text.trim()}
        onPress={() => {
          if (save()) dispatch({ type: "status", visitId: visit.id, status: "Completed" });
        }}
      />
    </>
  );
}
export function VisitScreen() {
  const { id, reschedule: openPicker } = useLocalSearchParams<{ id: string; reschedule?: string }>();
  const { state, dispatch, notify, cloud } = useClinic();
  const v = visibleVisits(state).find((item) => item.id === id);
  const [starting, setStarting] = useState(false);
  const { call, now, failed, active, refused, reload } = useCallState(v, !starting);
  const refresh = cloud && (() => Promise.all([cloud.refresh(), reload()]));
  const peer = usePeerName(v);
  const [cancel, setCancel] = useState(false);
  const [reschedule, setReschedule] = useState(openPicker === "1");
  const [date, setDate] = useState(nextDays()[0]);
  const [time, setTime] = useState("");
  const [notes, setNotes] = useState("");
  const [prescription, setPrescription] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [addMedicine, setAddMedicine] = useState(false);
  const [medName, setMedName] = useState("");
  const [dosage, setDosage] = useState("");
  const [medTime, setMedTime] = useState("08:00");
  const [frequency, setFrequency] = useState("Once daily");
  const [duration, setDuration] = useState("As prescribed");
  if (!v)
    return (
      <Screen title="Visit details" back onRefresh={refresh}>
        <Empty
          title="Visit unavailable"
          body="Choose a visit assigned to your current care role."
          icon="alert-circle-outline"
          action="Back to appointments"
          onPress={() => router.replace("/(tabs)/appointments")}
        />
      </Screen>
    );
  const p = providerFor(v);
  const role = state.session!.role;
  const staff = ["Doctor", "Nurse", "Admin"].includes(role);
  const consultation = state.consultations.find((n) => n.visitId === v.id);
  const consultationSaved = hasSavedConsultation(state, v.id);
  const progress = ["Requested", "Confirmed", "In Progress", "Completed"];
  const current = progress.indexOf(v.status);
  const video = v.service === "Online Consultation";
  const participant = role === "Doctor" ? state.profile.name : p.name;
  const { stage, label } = consultationStatus(v, now, call, state.joinWindow);
  const missed = stage === "missed" && !starting;
  const ended = stage === "ended";
  const caller = video && ["Patient", "Doctor"].includes(role) && !refused;
  const canJoin =
    caller &&
    !starting &&
    (cloud ? active && joinAllowed(stage, now, call, failed) : joinable(stage));
  const expected =
    caller && active && !call && !failed && !starting
      ? expectedButton(stage, role === "Doctor", !!consultation)
      : undefined;
  const rescheduleSection = ["Patient", "Family", "Doctor", "Admin"].includes(role) &&
    (["Confirmed", "Requested"].includes(v.status) || canMoveStarted(state, v)) && (
      <>
        <Button
          title="Reschedule appointment"
          secondary
          onPress={() => setReschedule(!reschedule)}
        />
        {reschedule && (
          <Card>
            <Title small>Find a better time</Title>
            <DateTime
              providerId={p.id}
              date={date}
              setDate={setDate}
              time={time}
              setTime={setTime}
              ignoreId={v.id}
            />
            <Button
              title="Save new appointment time"
              disabled={!time}
              onPress={() => {
                if (
                  dispatch({ type: "reschedule", visitId: v.id, date, time }, (error) =>
                    notify(error || "The appointment has been rescheduled.", error ? "error" : "success"),
                  )
                )
                  setReschedule(false);
              }}
            />
          </Card>
        )}
      </>
    );
  const notesSection = role === "Doctor" && v.status === "In Progress" && !consultationSaved && (
    <Card>
      <Title small>Send a care plan</Title>
      <Field
        label="Consultation notes"
        value={notes}
        onChange={setNotes}
        multiline
      />
      <Field
        label="Prescription / care instructions"
        value={prescription}
        onChange={setPrescription}
        multiline
      />
      <Label>Recommended follow-up</Label>
      <Chips
        values={[
          "None",
          ...nextDays().filter((_, i) => [2, 6, 13].includes(i)),
        ]}
        value={followUp || "None"}
        onChange={(date) => setFollowUp(date === "None" ? "" : date)}
      />
      <Button
        title={
          addMedicine
            ? "Remove medicine"
            : "Add prescribed medicine"
        }
        secondary
        onPress={() => setAddMedicine(!addMedicine)}
      />
      {addMedicine && (
        <>
          <Field
            label="Prescribed medicine name"
            value={medName}
            onChange={setMedName}
          />
          <Field
            label="Prescribed dosage"
            value={dosage}
            onChange={setDosage}
          />
          <FrequencyPicker value={frequency} onChange={setFrequency} />
          {doseCount(frequency) > 0 && <Field
            label={`Enter ${doseCount(frequency)} daily time(s) (HH:MM, comma-separated)`}
            value={medTime}
            onChange={setMedTime}
          />}
          <Field label="Duration" value={duration} onChange={setDuration} />
        </>
      )}
      <Button
        title="Save care plan"
        onPress={() => {
          const schedule = doseCount(frequency) ? medTime.split(",").map((t) => t.trim()) : [];
          if (
            dispatch({
              type: "consult",
              visitId: v.id,
              text: notes,
              prescription,
              followUp,
              medicine: addMedicine
                ? {
                    name: medName,
                    dosage,
                    time: schedule[0] ?? "",
                    times: schedule,
                    frequency,
                    duration,
                  }
                : undefined,
            })
          )
            notify("Care plan saved to patient records.");
        }}
      />
    </Card>
  );
  const completeButton = staff && v.status === "In Progress" && !nursingVisit(v) && (
    <Button
      title="Complete consultation"
      disabled={!consultationSaved}
      onPress={() =>
        dispatch({ type: "status", visitId: v.id, status: "Completed" })
      }
    />
  );
  return (
    <Screen
      title={role === "Doctor" ? "Consultation details" : "Visit details"}
      maxWidth={560}
      back
      onRefresh={refresh}
    >
      <Card style={{ backgroundColor: "white", borderRadius: 22 }}>
        <View style={[styles.row, { gap: 12, flexWrap: "wrap" }]}>
          <Avatar name={participant} size={50} circular />
          <View style={{ flex: 1, minWidth: 150 }}>
            <Title small>{participant}</Title>
            <Body muted>
              {role === "Doctor" ? `Patient · ${state.profile.age} years` : p.specialty}
            </Body>
          </View>
          <Chip title={starting ? "Starting…" : label} />
        </View>
        <Body muted style={{ fontSize: 12, fontVariant: ["tabular-nums"] }}>
          Request #{v.id.slice(-8).toUpperCase()}
        </Body>
        <View style={styles.divider} />
        <View style={[styles.row, { gap: 10 }]}>
          <Icon name="calendar-outline" color={theme.green} size={20} />
          <View style={{ flex: 1 }}>
            <Body style={{ fontWeight: "700" }}>{formatDate(v.date)} · {v.time}</Body>
            <Body muted>{video ? "Video visit" : v.service}{v.frequency && v.frequency !== "One visit" ? ` · ${v.frequency}` : ""}</Body>
          </View>
        </View>
        {(video || !!v.address) && (
          <View style={[styles.row, { gap: 10 }]}>
            <Icon name={video ? "videocam-outline" : "location-outline"} color={theme.green} size={20} />
            <Body style={{ flex: 1 }}>{video ? "Private audio / video consultation" : v.address}</Body>
          </View>
        )}
        {!!v.reason && (
          <View style={{ gap: 4 }}>
            <Label>Reason for visit</Label>
            <Body>{v.reason}</Body>
          </View>
        )}
      </Card>
      {!staff && <AppointmentCalendar visit={v} />}
      {missed && (
        <>
          <MissedConsultation visit={v} />
          {rescheduleSection}
        </>
      )}
      {ended && (
        <Card>
          <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
            <Title small>Consultation ended</Title>
            <Body>
              {role !== "Doctor"
                ? "Your doctor's notes will be available here."
                : v.status !== "In Progress"
                  ? `${peer} did not join while you were in the call. You can start the visit to add notes, or set a new time.`
                  : consultationSaved
                    ? "Your notes are saved. Please mark the visit as completed."
                    : "Please write and save your notes below, then mark the visit as completed."}
            </Body>
          </View>
        </Card>
      )}
      {ended && notesSection}
      {ended && completeButton}
      {expected === "start" && <CheckingStatus secondary={missed || ended} />}
      {(starting || !!call?.canStartNow) && (
        <StartNow
          visit={v}
          patient={peer}
          starting={starting}
          onStarting={setStarting}
          secondary={missed || ended}
        />
      )}
      {expected === "join" && <CheckingStatus />}
      {caller && (canJoin || stage === "early" || stage === "blocked") && !starting && (
        <Button
          title={
            ended
              ? "Reopen the call"
              : joinable(stage)
                ? "Join online consultation"
                : "Open waiting room"
          }
          secondary={!joinable(stage)}
          icon="videocam-outline"
          onPress={() =>
            router.push({
              pathname: "/consultation-call",
              params: { visitId: v.id },
            })
          }
        />
      )}
      {current >= 0 && (
        <Card style={{ backgroundColor: "white", borderRadius: 22 }}>
          <VisitTimeline
            title="Visit status"
            stages={progress}
            current={current}
            completed={v.status === "Completed"}
          />
        </Card>
      )}
      {staff && (
        <Card>
          <Title small>Patient context</Title>
          <Body>
            {state.profile.name} · {state.profile.age} years ·{" "}
            {state.profile.gender}
          </Body>
          <Body>
            Conditions: {state.profile.conditions || "None entered"}
            {"\n"}Allergies: {state.profile.allergies || "None entered"}
            {"\n"}Current medicines: {state.profile.medicines || "None entered"}
          </Body>
          <Body muted>{state.profile.notes}</Body>
          <Button
            title="Review patient records"
            secondary
            onPress={() => router.push("/(tabs)/records")}
          />
        </Card>
      )}
      {staff && v.status === "Requested" && (
        <Button
          title="Accept care request"
          onPress={() =>
            dispatch({ type: "status", visitId: v.id, status: "Confirmed" })
          }
        />
      )}
      {staff && v.status === "Confirmed" && !(cloud && stage === "early") && !starting && (
        <Button
          title={video && cloud ? "Start visit without a call" : "Start visit"}
          secondary={video && !!cloud}
          icon={video && cloud ? "create-outline" : "play-outline"}
          onPress={() =>
            dispatch({ type: "status", visitId: v.id, status: "In Progress" })
          }
        />
      )}
      {role === "Nurse" && v.status === "In Progress" && (
        <Card>
          <Title small>A thoughtful visit, step by step</Title>
          {[
            "Confirm identity and patient consent",
            "Review the prescribed care plan",
            "Complete the assigned care tasks",
            "Share a summary with the care team",
          ].map((task, i) => (
            <Touch
              key={task}
              label={task + (v.checklist[i] ? " · Complete" : "")}
              onPress={() =>
                dispatch({ type: "check", visitId: v.id, index: i })
              }
            >
              <View style={[styles.row, { paddingVertical: 10 }]}>
                <Icon name={v.checklist[i] ? "checkbox" : "square-outline"} />
                <Text
                  style={{
                    flex: 1,
                    color: theme.ink,
                    lineHeight: 22,
                    textDecorationLine: v.checklist[i]
                      ? "line-through"
                      : "none",
                  }}
                >
                  {task}
                </Text>
              </View>
            </Touch>
          ))}
          <NurseSummary key={v.id} visit={v} />
        </Card>
      )}
      {!ended && notesSection}
      {consultation && (
        <Card>
          <Title small>Your consultation summary</Title>
          <Body>{consultation.text}</Body>
          <Label>PRESCRIPTION / CARE INSTRUCTIONS</Label>
          <Body>{consultation.prescription || "No prescription added."}</Body>
          {!!consultation.followUp && (
            <>
              <Chip
                title={"Follow-up · " + formatDate(consultation.followUp)}
              />
              {["Patient", "Family"].includes(role) && (
                <Button
                  title="Book recommended follow-up"
                  secondary
                  onPress={() =>
                    router.push({
                      pathname: "/booking",
                      params: { providerId: p.id, date: consultation.followUp },
                    })
                  }
                />
              )}
            </>
          )}
        </Card>
      )}
      {!ended && completeButton}
      {!!v.notes && v.status === "Completed" && (
        <Card>
          <Title small>Care visit summary</Title>
          <Body>{v.notes}</Body>
        </Card>
      )}
      {!missed && rescheduleSection}
      {["Patient", "Family", "Admin"].includes(role) &&
        ["Confirmed", "Requested"].includes(v.status) && (
          <Button
            title="Cancel appointment"
            secondary
            onPress={() => setCancel(true)}
          />
        )}
      <Body muted>Visit reference: {v.id}</Body>
      <Confirm
        visible={cancel}
        title="Cancel this care moment?"
        body="The visit will move to cancelled and the time slot will be available again."
        confirm="Cancel appointment"
        danger
        onClose={() => setCancel(false)}
        onConfirm={() => {
          dispatch({ type: "status", visitId: v.id, status: "Cancelled" });
          setCancel(false);
        }}
      />
    </Screen>
  );
}
