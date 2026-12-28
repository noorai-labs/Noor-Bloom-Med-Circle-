import React, { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, {
  FadeInDown,
  FadeInLeft,
  FadeInRight,
  LinearTransition,
} from "react-native-reanimated";
import {
  Avatar,
  Button,
  Chip,
  Chips,
  Icon,
  Label,
  styles,
  theme,
  useReducedMotion,
} from "../components";
import { DayChips, TimeChip } from "../components/slot-chips";
import {
  formatFee,
  groupSlots,
  longDay,
  type SlotOption,
  type SlotPick,
} from "./booking";
import type { LiveOffer } from "./use-live-voice";

export const voiceCard = {
  backgroundColor: "white",
  borderColor: "#CBE7DC",
  borderWidth: 1,
  borderRadius: 22,
  padding: 16,
  gap: 12,
} as const;

/** Scrolls its card into view when it appears, moves or changes step. */
export function InView({
  scroll,
  step,
  children,
}: {
  scroll: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  step?: string;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  const top = useRef(-1);
  useEffect(() => {
    if (top.current >= 0)
      scroll.current?.scrollTo({ y: top.current, animated: !reduced });
  }, [step, scroll, reduced]);
  return (
    <View
      onLayout={({ nativeEvent: { layout } }) => {
        const y = Math.max(0, layout.y - 12);
        if (y === top.current) return;
        top.current = y;
        scroll.current?.scrollTo({ y, animated: !reduced });
      }}
    >
      {children}
    </View>
  );
}

export function StatusCard({
  tone,
  text,
  largeText,
}: {
  tone: "success" | "warning";
  text: string;
  largeText: boolean;
}) {
  const success = tone === "success";
  const color = success ? theme.deep : "#92400E";
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      style={[
        voiceCard,
        local.status,
        success
          ? { backgroundColor: theme.mint }
          : { backgroundColor: "#FFFBEB", borderColor: "#FDE68A" },
      ]}
    >
      <Icon
        name={success ? "checkmark-circle" : "information-circle"}
        size={24}
        color={color}
      />
      <Text
        style={{
          flex: 1,
          color,
          fontWeight: "600",
          fontSize: largeText ? 18 : 15,
          lineHeight: largeText ? 26 : 22,
        }}
      >
        {text}
      </Text>
    </View>
  );
}

export function BookingCard({
  slots,
  offer,
  picking,
  answering,
  largeText,
  onPick,
  onAnswer,
}: {
  slots: SlotOption[] | null;
  offer: LiveOffer | null;
  picking: SlotPick | null;
  answering: "yes" | "no" | null;
  largeText: boolean;
  onPick: (pick: SlotPick) => void;
  onAnswer: (answer: "yes" | "no") => void;
}) {
  const reduced = useReducedMotion();
  const [who, setWho] = useState("");
  const [date, setDate] = useState("");
  const [visit, setVisit] = useState("");

  const people = groupSlots(slots ?? []);
  const person = people.find((p) => p.key === who) ?? people[0];
  const day = person?.days.find((d) => d.date === date) ?? person?.days[0];
  const service =
    day?.services.find((s) => s === (picking?.service ?? visit)) ??
    day?.services[0] ??
    "";
  const title = [styles.cardTitle, largeText && local.titleLarge];
  const body = [
    styles.body,
    { color: theme.muted },
    largeText && local.bodyLarge,
  ];

  return (
    <Animated.View
      entering={reduced ? undefined : FadeInDown.duration(260)}
      layout={reduced ? undefined : LinearTransition.duration(240)}
      style={[voiceCard, { overflow: "hidden" }]}
    >
      {offer ? (
        <Animated.View
          key="confirm"
          entering={reduced ? undefined : FadeInRight.duration(240)}
          style={local.step}
        >
          <Text
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            style={title}
          >
            Check this appointment request
          </Text>
          <View style={styles.row}>
            <Avatar name={String(offer.providerName ?? "")} size={44} circular />
            <View style={local.grow}>
              <Text style={title}>{String(offer.providerName ?? "")}</Text>
              {!!offer.kind && <Text style={body}>{String(offer.kind)}</Text>}
            </View>
          </View>
          {[
            ["Day", longDay(offer.date)],
            ["Time", String(offer.time ?? "")],
            ["Visit type", String(offer.service ?? "")],
            ["Fee", formatFee(offer)],
          ].map(
            ([name, value]) =>
              !!value && (
                <View key={name} style={local.detail}>
                  <Text style={body}>{name}</Text>
                  <Text
                    style={[
                      styles.body,
                      local.value,
                      largeText && local.bodyLarge,
                    ]}
                  >
                    {value}
                  </Text>
                </View>
              ),
          )}
          <Button
            title="Yes, send request"
            loading={answering === "yes"}
            loadingTitle="Sending…"
            disabled={!!answering}
            onPress={() => onAnswer("yes")}
          />
          <Button
            title="Change time"
            secondary
            disabled={!!answering}
            onPress={() => onAnswer("no")}
          />
        </Animated.View>
      ) : person && day ? (
        <Animated.View
          key="slots"
          entering={reduced ? undefined : FadeInLeft.duration(240)}
          style={local.step}
        >
          {people.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 8 }}
            >
              {people.map((p) => (
                <Chip
                  key={p.key}
                  title={p.name}
                  active={p === person}
                  onPress={() => !picking && setWho(p.key)}
                />
              ))}
            </ScrollView>
          )}
          <View style={styles.row}>
            <Avatar name={person.name} size={44} circular />
            <View style={local.grow}>
              <Text style={title}>{person.name}</Text>
              <Text style={body}>{person.specialty}</Text>
            </View>
          </View>
          {day.services.length > 1 && (
            <>
              <Label>VISIT TYPE</Label>
              <Chips
                values={day.services}
                value={service}
                onChange={(next) => !picking && setVisit(next)}
              />
            </>
          )}
          <Label>CHOOSE A DAY</Label>
          <DayChips
            days={person.days.map((d) => d.date)}
            value={day.date}
            onChange={setDate}
            disabled={!!picking}
          />
          <Label>CHOOSE A TIME</Label>
          <View style={styles.wrap}>
            {day.times.map((time) => {
              const pending =
                picking?.option === day.option && picking.time === time;
              return (
                <TimeChip
                  key={time}
                  time={time}
                  selected={pending}
                  pending={pending}
                  disabled={!!picking && !pending}
                  largeText={largeText}
                  onPress={() => onPick({ option: day.option, time, service })}
                />
              );
            })}
          </View>
        </Animated.View>
      ) : (
        <Text accessibilityLiveRegion="polite" style={body}>
          No open times were found. Please ask Bloom for another day or another
          professional.
        </Text>
      )}
    </Animated.View>
  );
}

const local = StyleSheet.create({
  status: { flexDirection: "row", alignItems: "center" },
  step: { gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  titleLarge: { fontSize: 20, lineHeight: 28 },
  bodyLarge: { fontSize: 17, lineHeight: 25 },
  detail: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  value: { flexShrink: 1, textAlign: "right", fontWeight: "600" },
});
