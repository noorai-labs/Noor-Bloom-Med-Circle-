import React from "react";
import { Text, View } from "react-native";
import { dayKey, doseCount, doseKey, doseTimes, knownFrequency, noReminders, type Medicine } from "../clinic";
import { Body, Button, Card, Icon, type IconName, styles, theme, Title, Touch } from "../components";
import { formatTime } from "./time-picker-field";

type DoseStatus = "Taken" | "Skipped" | "Pending";
const amber = { bg: "#FDF0C4", mark: "#EAB580", text: "#8A4B0F" };

function StatusPill({ status, scheduled }: { status?: string; scheduled: boolean }) {
  const taken = status === "Taken";
  const skipped = status === "Skipped";
  const color = taken ? theme.deep : skipped ? amber.text : theme.muted;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: taken ? theme.mint : skipped ? amber.bg : "#EEF2F4",
      }}
    >
      {(taken || skipped) && (
        <Icon name={taken ? "checkmark-circle" : "remove-circle"} size={14} color={color} />
      )}
      <Text style={{ fontSize: 12, fontWeight: "700", color }}>
        {taken || skipped ? status : scheduled ? "Pending" : "Not logged"}
      </Text>
    </View>
  );
}

/** The last seven days of one dose. Icons repeat the colours, so colour is never the only sign. */
function Week({ medicine, time }: { medicine: Medicine; time: string }) {
  return (
    <View style={{ flexDirection: "row" }}>
      {Array.from({ length: 7 }, (_, i) => {
        const day = new Date();
        day.setDate(day.getDate() - 6 + i);
        const status = medicine.logs[doseKey(dayKey(day), time, medicine)];
        const taken = status === "Taken";
        const skipped = status === "Skipped";
        const today = i === 6;
        return (
          <View
            key={i}
            accessible
            accessibilityLabel={`${today ? "Today" : day.toLocaleDateString("en-IN", { weekday: "long" })}: ${taken || skipped ? status : "not logged"}`}
            style={{ flex: 1, alignItems: "center", gap: 6 }}
          >
            <Text
              maxFontSizeMultiplier={1.2}
              style={{
                fontSize: 11,
                fontWeight: today ? "700" : "500",
                color: today ? theme.ink : theme.muted,
              }}
            >
              {day.toLocaleDateString("en-IN", { weekday: "short" })}
            </Text>
            <View
              style={{
                width: 26,
                height: 26,
                borderRadius: 13,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: today ? 2 : 0,
                borderColor: taken ? theme.green : skipped ? amber.mark : "#B9C6CC",
                backgroundColor: taken ? theme.green : skipped ? amber.mark : today ? "white" : theme.border,
              }}
            >
              {(taken || skipped) && (
                <Icon name={taken ? "checkmark" : "remove"} size={15} color={taken ? "white" : amber.text} />
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function MedicineCard({
  medicine,
  date,
  readonly,
  alertTimes,
  onDose,
  onArchive,
}: {
  medicine: Medicine;
  date: string;
  readonly: boolean;
  /** Alert times saved on this phone, for older medicines without their own times. */
  alertTimes?: string;
  onDose: (time: string, status: DoseStatus) => void;
  onArchive: () => void;
}) {
  const scheduled = doseCount(medicine.frequency) > 0;
  const known = knownFrequency(medicine.frequency);
  const details: [IconName, string][] = [
    ["repeat-outline", medicine.frequency],
    ["calendar-outline", medicine.duration],
  ];
  return (
    <Card style={{ backgroundColor: "white", gap: 14 }}>
      <View style={styles.row}>
        <View style={[styles.iconBox, { backgroundColor: theme.lilac }]}>
          <Icon name="medical-outline" color="#7960AD" />
        </View>
        <View style={{ flex: 1 }}>
          <Title small>{medicine.name}</Title>
          <Body muted>{medicine.dosage}</Body>
        </View>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 6 }}>
        {details.map(
          ([icon, text]) =>
            !!text && (
              <View key={icon} style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%" }}>
                <Icon name={icon} size={16} color={theme.muted} />
                <Body style={{ flexShrink: 1, fontSize: 13 }}>{text}</Body>
              </View>
            ),
        )}
      </View>

      {!!alertTimes && <Body muted>Saved alert times: {alertTimes}</Body>}
      {!known && <Body muted>{noReminders}</Body>}
      {doseTimes(medicine).length < doseCount(medicine.frequency) && (
        <Body style={{ color: amber.text }}>
          Incomplete schedule. Only saved times are tracked. Review this reminder before relying on it.
        </Body>
      )}

      {(scheduled ? doseTimes(medicine) : [""]).map((time) => {
        const status = medicine.logs[doseKey(date, time, medicine)];
        const logged = status === "Taken" || status === "Skipped";
        const name = time ? formatTime(time) : known ? "As needed" : "No set time";
        return (
          <View
            key={time}
            style={{
              gap: 14,
              padding: 14,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: theme.border,
              backgroundColor: theme.bg,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Icon name="time-outline" size={18} />
              <Text style={{ flex: 1, fontSize: 16, fontWeight: "700", color: theme.ink }}>{name}</Text>
              <StatusPill status={status} scheduled={!!time} />
            </View>
            {!logged && !readonly && (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button
                  title="Taken"
                  icon="checkmark"
                  label={`Mark taken, ${medicine.name}, ${name}`}
                  onPress={() => onDose(time, "Taken")}
                  style={{ flex: 1, paddingHorizontal: 8 }}
                />
                {!!time && (
                  <Button
                    title="Skipped"
                    outline
                    label={`Mark skipped, ${medicine.name}, ${name}`}
                    onPress={() => onDose(time, "Skipped")}
                    style={{ flex: 1, paddingHorizontal: 8 }}
                  />
                )}
              </View>
            )}
            {logged && !readonly && (
              <Button
                title="Undo"
                icon="arrow-undo-outline"
                secondary
                label={`Undo ${status}, ${medicine.name}, ${name}`}
                onPress={() => onDose(time, "Pending")}
              />
            )}
            <Week medicine={medicine} time={time} />
          </View>
        );
      })}

      {!readonly && (
        <Touch
          label={`Archive ${medicine.name}`}
          onPress={onArchive}
          style={{
            alignSelf: "center",
            minHeight: 44,
            paddingHorizontal: 14,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Icon name="archive-outline" size={17} color={theme.muted} />
          <Text style={{ fontSize: 14, fontWeight: "600", color: theme.muted }}>Archive medicine</Text>
        </Touch>
      )}
    </Card>
  );
}
