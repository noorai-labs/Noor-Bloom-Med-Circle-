import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import { unregisterForNotificationsAsync } from "expo-notifications";
import { CloudError, cloudRequest } from "./cloud-api";
import type { ReminderPreferences } from "./reminder-plan";
export type ReminderSnapshot = {
  preferences: ReminderPreferences | null;
  revision: number;
};
export type ReminderDevice = {
  id: string;
  mode: "local" | "server" | "off";
  timezone: string;
  ownerTag: string;
  token?: string;
};
export type CloudReminderControls = {
  read: () => Promise<ReminderSnapshot>;
  save: (
    preferences: ReminderPreferences,
    revision: number,
  ) => Promise<{ revision: number }>;
  register: (device: ReminderDevice) => Promise<void>;
  test: (id: string) => Promise<void>;
};
const registrationKey = "bloom-server-reminder-registration-v1";
export async function reminderDeviceId(owner: string) {
  const key = "bloom-reminder-device:" + owner;
  const old = await AsyncStorage.getItem(key);
  if (old) return old;
  const id = randomUUID();
  await AsyncStorage.setItem(key, id);
  return id;
}
export const markReminderRegistration = () =>
  AsyncStorage.setItem(registrationKey, "yes");
export async function revokeServerReminders(token: string) {
  try {
    await cloudRequest(token, "/v1/reminders/revoke-session", {
      method: "POST",
      body: "{}",
    });
  } catch (error) {
    if (!(error instanceof CloudError && error.status === 404)) {
      // The server still holds this phone's push token, so cancel the token itself. Not awaited: sign-out must not wait on the network.
      void unregisterForNotificationsAsync().catch(() => {});
      throw error;
    }
  }
  await AsyncStorage.removeItem(registrationKey);
}
