import React from "react";
import { ActivityIndicator, ScrollView, Text } from "react-native";
import { styles, theme, Touch } from "../components";
import { formatDate } from "../clinic";

export function DayChips({
  days,
  value,
  onChange,
  disabled,
}: {
  days: string[];
  value: string;
  onChange: (day: string) => void;
  disabled?: boolean;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 9, paddingVertical: 4 }}
    >
      {days.map((d) => {
        const obj = new Date(d + "T12:00:00");
        const selected = value === d;
        return (
          <Touch
            key={d}
            label={formatDate(d)}
            selected={selected}
            disabled={disabled}
            onPress={() => onChange(d)}
            style={{
              width: 66,
              borderRadius: 17,
              paddingVertical: 14,
              alignItems: "center",
              gap: 7,
              backgroundColor: selected ? theme.green : "white",
              borderWidth: 1,
              borderColor: selected ? theme.green : theme.border,
            }}
          >
            <Text
              style={{ color: selected ? "#CDEFE5" : theme.muted, fontSize: 11 }}
            >
              {obj.toLocaleDateString("en-IN", { weekday: "short" })}
            </Text>
            <Text
              style={{
                fontSize: 20,
                fontWeight: "700",
                color: selected ? "white" : theme.ink,
              }}
            >
              {obj.getDate()}
            </Text>
            <Text
              style={{ color: selected ? "#CDEFE5" : theme.muted, fontSize: 10 }}
            >
              {obj.toLocaleDateString("en-IN", { month: "short" })}
            </Text>
          </Touch>
        );
      })}
    </ScrollView>
  );
}

export function TimeChip({
  time,
  selected,
  booked,
  pending,
  disabled,
  largeText,
  onPress,
}: {
  time: string;
  selected: boolean;
  booked?: boolean;
  pending?: boolean;
  disabled?: boolean;
  largeText?: boolean;
  onPress: () => void;
}) {
  const color = booked ? theme.muted : selected ? "white" : theme.green;
  return (
    <Touch
      disabled={booked || disabled}
      label={time + (booked ? " · Booked" : pending ? ", please wait" : "")}
      selected={selected}
      onPress={onPress}
      style={[
        styles.chip,
        {
          minHeight: 44,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: booked
            ? theme.border
            : selected
              ? theme.green
              : "#75B7AA",
          backgroundColor: selected ? theme.green : "transparent",
          flexDirection: "row",
          gap: 6,
        },
      ]}
    >
      {pending && <ActivityIndicator size="small" color={color} />}
      <Text
        style={{
          color,
          fontWeight: selected ? "700" : "600",
          fontVariant: ["tabular-nums"],
          fontSize: largeText ? 16 : 12,
        }}
      >
        {time}
        {booked ? " · Booked" : ""}
      </Text>
    </Touch>
  );
}
