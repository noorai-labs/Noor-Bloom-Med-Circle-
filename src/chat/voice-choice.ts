import AsyncStorage from "@react-native-async-storage/async-storage";
import { SUPPORTED_VOICE_LANGUAGES } from "../voice-adapter";
import type { VoiceChoice } from "../voice-live/api";

const memory = new Map<string, string>();
const storageKey = (userId: string, language: string) =>
  "bloom-voice:" + userId + ":" + language;

/** The language this person picked for voice calls, or undefined to follow the chat. */
export async function readVoiceLanguage(userId: string) {
  const saved = await readVoice(userId, "language");
  return SUPPORTED_VOICE_LANGUAGES.find((l) => l.code === saved)?.code;
}

export const saveVoiceLanguage = (userId: string, language: string) =>
  saveVoice(userId, "language", language);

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

// The provider gives no gender for these, so this is the measured pitch of their samples.
const PITCH: Record<string, "high" | "low" | undefined> = {
  nila: "high",
  chaitra: "high",
  sahana: "high",
  arun: "low",
  chetan: "low",
  darshan: "low",
  srinath: "low",
};
const pitchOf = ({ id, gender }: VoiceChoice) =>
  gender ? (gender === "female" ? "high" : "low") : PITCH[id];

/**
 * The voice to show in a language, or undefined for its default. Languages have different voices, so the one
 * listened to last stays if it can, then the one saved for this language, then one that sounds similar.
 * A saved default gives way to the similar one: falling back to Bloom felt like losing the choice.
 */
export function voiceFor(
  options: VoiceChoice[],
  saved?: string,
  heard?: VoiceChoice,
) {
  const pitch = heard && pitchOf(heard);
  return (
    options.find((v) => v.id === heard?.id) ??
    options.find((v) => v.id === saved) ??
    options.find((v) => pitch && pitchOf(v) === pitch)
  );
}
