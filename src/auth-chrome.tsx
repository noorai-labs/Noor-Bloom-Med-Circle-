import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Animated,
  BackHandler,
  Easing,
  Image,
  ImageSourcePropType,
  type ImageStyle,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IntroTargetLogo } from "./branding";
import { brand, Role, roles } from "./clinic";
import {
  Body,
  Button,
  Card,
  Entrance,
  ErrorBanner,
  Icon,
  IconName,
  Label,
  Touch,
  styles,
  theme,
  useReducedMotion,
} from "./components";

// Roles the Patient/Doctor switch toggles between; their text blocks share one height.
const SWITCH_ROLES = ["Patient", "Doctor"] as const;

/** Reserves the tallest height among `variants`, so swapping text never shifts the layout below. */
function StableHeight({
  variants,
  children,
}: {
  variants: React.ReactNode[];
  children: React.ReactNode;
}) {
  const [heights, setHeights] = useState<number[]>([]);
  return (
    <View style={{ minHeight: Math.max(0, ...heights) }}>
      {variants.map((variant, i) => (
        <View
          key={i}
          pointerEvents="none"
          aria-hidden
          style={{ position: "absolute", left: 0, right: 0, opacity: 0 }}
          onLayout={({ nativeEvent }) => {
            const h = nativeEvent.layout.height;
            setHeights((prev) =>
              prev[i] === h ? prev : Object.assign([...prev], { [i]: h }),
            );
          }}
        >
          {variant}
        </View>
      ))}
      {children}
    </View>
  );
}

export const AUTH_ROLE_DETAILS: Record<
  Role,
  {
    title: string;
    description: string;
    portalTitle: string;
    portalSubtitle: string;
    caption: string;
    emailLabel: string;
    defaultEmail: string;
    icon: IconName;
    badgeColor: string;
    iconColor: string;
  }
> = {
  Patient: {
    title: "Patient",
    description:
      "Book home visits, track daily medicines & view health records",
    portalTitle: "Your care starts here",
    portalSubtitle: "Sign in to explore your personalized home care space.",
    caption: "Home visits, daily meds & records",
    emailLabel: "Email or mobile number",
    defaultEmail: "patient@bloommed.in",
    icon: "person-outline",
    badgeColor: "#E5F5EF",
    iconColor: "#17674E",
  },
  Doctor: {
    title: "Doctor",
    description: "Conduct consultations, prescribe meds & review records",
    portalTitle: "Doctor Clinical Portal",
    portalSubtitle:
      "Doctor workspace - Professional approval and patient assignment required.",
    caption: "Clinical portal, consults & prescriptions",
    emailLabel: "Doctor email",
    defaultEmail: "doctor@bloommed.in",
    icon: "medkit-outline",
    badgeColor: "#EBF1F7",
    iconColor: "#225674",
  },
  Nurse: {
    title: "Home Nurse",
    description: "Manage assigned home visits, task checklists & nursing notes",
    portalTitle: "Home Nurse Portal",
    portalSubtitle: "Manage assigned home visits, patient checklists & notes.",
    caption: "Home Nurse role active",
    emailLabel: "Nurse email",
    defaultEmail: "nurse@bloommed.in",
    icon: "fitness-outline",
    badgeColor: "#E6F4F1",
    iconColor: "#1A6F68",
  },
  Family: {
    title: "Family Caregiver",
    description: "Follow loved one's appointments & care with patient consent",
    portalTitle: "Family Caregiver Portal",
    portalSubtitle:
      "Follow your loved one's visits, medicines, and care updates with consent.",
    caption: "Family Caregiver role active",
    emailLabel: "Family caregiver email",
    defaultEmail: "family@bloommed.in",
    icon: "people-outline",
    badgeColor: "#FFF4E8",
    iconColor: "#A65A18",
  },
  Admin: {
    title: "Verification Admin",
    description:
      "Review provider credentials, approvals & verification audit trail",
    portalTitle: "Verification Admin Portal",
    portalSubtitle:
      "Sign in with your authorised reviewer account to inspect credentials.",
    caption: "Staff verification review portal",
    emailLabel: "Verification admin email",
    defaultEmail: "admin@bloommed.in",
    icon: "shield-checkmark-outline",
    badgeColor: "#EDEBF7",
    iconColor: "#4B3D8A",
  },
};

export const PORTAL_SIGNUP_ROWS: [Role, Role][] = [
  ["Doctor", "Nurse"],
  ["Family", "Admin"],
];

let portalRoleState: Role = "Patient";
const portalRoleListeners = new Set<() => void>();

export function setPortalRole(next: Role) {
  if (portalRoleState === next) return;
  portalRoleState = next;
  portalRoleListeners.forEach((listener) => listener());
}

export function usePortalRole(): Role {
  return useSyncExternalStore(
    (listener) => {
      portalRoleListeners.add(listener);
      return () => {
        portalRoleListeners.delete(listener);
      };
    },
    () => portalRoleState,
    () => portalRoleState,
  );
}

const ROLE_HERO_CONFIG: Record<
  Role,
  {
    image: ImageSourcePropType;
    layerHeight: `${number}%`;
    alt: string;
    headline: string;
    subtitle: string;
  }
> = {
  Patient: {
    image: require("../assets/care-welcome.png"),
    layerHeight: "128%",
    alt: "A care professional supporting a loved one at home",
    headline: "Care that fits into your life.",
    subtitle: "Thoughtful care, right at home.",
  },
  Doctor: {
    image: require("../assets/doctor-login-care-v1.jpg"),
    layerHeight: "135%",
    alt: "A doctor speaking with a patient in a consultation",
    headline: "Care starts with you.",
    subtitle:
      "Appointments, patient records and consultations in one workspace.",
  },
  Nurse: {
    image: require("../assets/nurse-login-care-v1.jpg"),
    layerHeight: "106%",
    alt: "A home nurse checking a patient's blood pressure comfortably at home",
    headline: "Compassionate care at home.",
    subtitle:
      "Assigned home visits, vitals checklists and nursing notes in one place.",
  },
  Family: {
    image: require("../assets/family-login-care-v1.jpg"),
    layerHeight: "116%",
    alt: "Family members smiling and supporting their elderly mother at home",
    headline: "Stay close to every care moment.",
    subtitle:
      "Follow appointments, medicines and updates with patient consent.",
  },
  Admin: {
    image: require("../assets/admin-login-care-v1.jpg"),
    layerHeight: "112%",
    alt: "A clinic operations coordinator managing care schedules at a sunlit desk",
    headline: "Keep every care team connected.",
    subtitle: "Review credentials, manage approvals and support operations.",
  },
};

export function AuthBrandHeader({
  showMenu,
  onAdminLogin,
}: {
  showMenu?: boolean;
  onAdminLogin?: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const insets = useSafeAreaInsets();

  return (
    <>
      <View
        style={[
          styles.row,
          { gap: 10, marginVertical: 2, alignItems: "center" },
        ]}
      >
        <IntroTargetLogo size={42} />
        <View style={{ flex: 1 }}>
          <Text
            style={{
              color: theme.ink,
              fontSize: 19,
              fontWeight: "800",
              letterSpacing: 1.2,
            }}
          >
            {brand.name}
          </Text>
          <Text style={{ fontSize: 11, color: theme.muted, fontWeight: "500" }}>
            {brand.tagline}
          </Text>
        </View>
        {(showMenu || onAdminLogin) && (
          <Touch
            label="More options"
            onPress={() => setMenuOpen(true)}
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              backgroundColor: "white",
              borderWidth: 1,
              borderColor: theme.border,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="ellipsis-vertical" size={18} color={theme.ink} />
          </Touch>
        )}
      </View>

      <Modal
        visible={menuOpen}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setMenuOpen(false)}
      >
        <Pressable
          accessibilityLabel="Close menu"
          onPress={() => setMenuOpen(false)}
          style={{
            flex: 1,
            backgroundColor: "rgba(15, 23, 42, 0.18)",
            justifyContent: "flex-start",
            alignItems: "flex-end",
            paddingTop: insets.top + 54,
            paddingRight: 20,
          }}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              width: 256,
              backgroundColor: theme.bg,
              borderRadius: 18,
              paddingVertical: 6,
              paddingHorizontal: 8,
              borderWidth: 1,
              borderColor: theme.border,
              shadowColor: "#0F172A",
              shadowOpacity: 0.14,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 8 },
              elevation: 8,
            }}
          >
            {onAdminLogin && (
              <>
                <Touch
                  label="Verification Admin login"
                  onPress={() => {
                    setMenuOpen(false);
                    onAdminLogin();
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingVertical: 11,
                    paddingHorizontal: 10,
                    borderRadius: 12,
                  }}
                >
                  <View
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      backgroundColor: "#EFEAF8",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon
                      name="shield-checkmark-outline"
                      size={18}
                      color="#5E4391"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: "700",
                        color: theme.ink,
                      }}
                    >
                      Verification Admin
                    </Text>
                    <Text style={{ fontSize: 11, color: theme.muted }}>
                      Staff review & approval login
                    </Text>
                  </View>
                </Touch>
                <View
                  style={{
                    height: 1,
                    backgroundColor: "#F1F5F9",
                    marginHorizontal: 8,
                  }}
                />
              </>
            )}
            <Touch
              label="Contact us"
              onPress={() => {
                setMenuOpen(false);
                setContactOpen(true);
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingVertical: 11,
                paddingHorizontal: 10,
                borderRadius: 12,
              }}
            >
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
                <Icon name="mail-outline" size={18} color={theme.green} />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "700",
                    color: theme.ink,
                  }}
                >
                  Contact us
                </Text>
                <Text style={{ fontSize: 11, color: theme.muted }}>
                  Support & onboarding help
                </Text>
              </View>
            </Touch>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={contactOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setContactOpen(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#162C3580",
            justifyContent: "center",
            padding: 24,
          }}
        >
          <Card style={{ borderRadius: 24, padding: 20, gap: 14 }}>
            <View style={[styles.row, { gap: 10 }]}>
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  backgroundColor: theme.mint,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="mail-outline" size={20} color={theme.green} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { fontSize: 18 }]}>
                  Contact MedBloom
                </Text>
                <Body muted style={{ fontSize: 12 }}>
                  Support & verification desk
                </Body>
              </View>
            </View>
            <Body>
              Need help with your account, doctor onboarding, or clinic
              verification? Reach our care operations team directly:
            </Body>
            <View
              style={{
                backgroundColor: "#F8FAFC",
                borderRadius: 12,
                padding: 12,
                borderWidth: 1,
                borderColor: theme.border,
                gap: 4,
              }}
            >
              <Text
                style={{ fontSize: 11, fontWeight: "700", color: theme.muted }}
              >
                SUPPORT EMAIL
              </Text>
              <Text
                selectable
                style={{ fontSize: 15, fontWeight: "700", color: theme.green }}
              >
                support@bloommed.in
              </Text>
            </View>
            <Button title="Close" onPress={() => setContactOpen(false)} />
          </Card>
        </View>
      </Modal>
    </>
  );
}

/** Fades (and gently lifts) its children in whenever `id` changes, matching the hero photo. */
function FadeOnChange({
  id,
  children,
}: {
  id: string;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  const [anim] = useState(() => new Animated.Value(1));
  const lastId = useRef(id);
  // Layout effect: hide the new text before it paints, then fade it in.
  useLayoutEffect(() => {
    if (id === lastId.current) return;
    lastId.current = id;
    anim.setValue(0);
    const animation = Animated.timing(anim, {
      toValue: 1,
      duration: reduced ? 0 : 260,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [id, reduced, anim]);
  return (
    <Animated.View
      style={{
        opacity: anim,
        transform: [
          {
            translateY: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [4, 0],
            }),
          },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}

const photoLayer = (role: Role): ImageStyle => ({
  position: "absolute",
  top: 0,
  left: 0,
  width: "100%",
  // Extend the cover layer below the banner to keep each photo's faces in frame.
  height: ROLE_HERO_CONFIG[role].layerHeight,
});

function HeroImage({ role }: { role: Role }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(role);
  const [fade] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (role === shown) return;
    fade.setValue(0);
    const animation = Animated.timing(fade, {
      toValue: 1,
      duration: reduced ? 0 : 260,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start(({ finished }) => finished && setShown(role));
    return () => animation.stop();
  }, [role, shown, reduced, fade]);

  const photo = (r: Role) => ROLE_HERO_CONFIG[r];
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={photo(role).alt}
      style={{
        width: "100%",
        aspectRatio: 2.4,
        borderRadius: 22,
        overflow: "hidden",
        backgroundColor: "#E8F3EE",
      }}
    >
      <Image
        source={photo(shown).image}
        fadeDuration={0}
        resizeMode="cover"
        style={photoLayer(shown)}
      />
      {role !== shown && (
        <Animated.Image
          source={photo(role).image}
          fadeDuration={0}
          resizeMode="cover"
          style={[photoLayer(role), { opacity: fade }]}
        />
      )}
    </View>
  );
}

export function AuthHeroSection({
  role,
  showImage = true,
  height,
}: {
  role: Role;
  showImage?: boolean;
  height: number;
}) {
  const hero = ROLE_HERO_CONFIG[role];
  const heroText = (h: { headline: string; subtitle: string }) => (
    <View style={{ gap: 4 }}>
      <Text
        style={{
          fontSize: height < 700 ? 22 : 26,
          lineHeight: height < 700 ? 28 : 32,
          color: theme.ink,
          fontWeight: "800",
        }}
      >
        {h.headline}
      </Text>
      <Body muted>{h.subtitle}</Body>
    </View>
  );
  return (
    <>
      {showImage && height > 650 && <HeroImage role={role} />}
      {height > 600 && (
        <StableHeight
          variants={SWITCH_ROLES.map((r) => heroText(ROLE_HERO_CONFIG[r]))}
        >
          <FadeOnChange id={role}>{heroText(hero)}</FadeOnChange>
        </StableHeight>
      )}
    </>
  );
}

const captionRow = (
  caption: string,
  actionLabel?: string,
  onAction?: () => void,
  disabled?: boolean,
) => (
  <View
    style={{
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingHorizontal: 2,
      gap: 8,
    }}
  >
    <Text style={{ fontSize: 12, color: theme.muted, flexShrink: 1 }}>
      {caption}
    </Text>
    {!!actionLabel &&
      (onAction ? (
        <Touch
          label="More roles"
          disabled={disabled}
          onPress={onAction}
          style={{ paddingVertical: 2, paddingHorizontal: 4 }}
        >
          <Text style={{ fontSize: 12, color: theme.green, fontWeight: "700" }}>
            {actionLabel}
          </Text>
        </Touch>
      ) : (
        // Measuring copy only: same box as the button, but not focusable.
        <Text
          style={{
            fontSize: 12,
            fontWeight: "700",
            paddingVertical: 2,
            paddingHorizontal: 4,
          }}
        >
          {actionLabel}
        </Text>
      ))}
  </View>
);

export function RolePerspectiveSwitch({
  value,
  onChange,
  caption,
  rightActionLabel,
  onRightAction,
  disabled,
}: {
  value: Role;
  onChange: (role: "Patient" | "Doctor") => void;
  caption: string;
  rightActionLabel?: string;
  onRightAction?: () => void;
  disabled?: boolean;
}) {
  const isPatient = value === "Patient";
  const alternate = value === "Family" || value === "Nurse";
  const secondary = AUTH_ROLE_DETAILS[alternate ? value : "Doctor"];
  const secondarySelected = value === "Doctor" || alternate;
  const reduced = useReducedMotion();
  const [trackWidth, setTrackWidth] = useState(0);
  const [slide] = useState(() => new Animated.Value(secondarySelected ? 1 : 0));
  useEffect(() => {
    Animated.timing(slide, {
      toValue: secondarySelected ? 1 : 0,
      duration: reduced ? 0 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [secondarySelected, reduced, slide]);
  // Track padding 4 on each side, 6 between segments.
  const segment = Math.max(0, (trackWidth - 8 - 6) / 2);

  return (
    <View style={{ gap: 8 }}>
      <Label>Select care perspective</Label>
      <View
        onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}
        style={{
          flexDirection: "row",
          gap: 6,
          backgroundColor: "#EEF4F1",
          padding: 4,
          borderRadius: 999,
          width: "100%",
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 4,
            bottom: 4,
            left: 4,
            width: segment,
            borderRadius: 999,
            backgroundColor: "white",
            borderWidth: 1,
            borderColor: "#DCEAE2",
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.08,
            shadowRadius: 3,
            elevation: 2,
            opacity: trackWidth && (isPatient || secondarySelected) ? 1 : 0,
            transform: [
              {
                translateX: slide.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, segment + 6],
                }),
              },
            ],
          }}
        />
        <View style={{ flex: 1 }}>
          <Touch
            label="Patient perspective"
            selected={isPatient}
            disabled={disabled}
            onPress={() => onChange("Patient")}
            style={{
              width: "100%",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              paddingVertical: 9,
              borderRadius: 999,
              // The sliding pill behind supplies the selected background; the
              // 1px transparent border keeps text where the pill's border is.
              borderWidth: 1,
              borderColor: "transparent",
            }}
          >
            <View
              style={{
                width: 26,
                height: 26,
                borderRadius: 13,
                backgroundColor: isPatient ? "#E5F5EF" : "#E2EBE6",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon
                name="person-outline"
                size={16}
                color={isPatient ? theme.green : theme.muted}
              />
            </View>
            <Text
              style={{
                fontSize: 14,
                fontWeight: "700",
                color: isPatient ? theme.ink : theme.muted,
              }}
            >
              Patient
            </Text>
          </Touch>
        </View>

        <View style={{ flex: 1 }}>
          <Touch
            label={
              alternate
                ? `${secondary.title}, switch role`
                : "Doctor perspective"
            }
            selected={secondarySelected}
            disabled={disabled}
            onPress={
              alternate && onRightAction
                ? onRightAction
                : () => onChange("Doctor")
            }
            style={{
              width: "100%",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              paddingVertical: 9,
              borderRadius: 999,
              // The sliding pill behind supplies the selected background; the
              // 1px transparent border keeps text where the pill's border is.
              borderWidth: 1,
              borderColor: "transparent",
            }}
          >
            <View
              style={{
                width: 26,
                height: 26,
                borderRadius: 13,
                backgroundColor: secondarySelected
                  ? secondary.badgeColor
                  : "#E2EBE6",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon
                name={secondary.icon}
                size={16}
                color={secondarySelected ? secondary.iconColor : theme.muted}
              />
            </View>
            <Text
              style={{
                fontSize: 14,
                fontWeight: "700",
                color: secondarySelected ? theme.ink : theme.muted,
                flexShrink: 1,
                textAlign: "center",
              }}
            >
              {alternate && segment < (value === "Family" ? 168 : 134)
                ? value
                : secondary.title}
            </Text>
          </Touch>
        </View>
      </View>

      <StableHeight
        variants={SWITCH_ROLES.map((r) =>
          captionRow(
            AUTH_ROLE_DETAILS[r].caption,
            r === "Doctor" ? "Other roles ▾" : undefined,
          ),
        )}
      >
        <FadeOnChange id={caption}>
          {captionRow(
            caption,
            onRightAction ? rightActionLabel : undefined,
            onRightAction,
            disabled,
          )}
        </FadeOnChange>
      </StableHeight>
    </View>
  );
}

export function PortalRoleGrid({
  role,
  onSelect,
  disabled,
  availableRoles = roles,
}: {
  availableRoles?: Role[];
  role: Role;
  onSelect: (next: Role) => void;
  disabled?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const [availableWidth, setAvailableWidth] = useState(0);
  const singleColumn = availableWidth / fontScale < 340;
  return (
    <View
      onLayout={(event) => setAvailableWidth(event.nativeEvent.layout.width)}
      style={{ gap: 10 }}
    >
      <Label>Select your role</Label>
      <View style={{ gap: 8 }}>
        {PORTAL_SIGNUP_ROWS.map((row, rowIndex) => (
          <View
            key={rowIndex}
            style={{ flexDirection: singleColumn ? "column" : "row", gap: 8 }}
          >
            {row
              .filter((r) => availableRoles.includes(r))
              .map((r) => {
                const details = AUTH_ROLE_DETAILS[r];
                const active = role === r;
                return (
                  <View key={r} style={{ flex: 1 }}>
                    <Touch
                      label={`Select ${details.title}`}
                      selected={active}
                      disabled={disabled}
                      onPress={() => onSelect(r)}
                      style={{
                        width: "100%",
                        minHeight: 54,
                        paddingVertical: 10,
                        paddingHorizontal: 10,
                        borderRadius: 15,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        backgroundColor: active ? "#F2FAF7" : "#FAFCFB",
                        borderWidth: active ? 1.5 : 1,
                        borderColor: active ? theme.green : "#E2ECE7",
                        shadowColor: active ? theme.green : "transparent",
                        shadowOffset: { width: 0, height: 1 },
                        shadowOpacity: active ? 0.08 : 0,
                        shadowRadius: 3,
                        elevation: active ? 1 : 0,
                      }}
                    >
                      <View
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 15,
                          backgroundColor: active
                            ? details.badgeColor
                            : "#ECF1EF",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Icon
                          name={details.icon}
                          size={15}
                          color={active ? details.iconColor : theme.muted}
                        />
                      </View>
                      <Text
                        style={{
                          flex: 1,
                          fontSize: 13,
                          lineHeight: 16,
                          fontWeight: active ? "700" : "600",
                          color: active ? theme.ink : theme.muted,
                        }}
                      >
                        {details.title}
                      </Text>
                    </Touch>
                  </View>
                );
              })}
          </View>
        ))}
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          backgroundColor: "#F4F8F6",
          paddingVertical: 8,
          paddingHorizontal: 11,
          borderRadius: 12,
        }}
      >
        <Icon
          name={AUTH_ROLE_DETAILS[role].icon}
          size={14}
          color={AUTH_ROLE_DETAILS[role].iconColor}
        />
        <Text
          style={{
            flex: 1,
            fontSize: 12,
            lineHeight: 17,
            color: theme.muted,
          }}
        >
          {AUTH_ROLE_DETAILS[role].description}
        </Text>
      </View>
    </View>
  );
}

export function RoleChooserModal({
  visible,
  role,
  onSelect,
  onClose,
  availableRoles = roles,
}: {
  availableRoles?: Role[];
  visible: boolean;
  role: Role;
  onSelect: (next: Role) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: "#162C3585",
          justifyContent: "center",
          padding: 20,
        }}
      >
        <View
          style={{
            backgroundColor: theme.bg,
            borderRadius: 28,
            padding: 20,
            maxHeight: "88%",
            maxWidth: 460,
            width: "100%",
            alignSelf: "center",
            gap: 16,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "flex-start",
            }}
          >
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.cardTitle, { fontSize: 20 }]}>
                Choose your care role
              </Text>
              <Text style={{ fontSize: 13, color: theme.muted, marginTop: 2 }}>
                Experience MedBloom from any perspective.
              </Text>
            </View>
            <Touch
              label="Close role selector"
              onPress={onClose}
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                backgroundColor: "#F0F4F2",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="close" size={18} color={theme.ink} />
            </Touch>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ gap: 10, paddingBottom: 6 }}
          >
            {availableRoles
              .filter((r) => r !== "Patient")
              .map((r) => {
                const details = AUTH_ROLE_DETAILS[r];
                const isSelected = role === r;
                return (
                  <Touch
                    key={r}
                    label={"Select " + details.title}
                    selected={isSelected}
                    onPress={() => onSelect(r)}
                    style={{
                      padding: 14,
                      borderRadius: 16,
                      backgroundColor: isSelected ? "#F3F9F6" : "#FAFCFB",
                      borderWidth: 1.5,
                      borderColor: isSelected ? theme.green : "#E4EDE8",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <View
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 21,
                        backgroundColor: details.badgeColor,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon
                        name={details.icon}
                        size={20}
                        color={details.iconColor}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontWeight: "700",
                          fontSize: 15,
                          color: isSelected ? theme.green : theme.ink,
                        }}
                      >
                        {details.title}
                      </Text>
                      <Text
                        style={{
                          fontSize: 12,
                          color: theme.muted,
                          marginTop: 2,
                          lineHeight: 16,
                        }}
                      >
                        {details.description}
                      </Text>
                    </View>
                    <View
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 11,
                        borderWidth: 2,
                        borderColor: isSelected ? theme.green : "#CAD7CF",
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: isSelected
                          ? theme.green
                          : "transparent",
                      }}
                    >
                      {isSelected && (
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: "white",
                          }}
                        />
                      )}
                    </View>
                  </Touch>
                );
              })}
          </ScrollView>

          <Button
            title={`Continue as ${AUTH_ROLE_DETAILS[role].title}`}
            icon="arrow-forward"
            onPress={onClose}
          />
        </View>
      </View>
    </Modal>
  );
}

/** Shared sign-in landing UI rendered identically in both Local and Cloud modes. */
const portalText = (d: { portalTitle: string; portalSubtitle: string }) => (
  <View style={{ gap: 4 }}>
    <Text style={[styles.title, { fontSize: 20, lineHeight: 26 }]}>
      {d.portalTitle}
    </Text>
    <Body muted>{d.portalSubtitle}</Body>
  </View>
);

/** Shown instead of the Patient/Doctor switch on the staff (Verification Admin) login. */
function StaffSignInPanel() {
  return (
    <View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          padding: 12,
          borderRadius: 18,
          backgroundColor: "#F6F3FC",
          borderWidth: 1,
          borderColor: "#E6DEF5",
        }}
      >
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: 12,
            backgroundColor: "#EFEAF8",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="shield-checkmark-outline" size={20} color="#5E4391" />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 14, fontWeight: "800", color: theme.ink }}>
            Staff sign-in
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: theme.muted }}>
            Authorised reviewers only. Access is checked after you sign in.
          </Text>
        </View>
      </View>
    </View>
  );
}

export function AuthSignInShell({
  role,
  height,
  busy,
  actionsDisabled,
  googleTitle = "Continue with Google",
  notice,
  error,
  onDismissError,
  onRoleChange,
  onOpenMoreRoles,
  onAdminLogin,
  onGooglePress,
  onEmailPress,
  onCreateAccountPress,
  onHelpPress,
  footerNote,
  children,
}: {
  children?: React.ReactNode;
  role: Role;
  height: number;
  busy?: boolean;
  actionsDisabled?: boolean;
  googleTitle?: string;
  notice?: string;
  error?: string;
  onDismissError?: () => void;
  onRoleChange: (next: "Patient" | "Doctor") => void;
  onOpenMoreRoles: () => void;
  onAdminLogin?: () => void;
  onGooglePress: () => void;
  onEmailPress: () => void;
  onCreateAccountPress: () => void;
  onHelpPress: () => void;
  footerNote: string;
}) {
  const details = AUTH_ROLE_DETAILS[role];
  const disabled = Boolean(busy || actionsDisabled);
  const leaveStaffLogin = () => onRoleChange("Patient");
  // Android back on the staff login returns to patient & doctor sign-in instead of leaving the app.
  useEffect(() => {
    if (role !== "Admin") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onRoleChange("Patient");
      return true;
    });
    return () => sub.remove();
  }, [role, onRoleChange]);

  return (
    <>
      <AuthBrandHeader showMenu onAdminLogin={onAdminLogin} />
      <AuthHeroSection role={role} showImage={!error} height={height} />
      <Entrance>
        <Card style={{ borderRadius: 24, padding: 20, gap: 16 }}>
          <StableHeight
            variants={SWITCH_ROLES.map((r) => portalText(AUTH_ROLE_DETAILS[r]))}
          >
            <FadeOnChange id={role}>{portalText(details)}</FadeOnChange>
          </StableHeight>

          {role === "Admin" ? (
            <StaffSignInPanel />
          ) : (
            <RolePerspectiveSwitch
              value={role}
              disabled={busy}
              onChange={onRoleChange}
              caption={details.caption}
              rightActionLabel={
                role === "Patient"
                  ? undefined
                  : role === "Doctor"
                    ? "Other roles ▾"
                    : "Switch role ▾"
              }
              onRightAction={role === "Patient" ? undefined : onOpenMoreRoles}
            />
          )}

          {children}
          {!!notice && <Body muted>{notice}</Body>}

          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button
                title={busy ? "Opening…" : "Google"}
                label={googleTitle}
                outline
                leading={
                  <Image
                    source={require("../assets/google-g.png")}
                    accessibilityIgnoresInvertColors
                    style={{ width: 18, height: 18 }}
                    resizeMode="contain"
                  />
                }
                disabled={disabled}
                onPress={onGooglePress}
                style={{ flex: 1 }}
              />
              <Button
                title="Email"
                label="Continue with email"
                outline
                icon="mail-outline"
                disabled={disabled}
                onPress={onEmailPress}
                style={{ flex: 1 }}
              />
            </View>
            {role === "Admin" && (
              <Touch
                label="Back to patient and doctor sign-in"
                disabled={busy}
                onPress={leaveStaffLogin}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  paddingVertical: 8,
                }}
              >
                <Icon name="arrow-back" size={16} color={theme.green} />
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "700",
                    color: theme.green,
                  }}
                >
                  Back to patient & doctor sign-in
                </Text>
              </Touch>
            )}
          </View>

          {!!error && (
            <ErrorBanner message={error} onDismiss={onDismissError} />
          )}
        </Card>
      </Entrance>

      <View style={{ alignItems: "center", gap: 10 }}>
        {/* Reviewer accounts are authorised by MedBloom, never self-created. */}
        {role !== "Admin" && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: 14, color: theme.muted }}>
              New to MedBloom?
            </Text>
            <Touch
              label="Create a MedBloom account"
              disabled={disabled}
              onPress={onCreateAccountPress}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingVertical: 8,
                paddingHorizontal: 14,
                borderRadius: 999,
                backgroundColor: theme.mint,
                borderWidth: 1,
                borderColor: "#CFE9DE",
              }}
            >
              <Text
                style={{ fontSize: 13, fontWeight: "800", color: theme.green }}
              >
                Create account
              </Text>
              <Icon name="arrow-forward" size={14} color={theme.green} />
            </Touch>
          </View>
        )}
        <AuthFooter note={footerNote}>
          <Touch
            label="Sign-in help"
            onPress={onHelpPress}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingVertical: 4,
            }}
          >
            <Icon name="help-circle-outline" size={14} color={theme.green} />
            <Text
              style={{ fontSize: 12, fontWeight: "700", color: theme.green }}
            >
              Help
            </Text>
          </Touch>
        </AuthFooter>
      </View>
    </>
  );
}

/** One quiet footer line: any extra items (passed as children), the privacy note, then the credit, dot-separated. */
export function AuthFooter({
  note,
  children,
}: {
  note: string;
  children?: React.ReactNode;
}) {
  const quiet = { fontSize: 12, color: theme.muted };
  const items = [
    ...React.Children.toArray(children),
    <View
      key="note"
      style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
    >
      <Icon name="shield-checkmark-outline" size={13} color={theme.muted} />
      <Text style={quiet}>{note.replace(/\.$/, "")}</Text>
    </View>,
    <Text key="credit" style={quiet}>
      © {brand.company}
    </Text>,
  ];
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "center",
        columnGap: 8,
        rowGap: 4,
      }}
    >
      {items.map((item, i) => (
        <React.Fragment key={i}>
          {i > 0 && <Text style={[quiet, { opacity: 0.5 }]}>·</Text>}
          {item}
        </React.Fragment>
      ))}
    </View>
  );
}
