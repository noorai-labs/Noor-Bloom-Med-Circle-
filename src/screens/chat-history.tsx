import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import {
  Confirm,
  Empty,
  Icon,
  indicLine,
  Screen,
  Skeleton,
  styles as shared,
  theme,
  Touch,
} from "../components";
import type { Conversation } from "../chat/api";
import { COPY, normalizeVoiceLanguage, type ChatCopy } from "../chat/copy";
import { groupByDay } from "../chat/days";
import type { Chat } from "../chat/session";
import { useChat } from "../chat/use-chat";
import { useClinic } from "../store";
import type { VoiceLanguage } from "../voice-types";

const CHAT = "/(tabs)/assistant";
const toChat = () =>
  router.canGoBack() ? router.back() : router.replace(CHAT);

export function ChatHistoryScreen() {
  const { state: clinic, ready } = useClinic();
  const { chat, state, remote } = useChat();
  const params = useLocalSearchParams<{ lang?: string; large?: string }>();
  const language = normalizeVoiceLanguage(
    params.lang ?? clinic.profile?.language,
  );
  const copy = COPY[language];
  if (ready && clinic.session && !remote) return <Redirect href={CHAT} />;
  return (
    <Screen
      title={copy.history}
      back={CHAT}
      maxWidth={660}
      headerAction={
        <Touch
          label={copy.newChat}
          onPress={() => {
            chat.newChat();
            toChat();
          }}
          style={shared.iconButton}
        >
          <Icon name="create-outline" />
        </Touch>
      }
    >
      <HistoryList
        chat={chat}
        currentId={state.conversationId}
        replying={state.busy}
        days={state.config?.retentionDays}
        copy={copy}
        language={language}
        largeText={params.large === "1"}
      />
    </Screen>
  );
}

function HistoryList({
  chat,
  currentId,
  replying,
  days,
  copy,
  language,
  largeText,
}: {
  chat: Chat;
  currentId: string | null;
  replying: boolean;
  days?: number;
  copy: ChatCopy;
  language: VoiceLanguage;
  largeText: boolean;
}) {
  const { notify } = useClinic();
  const [rows, setRows] = useState<Conversation[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [deleting, setDeleting] = useState<Conversation | "all" | null>(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(() => {
    let open = true;
    chat.list().then(
      (list) => open && setRows(list),
      () => open && setFailed(true),
    );
    return () => {
      open = false;
    };
  }, [chat]);
  useEffect(load, [load]);
  // A chat whose first reply was still running is missing from the first list.
  const missing =
    !replying &&
    !!currentId &&
    !!rows &&
    !rows.some((row) => row.id === currentId);
  useEffect(() => (missing ? load() : undefined), [missing, load]);

  async function openChat(id: string) {
    setBusy(id);
    try {
      if (await chat.openConversation(id)) toChat();
    } catch {
      notify(copy.historyFailed + " " + copy.checkConnection, "error");
    } finally {
      setBusy("");
    }
  }
  async function remove() {
    const target = deleting;
    setDeleting(null);
    if (!target) return;
    setBusy(target === "all" ? target : target.id);
    try {
      await chat.remove(target === "all" ? undefined : target.id);
      setRows((list) =>
        target === "all"
          ? []
          : (list?.filter((row) => row.id !== target.id) ?? null),
      );
    } catch {
      notify(copy.deleteFailed, "error");
    } finally {
      setBusy("");
    }
  }

  if (!rows && failed)
    return (
      <Empty
        icon="cloud-offline-outline"
        title={copy.historyFailed}
        body={copy.checkConnection}
        action={copy.retry}
        onPress={() => {
          setFailed(false);
          load();
        }}
      />
    );
  if (!rows)
    return (
      <View style={[styles.card, { marginTop: 32 }]}>
        {[72, 54, 64, 40].map((width, i) => (
          <View key={width} style={[styles.loading, i > 0 && styles.line]}>
            <Skeleton width={`${width}%`} />
            <Skeleton width="24%" height={12} />
          </View>
        ))}
      </View>
    );
  const kept = days ? copy.keptFor(days) : "";
  if (!rows.length)
    return (
      <Empty
        icon="chatbubbles-outline"
        title={copy.noHistory}
        body={kept}
        action={copy.newChat}
        onPress={() => {
          chat.newChat();
          toChat();
        }}
      />
    );

  // Any line of the copy tells which script it is in.
  const small = {
    fontSize: largeText ? 16 : 13,
    lineHeight: largeText ? 23 : 19,
    ...indicLine(copy.retry, largeText ? 16 : 13),
  };
  const groups = groupByDay(rows, chat.now());
  return (
    <View style={{ gap: 24 }}>
      {(["today", "yesterday", "older"] as const).map(
        (day) =>
          groups[day].length > 0 && (
            <View key={day} style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={[styles.day, small]}>
                {copy[day]}
              </Text>
              <View style={styles.card}>
                {groups[day].map((row, i) => {
                  const current = row.id === currentId;
                  const title = row.title || copy.untitled;
                  const when = new Date(row.lastActiveAt).toLocaleString(
                    language,
                    {
                      ...(day === "older" && {
                        day: "numeric",
                        month: "short",
                      }),
                      hour: "numeric",
                      minute: "2-digit",
                    },
                  );
                  return (
                    <View
                      key={row.id}
                      style={[
                        styles.row,
                        i > 0 && styles.line,
                        current && { backgroundColor: theme.mint },
                      ]}
                    >
                      <Touch
                        label={[title, when, current && copy.openNow]
                          .filter(Boolean)
                          .join(", ")}
                        selected={current}
                        disabled={!!busy}
                        onPress={() => void openChat(row.id)}
                        style={styles.open}
                      >
                        <Text
                          numberOfLines={2}
                          style={[
                            styles.title,
                            largeText && { fontSize: 19, lineHeight: 27 },
                            indicLine(title, largeText ? 19 : 16),
                          ]}
                        >
                          {title}
                        </Text>
                        <Text style={[{ color: theme.muted }, small]}>
                          {when}
                          {current && (
                            <Text style={styles.now}>
                              {"  ·  " + copy.openNow}
                            </Text>
                          )}
                        </Text>
                      </Touch>
                      {busy === row.id ? (
                        <ActivityIndicator
                          color={theme.green}
                          style={styles.trash}
                        />
                      ) : (
                        <Touch
                          label={copy.deleteChat + ": " + title}
                          disabled={!!busy}
                          onPress={() => setDeleting(row)}
                          style={styles.trash}
                        >
                          <Icon
                            name="trash-outline"
                            color={theme.muted}
                            size={18}
                          />
                        </Touch>
                      )}
                    </View>
                  );
                })}
              </View>
            </View>
          ),
      )}
      <View style={{ alignItems: "center", gap: 4 }}>
        {!!kept && <Text style={[styles.kept, small]}>{kept}</Text>}
        <Touch
          label={copy.deleteAll}
          disabled={!!busy}
          onPress={() => setDeleting("all")}
          style={styles.deleteAll}
        >
          <Text style={[styles.deleteAllText, small]}>{copy.deleteAll}</Text>
        </Touch>
      </View>
      <Confirm
        visible={!!deleting}
        danger
        title={deleting === "all" ? copy.deleteAll : copy.deleteChat}
        body={deleting === "all" ? copy.deleteAllBody : copy.deleteOneBody}
        confirm={copy.deleteConfirm}
        cancel={copy.cancel}
        onConfirm={() => void remove()}
        onClose={() => setDeleting(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  day: { color: theme.muted, fontWeight: "600", paddingHorizontal: 4 },
  card: {
    backgroundColor: "white",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.border,
    overflow: "hidden",
  },
  line: { borderTopWidth: 1, borderTopColor: theme.border },
  loading: { gap: 10, padding: 16, minHeight: 68 },
  row: { flexDirection: "row", alignItems: "center", paddingRight: 6 },
  open: {
    flex: 1,
    minHeight: 68,
    justifyContent: "center",
    gap: 2,
    paddingVertical: 12,
    paddingLeft: 16,
    paddingRight: 8,
  },
  title: {
    color: theme.ink,
    fontSize: 16,
    lineHeight: 23,
    fontWeight: "600",
  },
  now: { color: theme.green, fontWeight: "700" },
  trash: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  kept: { color: theme.muted, textAlign: "center" },
  deleteAll: {
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  deleteAllText: { color: theme.red, fontWeight: "600" },
});
