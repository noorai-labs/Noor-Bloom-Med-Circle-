import React, { useState } from "react";
import { Text, View } from "react-native";
import { knownFrequency, noReminders } from "../clinic";
import { Body, Field, Label, theme, Touch } from "../components";

const OTHER = "Other schedule";
const rows = [["Once daily", "Twice daily"], ["Three times daily", "As needed"], [OTHER]];

export function FrequencyPicker({ value, onChange, wording = "" }: {
  value: string;
  onChange: (frequency: string) => void;
  wording?: string;
}) {
  const [other, setOther] = useState(false);
  const selected = rows.flat().includes(value) ? value : other ? OTHER : "";
  return (
    <View style={{ gap: 8 }}>
      <Label>FREQUENCY</Label>
      {!!wording && <Body>Prescription says: {wording}</Body>}
      {rows.map((row) => (
        <View key={row[0]} style={{ flexDirection: "row", gap: 8 }}>
          {row.map((item) => {
            const active = selected === item;
            return (
              <Touch
                key={item}
                label={item}
                selected={active}
                onPress={() => {
                  if (active) return;
                  setOther(item === OTHER);
                  onChange(item === OTHER ? wording : item);
                }}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  paddingHorizontal: 10,
                  borderRadius: 14,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: active ? theme.green : "white",
                  borderWidth: 1,
                  borderColor: active ? theme.green : theme.border,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: 13,
                    fontWeight: "600",
                    color: active ? "white" : theme.ink,
                    textAlign: "center",
                  }}
                >
                  {item}
                </Text>
              </Touch>
            );
          })}
        </View>
      ))}
      {selected === OTHER && (
        <Field label="Schedule as prescribed" value={value} onChange={onChange} placeholder="e.g. Once weekly" />
      )}
      {selected === OTHER && !knownFrequency(value) && <Body muted>{noReminders}</Body>}
      {value === "As needed" && <Body muted>No recurring reminder. Log use when needed.</Body>}
    </View>
  );
}
