import React from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import {
  Avatar,
  Body,
  Card,
  Chip,
  Icon,
  type IconName,
  styles,
  theme,
  Touch,
} from "../components";
import { formatDate, type Visit } from "../clinic";
import { providerFor } from "../provider-display";

export function CareListCard({
  name,
  providerId,
  subtitle,
  badge,
  badgeIcon,
  action,
  onPress,
  children,
}: {
  name: string;
  providerId?: string;
  subtitle: string;
  badge: string;
  badgeIcon?: IconName;
  action: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Touch label={`${action}: ${name}, ${badge}`} onPress={onPress}>
      <Card
        style={[
          styles.row,
          {
            backgroundColor: "white",
            borderColor: "#BFD6CD",
            borderWidth: 1,
            borderRadius: 20,
            minHeight: 112,
            paddingHorizontal: 15,
            paddingVertical: 14,
            gap: 13,
          },
        ]}
      >
        <Avatar providerId={providerId} name={name} size={58} circular />
        <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
          <View
            style={[
              styles.row,
              { justifyContent: "space-between", flexWrap: "wrap", gap: 5 },
            ]}
          >
            <Text
              style={{
                flexShrink: 1,
                color: theme.ink,
                fontSize: 18,
                lineHeight: 23,
                fontWeight: "700",
                letterSpacing: -0.2,
              }}
            >
              {name}
            </Text>
            <Chip title={badge} icon={badgeIcon} />
          </View>
          <Body muted style={{ fontSize: 13, lineHeight: 18 }}>
            {subtitle}
          </Body>
          <View
            style={[
              styles.row,
              {
                justifyContent: "space-between",
                flexWrap: "wrap",
                columnGap: 10,
                rowGap: 6,
                marginTop: 4,
                paddingTop: 8,
                borderTopWidth: 1,
                borderTopColor: theme.border,
              },
            ]}
          >
            {children}
            <View style={[styles.row, { gap: 5, marginLeft: "auto" }]}>
              <Text
                style={{
                  color: theme.green,
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "700",
                }}
              >
                {action}
              </Text>
              <Icon name="arrow-forward" color={theme.green} size={13} />
            </View>
          </View>
        </View>
      </Card>
    </Touch>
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
  const service =
    visit.service === "Online Consultation" ? "Video visit" : visit.service;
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
      badge={visit.status}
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
          {formatDate(visit.date)} · {visit.time}
          {patientName && visit.reason ? ` · ${service}` : ""}
        </Body>
      </View>
    </CareListCard>
  );
}
