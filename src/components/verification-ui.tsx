import React from "react";
import { Text, View } from "react-native";
import { Body, Icon, type IconName, styles, theme, Title, Touch } from "../components";

export type Tone = "good" | "info" | "warn" | "bad";
const tones: Record<Tone, { bg: string; border: string; text: string; icon: string }> = {
  good: { bg: theme.mint, border: "#CDEBE0", text: theme.deep, icon: theme.green },
  info: { bg: "#EEF4FF", border: "#D9E5FB", text: "#2F4F86", icon: "#3C66AD" },
  warn: { bg: "#FFFBEB", border: "#FDE68A", text: "#8A4B0F", icon: "#8A4B0F" },
  bad: { bg: "#FEF2F2", border: "#F8D3D3", text: "#9B1C1C", icon: "#B91C24" },
};

export function StatusPill({ title, tone }: { title: string; tone: Tone }) {
  const color = tones[tone];
  return (
    <View
      style={{
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: tone === "warn" ? "#FDF0C4" : color.bg,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: "700", color: color.text }}>{title}</Text>
    </View>
  );
}

export function StatusNotice({
  tone,
  icon,
  title,
  children,
}: {
  tone: Tone;
  icon: IconName;
  title?: string;
  children?: React.ReactNode;
}) {
  const color = tones[tone];
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        gap: 10,
        padding: 13,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: color.border,
        backgroundColor: color.bg,
      }}
    >
      <Icon name={icon} size={21} color={color.icon} />
      <View style={{ flex: 1, gap: 2 }}>
        {!!title && <Body style={{ fontWeight: "700" }}>{title}</Body>}
        {typeof children === "string" ? (
          <Body style={{ fontSize: 13, lineHeight: 20, color: "#4F626C" }}>{children}</Body>
        ) : (
          children
        )}
      </View>
    </View>
  );
}

export function SectionHead({
  icon,
  title,
  body,
  right,
}: {
  icon: IconName;
  title: string;
  body?: string;
  right?: React.ReactNode;
}) {
  return (
    <View style={[styles.row, { gap: 12 }]}>
      <View style={[styles.iconBox, { width: 44, height: 44, borderRadius: 14 }]}>
        <Icon name={icon} />
      </View>
      <View style={{ flex: 1 }}>
        <Title small>{title}</Title>
        {!!body && <Body muted style={{ fontSize: 13, lineHeight: 19 }}>{body}</Body>}
      </View>
      {right}
    </View>
  );
}

export function DocumentRow({
  name,
  disabled,
  onOpen,
  onRemove,
}: {
  name: string;
  disabled?: boolean;
  onOpen?: () => void;
  onRemove?: () => void;
}) {
  const content = (
    <>
      <View style={[styles.iconBox, { width: 40, height: 40, borderRadius: 12 }]}>
        <Icon name="document-text-outline" size={20} />
      </View>
      <View style={{ flex: 1 }}>
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={{ fontSize: 14, fontWeight: "600", color: theme.ink }}
        >
          {name}
        </Text>
        <Body muted style={{ fontSize: 12, lineHeight: 18 }}>{onOpen ? "Tap to open" : "Ready to send"}</Body>
      </View>
    </>
  );
  const row = {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: "white",
  } as const;
  if (onOpen)
    return (
      <Touch label={"Open " + name} disabled={disabled} onPress={onOpen} style={row}>
        {content}
        <Icon name="chevron-forward" size={18} color={theme.muted} />
      </Touch>
    );
  return (
    <View style={row}>
      {content}
      {onRemove && (
        <Touch
          label={"Remove " + name}
          disabled={disabled}
          onPress={onRemove}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="trash-outline" size={19} color="#B91C24" />
        </Touch>
      )}
    </View>
  );
}

/** Steps joined by a line. Steps before `current` are done. */
export function Steps({ steps, current }: { steps: string[]; current?: number }) {
  return (
    <View>
      {steps.map((step, index) => {
        const done = current !== undefined && index < current;
        const waiting = current !== undefined && index > current;
        const last = index === steps.length - 1;
        return (
          <View
            key={step}
            accessible
            accessibilityLabel={`Step ${index + 1}${done ? ", done" : index === current ? ", now" : ""}: ${step}`}
            style={{ flexDirection: "row", gap: 12 }}
          >
            <View style={{ alignItems: "center" }}>
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  borderWidth: waiting ? 1.5 : 0,
                  borderColor: theme.green,
                  backgroundColor: waiting ? "transparent" : theme.green,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {done ? (
                  <Icon name="checkmark" size={16} color="white" />
                ) : (
                  <Text
                    maxFontSizeMultiplier={1.2}
                    style={{ color: waiting ? theme.green : "white", fontSize: 12, fontWeight: "700" }}
                  >
                    {index + 1}
                  </Text>
                )}
              </View>
              {!last && <View style={{ flex: 1, width: 2, minHeight: 12, backgroundColor: done ? theme.green : "#BFE0D5" }} />}
            </View>
            <View style={{ flex: 1, paddingTop: 2, paddingBottom: last ? 0 : 12 }}>
              <Body style={{ fontWeight: index === current ? "700" : "400" }}>{step}</Body>
            </View>
          </View>
        );
      })}
    </View>
  );
}
