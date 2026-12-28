import { doseTimes, doseCount, type Medicine } from "./clinic";
export type ReminderPreferences = {
  enabled: boolean;
  showNames: boolean;
  medicines: Record<string, { enabled: boolean; times: string[] }>;
};
export const defaultReminderPreferences: ReminderPreferences = {
  enabled: false,
  showNames: false,
  medicines: {},
};
export type ReminderPlan = {
  identifier: string;
  medicineId?: string;
  hour: number;
  minute: number;
  title: string;
  body: string;
  owner: string;
  signature: string;
};
export type ReminderAccount = {
  /** null in the local demo, "" when signed out. */
  userId: string | null;
  ready: boolean;
  role: string;
  /** Set once a patient's care space has loaded. */
  identity: string;
};
export function parseReminderTimes(value: string): string[] {
  const values = value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  if (
    !values.length ||
    values.length > 6 ||
    values.some((v) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(v))
  )
    throw new Error(
      "Enter 1 to 6 times in 24-hour format, for example 08:00, 20:00.",
    );
  return [...new Set(values)].sort();
}
export function reminderTimes(
  medicine: Medicine,
  prefs: ReminderPreferences,
): string[] {
  const configured = prefs.medicines[medicine.id];
  if (!doseCount(medicine.frequency ?? "")) return [];
  if (configured && !medicine.times) return configured.times;
  return doseTimes(medicine).filter((time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time));
}
export function buildReminderPlan(
  owner: string,
  medicines: Medicine[],
  prefs: ReminderPreferences,
): ReminderPlan[] {
  if (!owner || !prefs.enabled) return [];
  const groups = new Map<string, Medicine[]>();
  for (const medicine of medicines) {
    if (!medicine.active || prefs.medicines[medicine.id]?.enabled === false)
      continue;
    for (const time of [...new Set(reminderTimes(medicine, prefs))]) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
        throw new Error(
          "A medicine has an invalid reminder time. Edit its alert times.",
        );
      const group = groups.get(time);
      if (group) group.push(medicine);
      else groups.set(time, [medicine]);
    }
  }
  const plan: ReminderPlan[] = [];
  for (const [time, group] of groups) {
    const names = group.map((medicine) => medicine.name);
    const medicineId = group.length === 1 ? group[0].id : undefined;
    const [hour, minute] = time.split(":").map(Number);
    const title = "MedBloom medicine reminder";
    const label = names.join(", ");
    const body = prefs.showNames && label.length <= 160
      ? "Time for " + label + ". Follow your prescribed instructions."
      : names.length === 1
        ? "It is time for your scheduled medicine. Open MedBloom to view your routine."
        : `You have ${names.length} medicines scheduled at ${time}. Open MedBloom to view your routine.`;
    plan.push({
      identifier: `bloom-med:${owner}:${time}`,
      hour,
      minute,
      title,
      body,
      owner,
      medicineId,
      signature: JSON.stringify([hour, minute, title, body, medicineId]),
    });
  }
  if (plan.length > 48)
    throw new Error(
      "This phone supports up to 48 MedBloom daily alerts. Reduce the number of alert times.",
    );
  return plan;
}
/** Alarms stay while the account is loading or unreachable; only a known sign-out, account, space or role change removes them. */
export function alarmsMustGo(
  owner: string | null,
  now: ReminderAccount,
): boolean {
  if (now.userId === "") return true;
  if (now.identity) return !!owner && owner !== now.identity;
  if (now.role) return now.ready;
  if (now.userId) return !!owner && !owner.startsWith(`cloud:${now.userId}:`);
  return now.ready;
}
export function readReminderPreferences(
  raw: string | null,
): ReminderPreferences {
  if (!raw) return { ...defaultReminderPreferences, medicines: {} };
  try {
    const input = JSON.parse(raw);
    const medicines: ReminderPreferences["medicines"] = {};
    for (const [id, value] of Object.entries(input.medicines || {})) {
      const v = value as { enabled?: boolean; times?: unknown };
      if (Array.isArray(v.times) && v.times.every((t) => typeof t === "string"))
        medicines[id] = {
          enabled: v.enabled !== false,
          times: parseReminderTimes(v.times.join(",")),
        };
    }
    return {
      enabled: input.enabled === true,
      showNames: input.showNames === true,
      medicines,
    };
  } catch {
    return { ...defaultReminderPreferences, medicines: {} };
  }
}
