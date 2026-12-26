import React, { useEffect, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { formatDate, type Visit } from "../clinic";
import { Icon, theme, Touch } from "../components";
import { useClinic } from "../store";
import { LIVE_DESTINATIONS } from "../voice-live/use-live-voice";
import type { ChatOffer } from "./api";
import type { ChatCopy } from "./copy";
import type { Chat, ChatItem, OfferState } from "./session";

function ActionButton({
  title,
  onPress,
  danger,
  disabled,
  wide,
  largeText,
}: {
  title: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  wide?: boolean;
  largeText: boolean;
}) {
  return (
    <Touch
      label={title}
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.button,
        danger && { backgroundColor: theme.red },
        wide && styles.wide,
      ]}
    >
      <Text style={[styles.buttonText, largeText && { fontSize: 17 }]}>
        {title}
      </Text>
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
  const text = {
    fontSize: largeText ? 18 : 15,
    lineHeight: largeText ? 27 : 22,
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
      <View>
        <Text style={[styles.note, { fontSize: largeText ? 16 : 13 }]}>
          {copy.offerTitle}
        </Text>
        <Text style={[styles.strong, { fontSize: largeText ? 21 : 17 }]}>
          {offer.providerName}
        </Text>
      </View>
      {(
        [
          [
            "medkit-outline",
            [offer.kind, offer.specialty].filter(Boolean).join(" · "),
          ],
          [
            "calendar-outline",
            formatDate(offer.date) + ", " + offer.time,
          ],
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
      {!!result && (
        <Text
          accessibilityLiveRegion="polite"
          style={[
            styles.strong,
            text,
            { color: done ? theme.green : theme.red },
          ]}
        >
          {result}
        </Text>
      )}
      {reason === "needs_address" && !expired && (
        <ActionButton
          title={copy.addAddress}
          largeText={largeText}
          onPress={() => router.push("/edit-profile")}
        />
      )}
      {!done && !expired && !gone && (
        <ActionButton
          wide
          title={sending ? copy.sending : copy.confirm}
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
  };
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
      {item.voice && (
        <View
          accessible
          accessibilityLabel={
            copy.voice + (item.interrupted ? ", " + copy.interrupted : "")
          }
          style={styles.mark}
        >
          <Icon
            name="mic-outline"
            size={14}
            color={item.mine ? "white" : theme.muted}
          />
          {item.interrupted && (
            <Text style={[styles.note, note, item.mine && { color: "white" }]}>
              {copy.interrupted}
            </Text>
          )}
        </View>
      )}
      {item.emergency && (
        <>
          <ActionButton
            danger
            title={copy.call112}
            largeText={largeText}
            onPress={() => void Linking.openURL("tel:112").catch(() => {})}
          />
          <ActionButton
            title={copy.sos}
            largeText={largeText}
            onPress={() => router.push("/sos")}
          />
        </>
      )}
      {!item.mine &&
        item.actions?.map((action, i) => {
          if (action.type === "sos")
            return (
              <ActionButton
                key={i}
                danger
                title={copy.sos}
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
          const title = copy.open[action.screen as keyof ChatCopy["open"]];
          return title ? (
            <ActionButton
              key={i}
              title={title}
              largeText={largeText}
              onPress={() =>
                router.push(LIVE_DESTINATIONS[action.screen] as any)
              }
            />
          ) : null;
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

const styles = StyleSheet.create({
  button: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
    backgroundColor: theme.green,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
  },
  wide: { alignSelf: "stretch", alignItems: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 9 },
  buttonText: { fontSize: 14, fontWeight: "700", color: "white" },
  offer: {
    width: 280,
    maxWidth: "100%",
    gap: 9,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#CBE7DC",
    backgroundColor: theme.bg,
  },
  strong: { fontWeight: "700", color: theme.ink },
  body: { color: theme.ink },
  mark: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 },
  note: { color: theme.muted, flexShrink: 1 },
  problem: { gap: 4 },
  retry: {
    alignSelf: "flex-start",
    minHeight: 44,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 12,
    backgroundColor: theme.mint,
  },
  retryText: { color: theme.green, fontWeight: "700" },
});
