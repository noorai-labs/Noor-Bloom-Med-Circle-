import AsyncStorage from "@react-native-async-storage/async-storage";

export type ConsentKind = "chat" | "voice-text" | "voice-live";
export type ConsentChoice = "yes" | "no";

const memory = new Map<string, string>();
const storageKey = (kind: ConsentKind, userId: string) =>
  "bloom-consent:" + kind + ":" + userId;

export async function readChoice(
  kind: ConsentKind,
  userId: string,
  version: string,
): Promise<ConsentChoice | null> {
  const key = storageKey(kind, userId);
  const raw =
    memory.get(key) ?? (await AsyncStorage.getItem(key).catch(() => null));
  try {
    const saved = JSON.parse(raw || "null");
    return saved?.version === version &&
      (saved.choice === "yes" || saved.choice === "no")
      ? saved.choice
      : null;
  } catch {
    return null;
  }
}

export async function saveChoice(
  kind: ConsentKind,
  userId: string,
  version: string,
  choice: ConsentChoice,
) {
  const key = storageKey(kind, userId);
  const value = JSON.stringify({ version, choice });
  memory.set(key, value);
  await AsyncStorage.setItem(key, value).catch(() => {});
}
