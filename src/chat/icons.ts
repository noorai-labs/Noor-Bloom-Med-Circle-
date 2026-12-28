import type { IconName } from "../components";
import { getFollowUps } from "../voice-context-engine";
import { COPY, type ChatCopy } from "./copy";
import type { VoiceLanguage } from "../voice-types";

export const SCREEN_ICONS: Record<keyof ChatCopy["open"], IconName> = {
  home: "home-outline",
  appointments: "calendar-outline",
  medicines: "medical-outline",
  records: "documents-outline",
  discover: "search-outline",
  profile: "person-outline",
  support: "help-circle-outline",
};

const plan = "sunny-outline";
const allergy = "warning-outline";
const advice = "document-text-outline";
const { appointments, medicines, discover } = SCREEN_ICONS;
// Same order as the questions in getFollowUps, which every language shares.
const FOLLOW_UP_ICONS = {
  medicine: [plan, allergy, appointments],
  appointment: [medicines, advice, discover],
  records: [advice, allergy, medicines],
  booking: [appointments, medicines, plan],
  general: [plan, medicines, appointments],
} as const;
const byText = new Map<string, IconName>();
for (const language of Object.keys(COPY) as VoiceLanguage[])
  for (const group of Object.keys(
    FOLLOW_UP_ICONS,
  ) as (keyof typeof FOLLOW_UP_ICONS)[])
    getFollowUps(group, language).forEach((text, i) =>
      byText.set(text, FOLLOW_UP_ICONS[group][i]),
    );
export const followUpIcon = (text: string) =>
  byText.get(text) ?? "chatbubble-outline";
