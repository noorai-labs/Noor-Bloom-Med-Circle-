import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSharedValue } from "react-native-reanimated";
import { allowMicrophone } from "../voice-live/media";
import type { VoiceLanguage } from "../voice-types";
import { readDictationLanguage, saveDictationLanguage } from "./choice";
import { createDictation } from "./dictation";
import { engine } from "./engine";
import { chatDictation, type DictationLanguage } from "./packs";

/** Speech to text for the message box. Leaving the screen, the app or the account releases the microphone. */
export function useDictation(userId: string, chatLanguage: VoiceLanguage) {
  const level = useSharedValue(0);
  const [dictation] = useState(() =>
    createDictation(engine, allowMicrophone, (rms) => level.set(rms)),
  );
  const state = useSyncExternalStore(
    dictation.subscribe,
    dictation.get,
    dictation.get,
  );
  const [picked, setPicked] = useState<DictationLanguage | null>();
  const followed = chatDictation(chatLanguage);
  const language = picked ?? followed;
  const known = picked !== undefined;

  useEffect(() => {
    let current = true;
    void readDictationLanguage(userId).then(
      (code) => current && setPicked(code),
    );
    return () => {
      current = false;
    };
  }, [userId]);
  useEffect(() => {
    const listener = AppState.addEventListener("change", (next) =>
      dictation.setActive(next !== "background"),
    );
    return () => listener.remove();
  }, [dictation]);
  useFocusEffect(
    useCallback(
      () => () => void dictation.cancel(),
      // A new account must not inherit a microphone that is on.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [dictation, userId],
    ),
  );
  // The speech files arrive in the background, so the microphone is ready when it is needed.
  useFocusEffect(
    useCallback(() => {
      if (known) void dictation.prepare(language);
    }, [dictation, known, language]),
  );

  return {
    dictation,
    level,
    state,
    language,
    /** Picking the chat's own language follows the chat again. */
    pick(code: DictationLanguage) {
      const next = code === followed ? null : code;
      setPicked(next);
      void saveDictationLanguage(userId, next);
    },
  };
}
