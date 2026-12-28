import React from "react";
import {
  Image,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { router } from "expo-router";
import {
  Avatar,
  Body,
  Card,
  Chip,
  Icon,
  Skeleton,
  styles,
  theme,
  Touch,
} from "../components";
import { formatDate, nursing, type Visit } from "../clinic";
import { providerFor, type DisplayProvider } from "../provider-display";
import { useVisitStatus } from "./use-call-state";

const avatarSize = 52;
const cardStyles = StyleSheet.create({
  card: {
    backgroundColor: "white",
    borderColor: "#DCE8E3",
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 15,
    paddingBottom: 11,
    gap: 12,
  },
  portrait: {
    width: avatarSize,
    height: avatarSize,
    borderRadius: avatarSize / 2,
  },
  seal: {
    position: "absolute",
    right: -2,
    bottom: -1,
    width: 21,
    height: 21,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
    borderWidth: 2,
    borderColor: "white",
    backgroundColor: theme.green,
  },
  name: {
    color: theme.ink,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  subtitle: { fontSize: 13, lineHeight: 18, color: "#526A74" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#EAF0ED",
  },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginLeft: "auto",
    borderRadius: 24,
    backgroundColor: theme.mint,
    paddingHorizontal: 12,
    paddingVertical: 7,
    maxWidth: "100%",
  },
  actionText: {
    flexShrink: 1,
    color: "#0B6956",
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
  },
  modes: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    columnGap: 14,
    rowGap: 6,
  },
  mode: { color: "#344F56", fontSize: 12, lineHeight: 18, fontWeight: "600" },
});

export function CareListSkeleton() {
  return (
    <Card style={cardStyles.card}>
      <View style={styles.row}>
        <Skeleton
          width={avatarSize}
          height={avatarSize}
          borderRadius={avatarSize / 2}
        />
        <View style={{ flex: 1, gap: 8 }}>
          <Skeleton width="65%" height={16} />
          <Skeleton width="45%" height={12} />
        </View>
      </View>
      <View style={[cardStyles.footer, { justifyContent: "space-between" }]}>
        <Skeleton width="44%" height={14} />
        <Skeleton width={106} height={32} borderRadius={16} />
      </View>
    </Card>
  );
}

function CareListCard({
  name,
  providerId,
  subtitle,
  verified = false,
  photoUrl,
  badge,
  details,
  action,
  onPress,
  children,
}: {
  name: string;
  providerId?: string;
  subtitle: string;
  verified?: boolean;
  photoUrl?: string;
  badge?: string;
  details: string;
  action: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  const [failedPhoto, setFailedPhoto] = React.useState<string>();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 360;
  const stackBadge = compact || fontScale > 1.2;
  const status = badge ? (
    <Chip title={badge} style={{ alignSelf: "flex-start", maxWidth: "100%" }} />
  ) : null;
  const label = [name, verified && "Verified", badge, subtitle, details, action]
    .filter(Boolean)
    .join(", ");
  return (
    <Touch label={label} onPress={onPress}>
      <Card style={[cardStyles.card, compact && { paddingHorizontal: 12 }]}>
        <View style={styles.row}>
          <View>
            {photoUrl && failedPhoto !== photoUrl ? (
              <Image
                source={{ uri: photoUrl }}
                style={cardStyles.portrait}
                onError={() => setFailedPhoto(photoUrl)}
                accessible={false}
              />
            ) : (
              <Avatar
                providerId={providerId}
                name={name}
                size={avatarSize}
                circular
              />
            )}
            {verified && (
              <View style={cardStyles.seal}>
                <Icon name="checkmark" color="white" size={14} />
              </View>
            )}
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={cardStyles.name}>{name}</Text>
            <Text style={cardStyles.subtitle}>{subtitle}</Text>
            {stackBadge && status}
          </View>
          {!stackBadge && status}
        </View>
        <View style={cardStyles.footer}>
          {children}
          <View
            style={[
              cardStyles.action,
              compact && {
                backgroundColor: "transparent",
                paddingHorizontal: 0,
              },
            ]}
          >
            <Text style={cardStyles.actionText}>{action}</Text>
            <Icon name="arrow-forward" size={15} />
          </View>
        </View>
      </Card>
    </Touch>
  );
}

export function ProviderCard({ provider }: { provider: DisplayProvider }) {
  const { id, name, specialty, fee, publicPhotoUrl, rating } = provider;
  const years = provider.experienceYears ?? provider.experience;
  const modes = provider.modes?.length
    ? provider.modes
    : provider.kind === "Nurse" || nursing(id)
      ? ["in-person"]
      : ["in-person", "video"];
  const services = modes.map((mode) =>
    mode === "video"
      ? { label: "Video", icon: "videocam-outline" as const }
      : { label: "Home visit", icon: "home-outline" as const },
  );
  const price = fee > 0 ? `₹${fee}` : "";
  return (
    <CareListCard
      name={name}
      providerId={id}
      photoUrl={publicPhotoUrl}
      verified={provider.verified !== false}
      subtitle={
        years > 0
          ? `${specialty} · ${years} ${years === 1 ? "year" : "years"}`
          : specialty
      }
      badge={Number(rating) > 0 ? `★ ${rating}` : undefined}
      details={[...services.map(({ label }) => label), price]
        .filter(Boolean)
        .join(", ")}
      action="View profile"
      onPress={() =>
        router.push({ pathname: "/professional/[id]", params: { id } })
      }
    >
      <View style={cardStyles.modes}>
        {services.map(({ label, icon }) => (
          <View key={label} style={[styles.row, { gap: 5 }]}>
            <Icon name={icon} size={16} />
            <Text style={cardStyles.mode}>{label}</Text>
          </View>
        ))}
        {!!price && <Text style={cardStyles.mode}>{price}</Text>}
      </View>
    </CareListCard>
  );
}

export function VisitCard({
  visit,
  patientName,
}: {
  visit: Visit;
  patientName?: string;
}) {
  const provider = providerFor(visit);
  const { label } = useVisitStatus()(visit);
  const service =
    visit.service === "Online Consultation" ? "Video visit" : visit.service;
  const details = `${formatDate(visit.date)} · ${visit.time}${patientName && visit.reason ? ` · ${service}` : ""}`;
  return (
    <CareListCard
      name={patientName || provider.name}
      providerId={patientName ? undefined : provider.id}
      subtitle={
        patientName
          ? visit.reason || service
          : [
              provider.specialty,
              service,
              visit.frequency !== "One visit" ? visit.frequency : "",
            ]
              .filter(Boolean)
              .join(" · ")
      }
      badge={label}
      details={details}
      action={
        patientName && visit.status === "Requested"
          ? "Review request"
          : "View details"
      }
      onPress={() =>
        router.push({ pathname: "/visit/[id]", params: { id: visit.id } })
      }
    >
      <View style={[styles.row, { gap: 5, flexShrink: 1 }]}>
        <Icon name="calendar-outline" color={theme.green} size={15} />
        <Body
          style={{
            flexShrink: 1,
            fontSize: 12,
            lineHeight: 17,
            fontWeight: "500",
          }}
        >
          {details}
        </Body>
      </View>
    </CareListCard>
  );
}
