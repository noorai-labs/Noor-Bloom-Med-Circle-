import AsyncStorage from "@react-native-async-storage/async-storage";
import { DICTATION_LANGUAGES, type DictationLanguage } from "./packs";

const storageKey = (userId: string) => "bloom-dictation:" + userId;

/** The dictation language this person picked, or null to follow the chat. */
export async function readDictationLanguage(userId: string) {
  const saved = await AsyncStorage.getItem(storageKey(userId)).catch(
    () => null,
  );
  return DICTATION_LANGUAGES.find((l) => l.code === saved)?.code ?? null;
}

export async function saveDictationLanguage(
  userId: string,
  code: DictationLanguage | null,
) {
  const key = storageKey(userId);
  await (
    code ? AsyncStorage.setItem(key, code) : AsyncStorage.removeItem(key)
  ).catch(() => {});
}
