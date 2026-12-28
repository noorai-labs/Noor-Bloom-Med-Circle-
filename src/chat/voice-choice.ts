import AsyncStorage from "@react-native-async-storage/async-storage";

const memory = new Map<string, string>();
const storageKey = (userId: string, language: string) =>
  "bloom-voice:" + userId + ":" + language;

/** The voice this person picked for this language, or undefined for the default. */
export async function readVoice(userId: string, language: string) {
  const key = storageKey(userId, language);
  return (
    memory.get(key) ??
    (await AsyncStorage.getItem(key).catch(() => null)) ??
    undefined
  );
}

export async function saveVoice(userId: string, language: string, id: string) {
  const key = storageKey(userId, language);
  memory.set(key, id);
  await AsyncStorage.setItem(key, id).catch(() => {});
}
