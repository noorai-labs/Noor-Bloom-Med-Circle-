import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import type { Store } from "../store";
import { createChatApi } from "./api";
import { readChoice, saveChoice } from "./consent";
import { createChat } from "./session";

export function useChat({ state: clinic, cloud }: Store) {
  const role = clinic.session?.role;
  const space = cloud?.spaceId ?? "";
  const userId = cloud?.userId ?? "";
  const token = cloud?.voice?.token;
  const remote =
    !!token && !!space && !!userId && (role === "Patient" || role === "Family");
  const chat = useMemo(
    () =>
      createChat({
        api: remote ? createChatApi(token!, space) : null,
        readConsent: async (version) =>
          (await readChoice("chat", userId, version)) === "yes",
        saveConsent: (version) => saveChoice("chat", userId, version, "yes"),
        newId: randomUUID,
      }),
    [remote, token, space, userId],
  );
  useEffect(() => {
    chat.start();
    const listener = AppState.addEventListener("change", (next) => {
      if (next === "active") chat.refresh();
    });
    return () => {
      listener.remove();
      chat.dispose();
    };
  }, [chat]);
  useFocusEffect(useCallback(() => chat.refresh(), [chat]));
  const state = useSyncExternalStore(chat.subscribe, chat.get, chat.get);
  return { chat, state, remote };
}
