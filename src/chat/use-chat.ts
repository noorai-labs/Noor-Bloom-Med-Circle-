import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import { useClinic } from "../store";
import { createChatApi } from "./api";
import { readChoice, saveChoice } from "./consent";
import { createChat, type Chat } from "./session";

const ChatContext = createContext<{ chat: Chat; remote: boolean } | null>(null);

/** One chat per account and care space, shared by every chat screen. It stays idle until a screen uses it. */
export function ChatProvider({ children }: { children: ReactNode }) {
  const { state: clinic, cloud } = useClinic();
  const role = clinic.session?.role;
  const space = cloud?.spaceId ?? "";
  const userId = cloud?.userId ?? "";
  const token = cloud?.voice?.token;
  const remote =
    !!token && !!space && !!userId && (role === "Patient" || role === "Family");
  const value = useMemo(
    () => ({
      remote,
      chat: createChat({
        api: remote ? createChatApi(token!, space) : null,
        readConsent: async (version) =>
          (await readChoice("chat", userId, version)) === "yes",
        saveConsent: (version) => saveChoice("chat", userId, version, "yes"),
        newId: randomUUID,
      }),
    }),
    // A signed-out or changed role must not inherit the previous chat in demo mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [remote, token, space, userId, role],
  );
  const { chat } = value;
  useEffect(() => {
    const listener = AppState.addEventListener("change", (next) => {
      if (next === "active") chat.refresh();
    });
    return () => {
      listener.remove();
      chat.dispose();
    };
  }, [chat]);
  return createElement(ChatContext.Provider, { value }, children);
}

export function useChat() {
  const value = useContext(ChatContext);
  if (!value) throw new Error("useChat needs ChatProvider.");
  const { chat, remote } = value;
  useEffect(() => chat.start(), [chat]);
  useFocusEffect(useCallback(() => chat.refresh(), [chat]));
  const state = useSyncExternalStore(chat.subscribe, chat.get, chat.get);
  return { chat, state, remote };
}
