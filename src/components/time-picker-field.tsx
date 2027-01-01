import React, { useState } from "react";
import { Keyboard, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Button, Icon, Label, styles, theme, Touch } from "../components";

const hours = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const minutes = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
const two = (value: number) => String(value).padStart(2, "0");
const startTime = 8 * 60;

/** Minutes since midnight, or null when the text is not a 24-hour HH:MM time. */
function parseTime(value: string) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

const showTime = (time: number) =>
  `${Math.floor(time / 60) % 12 || 12}:${two(time % 60)} ${time < 720 ? "AM" : "PM"}`;

/** 13:05 becomes 1:05 PM. Any other text is returned as it is. */
export function formatTime(value: string) {
  const time = parseTime(value);
  return time === null ? value : showTime(time);
}

function Option({
  title,
  label,
  selected,
  onPress,
}: {
  title: string;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Touch
      label={label}
      selected={selected}
      onPress={onPress}
      style={{
        flex: 1,
        minHeight: 42,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: selected ? theme.green : theme.border,
        backgroundColor: selected ? theme.green : "white",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        maxFontSizeMultiplier={1.3}
        style={{
          fontSize: 14,
          fontWeight: selected ? "700" : "600",
          color: selected ? "white" : theme.ink,
        }}
      >
        {title}
      </Text>
    </Touch>
  );
}

function StepButton({ by, onPress }: { by: 1 | -1; onPress: (by: number) => void }) {
  return (
    <Touch
      label={by < 0 ? "One minute earlier" : "One minute later"}
      onPress={() => onPress(by)}
      style={{
        width: 44,
        height: 44,
        borderRadius: 12,
        backgroundColor: "white",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name={by < 0 ? "remove" : "add"} size={20} />
    </Touch>
  );
}

function Grid({ children }: { children: React.ReactNode[] }) {
  return (
    <View style={{ gap: 6 }}>
      {[0, 6].map((start) => (
        <View key={start} style={{ flexDirection: "row", gap: 6 }}>
          {children.slice(start, start + 6)}
        </View>
      ))}
    </View>
  );
}

/** Picks a time of day. The value is 24-hour HH:MM and is shown as 8:00 AM. */
export function TimePickerField({
  label,
  value,
  onChange,
  placeholder = "Select time",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(startTime);
  const saved = parseTime(value);
  const hour = Math.floor(draft / 60);
  const minute = draft % 60;
  const afternoon = draft >= 720;
  const step = (by: number) => setDraft((draft + by + 1440) % 1440);
  const close = () => setOpen(false);

  return (
    <View style={{ gap: 8, width: "100%", minWidth: 0 }}>
      <Label>{label}</Label>
      <Touch
        label={`${label}: ${saved === null ? placeholder : showTime(saved)}`}
        onPress={() => {
          Keyboard.dismiss();
          setDraft(saved ?? startTime);
          setOpen(true);
        }}
        style={[
          styles.input,
          {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            borderColor: open ? theme.green : theme.border,
          },
        ]}
      >
        <View style={[styles.row, { flex: 1, gap: 10 }]}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              backgroundColor: theme.mint,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="time-outline" size={17} />
          </View>
          <Text
            style={{
              flexShrink: 1,
              fontSize: 16,
              color: saved === null ? "#94A3AD" : theme.ink,
              fontWeight: saved === null ? "400" : "600",
            }}
          >
            {saved === null ? placeholder : showTime(saved)}
          </Text>
        </View>
        <Icon name="chevron-down" size={18} color={theme.muted} />
      </Touch>

      <Modal
        visible={open}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={close}
      >
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            padding: 18,
          }}
        >
          <Pressable
            accessible={false}
            onPress={close}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: "rgba(15, 23, 42, 0.45)",
            }}
          />
          <View
            style={{
              width: "100%",
              maxWidth: 380,
              maxHeight: "92%",
              backgroundColor: theme.bg,
              borderRadius: 24,
              borderWidth: 1,
              borderColor: theme.border,
              elevation: 8,
            }}
          >
            <ScrollView
              style={{ flexGrow: 0 }}
              contentContainerStyle={{ padding: 18, gap: 14 }}
              showsVerticalScrollIndicator={false}
            >
              <View style={[styles.row, { justifyContent: "space-between" }]}>
                <Text style={[styles.cardTitle, { flex: 1 }]}>{label}</Text>
                <Touch
                  label="Close time selector"
                  onPress={close}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    backgroundColor: "#F1F5F9",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="close" size={18} color={theme.muted} />
                </Touch>
              </View>

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  backgroundColor: theme.mint,
                  borderRadius: 16,
                  padding: 8,
                }}
              >
                <StepButton by={-1} onPress={step} />
                <Text
                  accessibilityLiveRegion="polite"
                  maxFontSizeMultiplier={1.3}
                  style={{ fontSize: 28, fontWeight: "700", color: theme.ink }}
                >
                  {showTime(draft)}
                </Text>
                <StepButton by={1} onPress={step} />
              </View>

              <View style={{ flexDirection: "row", gap: 6 }}>
                <Option
                  title="AM"
                  label="AM, morning"
                  selected={!afternoon}
                  onPress={() => setDraft(draft % 720)}
                />
                <Option
                  title="PM"
                  label="PM, afternoon and evening"
                  selected={afternoon}
                  onPress={() => setDraft((draft % 720) + 720)}
                />
              </View>

              <View style={{ gap: 8 }}>
                <Label>Hour</Label>
                <Grid>
                  {hours.map((h) => (
                    <Option
                      key={h}
                      title={String(h)}
                      label={`Hour ${h}`}
                      selected={hour % 12 === h % 12}
                      onPress={() =>
                        setDraft((h % 12) * 60 + minute + (afternoon ? 720 : 0))
                      }
                    />
                  ))}
                </Grid>
              </View>

              <View style={{ gap: 8 }}>
                <Label>Minutes</Label>
                <Grid>
                  {minutes.map((m) => (
                    <Option
                      key={m}
                      title={two(m)}
                      label={`${m} minutes`}
                      selected={minute === m}
                      onPress={() => setDraft(hour * 60 + m)}
                    />
                  ))}
                </Grid>
              </View>

              <Button
                title="Set time"
                onPress={() => {
                  onChange(`${two(hour)}:${two(minute)}`);
                  close();
                }}
              />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}
