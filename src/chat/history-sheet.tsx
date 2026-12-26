import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Body,
  Button,
  Confirm,
  Icon,
  styles as shared,
  theme,
  Title,
  Touch,
  useReducedMotion,
} from "../components";
import type { VoiceLanguage } from "../voice-types";
import type { Conversation } from "./api";
import type { ChatCopy } from "./copy";
import type { Chat } from "./session";

export function HistorySheet({
  chat,
  currentId,
  copy,
  language,
  largeText,
  onClose,
}: {
  chat: Chat;
  currentId: string | null;
  copy: ChatCopy;
  language: VoiceLanguage;
  largeText: boolean;
  onClose: () => void;
}) {
  const reduced = useReducedMotion();
  const [rows, setRows] = useState<Conversation[] | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<Conversation | "all" | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let open = true;
    chat.list().then(
      (list) => open && setRows(list),
      () => open && setError(copy.historyFailed),
    );
    return () => {
      open = false;
    };
  }, [chat, copy]);

  async function openChat(id: string) {
    setBusy(true);
    setError("");
    try {
      if (await chat.openConversation(id)) onClose();
    } catch {
      setError(copy.historyFailed);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    const target = deleting;
    setDeleting(null);
    if (!target) return;
    setBusy(true);
    setError("");
    try {
      await chat.remove(target === "all" ? undefined : target.id);
      setRows((list) =>
        target === "all"
          ? []
          : (list?.filter((row) => row.id !== target.id) ?? null),
      );
    } catch {
      setError(copy.deleteFailed);
    } finally {
      setBusy(false);
    }
  }
  const text = {
    fontSize: largeText ? 18 : 15,
    lineHeight: largeText ? 26 : 21,
  };
  return (
    <Modal
      visible
      transparent
      animationType={reduced ? "none" : "slide"}
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <SafeAreaView edges={["bottom"]} style={styles.sheet}>
          <View style={shared.row}>
            <View style={{ flex: 1 }}>
              <Title style={{ fontSize: 22 }}>{copy.history}</Title>
            </View>
            <Touch
              label={copy.close}
              onPress={onClose}
              style={shared.iconButton}
            >
              <Icon name="close" color={theme.ink} />
            </Touch>
          </View>
          <Button
            title={copy.newChat}
            icon="add"
            onPress={() => {
              chat.newChat();
              onClose();
            }}
          />
          {!!error && (
            <Text
              accessibilityLiveRegion="polite"
              style={[text, { color: theme.red }]}
            >
              {error}
            </Text>
          )}
          {!rows && !error && <ActivityIndicator color={theme.green} />}
          {rows?.length === 0 && <Body muted>{copy.noHistory}</Body>}
          <ScrollView style={{ flexShrink: 1 }}>
            {rows?.map((row) => {
              const title = row.title || copy.untitled;
              const when = new Date(row.lastActiveAt).toLocaleString(language, {
                day: "numeric",
                month: "short",
                hour: "numeric",
                minute: "2-digit",
              });
              return (
                <View key={row.id} style={styles.item}>
                  <Touch
                    label={title + ", " + when}
                    selected={row.id === currentId}
                    disabled={busy}
                    onPress={() => void openChat(row.id)}
                    style={styles.open}
                  >
                    <Text
                      numberOfLines={2}
                      style={[
                        text,
                        {
                          fontWeight: "600",
                          color: row.id === currentId ? theme.green : theme.ink,
                        },
                      ]}
                    >
                      {title}
                    </Text>
                    <Text style={{ color: theme.muted, fontSize: 13 }}>
                      {when}
                    </Text>
                  </Touch>
                  <Touch
                    label={copy.deleteChat + ": " + title}
                    disabled={busy}
                    onPress={() => setDeleting(row)}
                    style={styles.trash}
                  >
                    <Icon name="trash-outline" color={theme.red} size={20} />
                  </Touch>
                </View>
              );
            })}
          </ScrollView>
          {!!rows?.length && (
            <Button
              title={copy.deleteAll}
              outline
              icon="trash-outline"
              disabled={busy}
              onPress={() => setDeleting("all")}
            />
          )}
        </SafeAreaView>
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
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    backgroundColor: "#142A3866",
  },
  sheet: {
    width: "100%",
    maxWidth: 600,
    maxHeight: "85%",
    padding: 20,
    gap: 14,
    backgroundColor: theme.bg,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  open: {
    flex: 1,
    minHeight: 56,
    justifyContent: "center",
    paddingVertical: 8,
  },
  trash: {
    width: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
