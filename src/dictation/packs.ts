import type { VoiceLanguage } from "../voice-types";

// Moving to newer models: change the revision, sizes and hashes together, and the
// library commit in modules/dictation/android/build-tinyasr.sh if the models need it.
const MODELS =
  "https://huggingface.co/TelegramMessenger/TinyASR/resolve/688bb321efd4609a4ff1378647faba0a6ce4e48e/models/";

export type PackFile = {
  name: string;
  url: string;
  bytes: number;
  sha256: string;
};
const file = (name: string, bytes: number, sha256: string): PackFile => ({
  name,
  url: MODELS + name + ".gz",
  bytes,
  sha256,
});

export const VAD = file(
  "silero_vad.onnx",
  1936861,
  "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
);
const english = file(
  "en-ru-uk.tzf",
  33400935,
  "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
);
const hindi = file(
  "hi-mr-ur.tzf",
  31845582,
  "e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed",
);
const bengali = file(
  "bn.tzf",
  35834382,
  "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791",
);
const south = file(
  "ta-te-kn-ml.tzf",
  38749394,
  "650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853",
);
const gujarati = file(
  "gu-bn-pa-si-or-as.tzf",
  38290793,
  "5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d",
);

export const DICTATION_LANGUAGES = [
  { code: "en", label: "English", nativeLabel: "English", model: english },
  { code: "hi", label: "Hindi", nativeLabel: "हिन्दी", model: hindi },
  { code: "ur", label: "Urdu", nativeLabel: "اردو", model: hindi },
  { code: "mr", label: "Marathi", nativeLabel: "मराठी", model: hindi },
  { code: "bn", label: "Bengali", nativeLabel: "বাংলা", model: bengali },
  { code: "ta", label: "Tamil", nativeLabel: "தமிழ்", model: south },
  { code: "te", label: "Telugu", nativeLabel: "తెలుగు", model: south },
  { code: "kn", label: "Kannada", nativeLabel: "ಕನ್ನಡ", model: south },
  { code: "ml", label: "Malayalam", nativeLabel: "മലയാളം", model: south },
  { code: "gu", label: "Gujarati", nativeLabel: "ગુજરાતી", model: gujarati },
  { code: "pa", label: "Punjabi", nativeLabel: "ਪੰਜਾਬੀ", model: gujarati },
  { code: "or", label: "Odia", nativeLabel: "ଓଡ଼ିଆ", model: gujarati },
  { code: "as", label: "Assamese", nativeLabel: "অসমীয়া", model: gujarati },
] as const;
export const ALL_MODELS = [...new Set(DICTATION_LANGUAGES.map((l) => l.model))];
export type DictationLanguage = (typeof DICTATION_LANGUAGES)[number]["code"];

export const languageOf = (code: DictationLanguage) =>
  DICTATION_LANGUAGES.find((l) => l.code === code)!;

export const chatDictation = (language: VoiceLanguage) =>
  language.slice(0, 2) as DictationLanguage;
