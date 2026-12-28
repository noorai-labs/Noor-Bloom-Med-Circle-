import React, { useEffect, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { formatDate, type Visit } from "../clinic";
import {
  Icon,
  indicLine,
  theme,
  Touch,
  type IconName,
} from "../components";
import { useClinic } from "../store";
import { LIVE_DESTINATIONS } from "../voice-live/use-live-voice";
import type { ChatOffer } from "./api";
import type { ChatCopy } from "./copy";
import { SCREEN_ICONS } from "./icons";
import type { Chat, ChatItem, OfferState } from "./session";

function ActionButton({
  title,
  icon,
  arrow,
  onPress,
  danger,
  disabled,
  wide,
  largeText,
}: {
  title: string;
  icon: IconName;
  arrow?: boolean;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  wide?: boolean;
  largeText: boolean;
}) {
  const solid = danger || wide;
  return (
    <Touch
      label={title}
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.button,
        wide && styles.wide,
        danger && { backgroundColor: theme.red },
      ]}
    >
      <Icon name={icon} size={18} color={solid ? "white" : theme.deep} />
      <Text
        style={[
          styles.buttonText,
          solid && { color: "white" },
          largeText && { fontSize: 17 },
        ]}
      >
        {title}
      </Text>
      {arrow && <Icon name="arrow-forward" size={16} color={theme.deep} />}
    </Touch>
  );
}

function OfferCard({
  offer,
  progress,
  booked,
  now,
  copy,
  largeText,
  onConfirm,
}: {
  offer: ChatOffer;
  progress?: OfferState;
  booked?: Visit;
  now: () => number;
  copy: ChatCopy;
  largeText: boolean;
  onConfirm: () => void;
}) {
  const [timedOut, setTimedOut] = useState(() => offer.expiresAt <= now());
  useEffect(() => {
    const timer = setTimeout(
      () => setTimedOut(true),
      Math.max(0, offer.expiresAt - now()),
    );
    return () => clearTimeout(timer);
  }, [offer.expiresAt, now]);
  const done = progress?.state === "done" || !!booked;
  const sending = progress?.state === "sending";
  const reason = !done && progress?.state === "failed" ? progress.detail : "";
  const expired = !done && !sending && (timedOut || reason === "expired");
  const gone = reason === "unavailable";
  // Any line of the copy tells which script it is in.
  const small = {
    fontSize: largeText ? 16 : 13,
    lineHeight: largeText ? 23 : 19,
    ...indicLine(copy.retry, largeText ? 16 : 13),
  };
  const text = {
    fontSize: largeText ? 18 : 15,
    lineHeight: largeText ? 27 : 22,
    ...indicLine(copy.retry, largeText ? 18 : 15),
  };
  const result = done
    ? (booked?.status ?? progress?.detail) === "Confirmed"
      ? copy.confirmed
      : copy.requested
    : expired
      ? copy.expired
      : gone
        ? copy.slotGone
        : reason === "needs_address"
          ? copy.needsAddress
          : reason
            ? copy.confirmFailed
            : "";
  return (
    <View style={styles.offer}>
      <Text style={[styles.note, small]}>{copy.offerTitle}</Text>
      <View style={styles.row}>
        <View style={styles.tile}>
          <Icon name="medkit-outline" size={20} color={theme.deep} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.strong, { fontSize: largeText ? 20 : 17 }]}>
            {offer.providerName}
          </Text>
          <Text style={[styles.note, small]}>
            {[offer.kind, offer.specialty].filter(Boolean).join(" · ")}
          </Text>
        </View>
      </View>
      <View style={styles.facts}>
        {(
          [
            ["calendar-outline", formatDate(offer.date) + ", " + offer.time],
            ["chatbubble-ellipses-outline", offer.service],
            [
              "wallet-outline",
              offer.feeMinor === null
                ? copy.feeUnknown
                : offer.currency + " " + (offer.feeMinor / 100).toFixed(2),
            ],
          ] as const
        ).map(([icon, line]) =>
          line ? (
            <View key={icon} style={styles.row}>
              <Icon name={icon} size={18} />
              <Text style={[styles.body, text, { flex: 1 }]}>{line}</Text>
            </View>
          ) : null,
        )}
      </View>
      {!!result && (
        <View
          style={[
            styles.result,
            { backgroundColor: done ? theme.mint : "#FDF2F3" },
          ]}
        >
          <Icon
            name={done ? "checkmark-circle" : "alert-circle-outline"}
            size={19}
            color={done ? theme.deep : RED_TEXT}
          />
          <Text
            accessibilityLiveRegion="polite"
            style={[
              styles.strong,
              text,
              { flex: 1, color: done ? theme.deep : RED_TEXT },
            ]}
          >
            {result}
          </Text>
        </View>
      )}
      {reason === "needs_address" && !expired && (
        <ActionButton
          title={copy.addAddress}
          icon="location-outline"
          largeText={largeText}
          onPress={() => router.push("/edit-profile")}
        />
      )}
      {!done && !expired && !gone && (
        <ActionButton
          wide
          title={sending ? copy.sending : copy.confirm}
          icon="checkmark-circle-outline"
          disabled={sending}
          largeText={largeText}
          onPress={onConfirm}
        />
      )}
    </View>
  );
}

export function MessageExtras({
  item,
  latest,
  copy,
  largeText,
  now,
  offers,
  onConfirm,
  onRetry,
}: {
  item: ChatItem;
  latest: boolean;
  copy: ChatCopy;
  largeText: boolean;
  now: Chat["now"];
  offers: Record<string, OfferState>;
  onConfirm: (offerId: string) => void;
  onRetry: () => void;
}) {
  const { visits } = useClinic().state;
  const note = {
    fontSize: largeText ? 16 : 13,
    lineHeight: largeText ? 23 : 19,
    ...indicLine(copy.retry, largeText ? 16 : 13),
  };
  const screenButton = (name: string, key?: number) => {
    const screen = name as keyof ChatCopy["open"];
    const title = copy.open[screen];
    return title ? (
      <ActionButton
        key={key}
        title={title}
        icon={SCREEN_ICONS[screen]}
        arrow
        largeText={largeText}
        onPress={() => router.push(LIVE_DESTINATIONS[screen] as any)}
      />
    ) : null;
  };
  const deviceScreen = Object.keys(LIVE_DESTINATIONS).find(
    (name) => LIVE_DESTINATIONS[name] === item.device?.targetRoute,
  );
  const problem =
    item.state === "stopped"
      ? copy.stopped
      : item.state === "failed"
        ? item.problem === "stopped"
          ? copy.notAllowed
          : item.problem === "call_active"
            ? copy.callActive
            : item.problem === "busy"
              ? copy.busy
              : copy.failed
        : "";
  return (
    <>
      {item.interrupted && (
        <Text style={[styles.note, note, item.mine && { color: "white" }]}>
          {copy.interrupted}
        </Text>
      )}
      {item.emergency && (
        <>
          <ActionButton
            danger
            title={copy.call112}
            icon="call-outline"
            largeText={largeText}
            onPress={() => void Linking.openURL("tel:112").catch(() => {})}
          />
          <ActionButton
            title={copy.sos}
            icon="alert-circle-outline"
            largeText={largeText}
            onPress={() => router.push("/sos")}
          />
        </>
      )}
      {item.device?.targetRoute === "/sos" ? (
        <ActionButton
          danger
          title={copy.sos}
          icon="alert-circle-outline"
          largeText={largeText}
          onPress={() => router.push("/sos")}
        />
      ) : (
        deviceScreen && screenButton(deviceScreen)
      )}
      {!item.mine &&
        item.actions?.map((action, i) => {
          if (action.type === "sos")
            return (
              <ActionButton
                key={i}
                danger
                title={copy.sos}
                icon="alert-circle-outline"
                largeText={largeText}
                onPress={() => router.push("/sos")}
              />
            );
          if (action.type === "offer")
            return (
              <OfferCard
                key={action.offer.id}
                offer={action.offer}
                progress={offers[action.offer.id]}
                booked={visits.find(
                  (v) =>
                    v.providerId === action.offer.providerId &&
                    v.date === action.offer.date &&
                    v.time === action.offer.time &&
                    v.status !== "Cancelled",
                )}
                now={now}
                copy={copy}
                largeText={largeText}
                onConfirm={() => onConfirm(action.offer.id)}
              />
            );
          return screenButton(action.screen, i);
        })}
      {item.offline && <Text style={[styles.note, note]}>{copy.offline}</Text>}
      {!!problem && (
        <View style={styles.problem}>
          <Text accessibilityLiveRegion="polite" style={[styles.note, note]}>
            {problem}
          </Text>
          {latest && item.problem !== "stopped" && (
            <Touch label={copy.retry} onPress={onRetry} style={styles.retry}>
              <Icon name="refresh" size={16} />
              <Text style={[styles.retryText, note]}>{copy.retry}</Text>
            </Touch>
          )}
        </View>
      )}
    </>
  );
}

const RED_TEXT = "#A83344";
const styles = StyleSheet.create({
  button: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: theme.mint,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 22,
  },
  wide: { alignSelf: "stretch", backgroundColor: theme.green },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  buttonText: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "700",
    color: theme.deep,
  },
  offer: {
    width: 290,
    maxWidth: "100%",
    gap: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: theme.border,
  },
  tile: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.mint,
  },
  facts: {
    gap: 9,
    padding: 12,
    borderRadius: 16,
    backgroundColor: theme.bg,
  },
  result: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: 14,
  },
  strong: { fontWeight: "700", color: theme.ink },
  body: { color: theme.ink },
  note: { color: theme.muted, flexShrink: 1 },
  problem: { gap: 4 },
  retry: {
    alignSelf: "flex-start",
    minHeight: 44,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 22,
    backgroundColor: theme.mint,
  },
  retryText: { color: theme.deep, fontWeight: "700" },
});
