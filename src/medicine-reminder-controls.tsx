import React, { useState } from "react";
import { Linking, Modal, Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Body, Button, Card, Field, Icon, type IconName, styles, Title, theme, Touch } from "./components";
import { useMedicineReminders } from "./medicine-reminders";
import { parseReminderTimes, reminderTimes } from "./reminder-plan";
import type { Medicine } from "./clinic";

const amber = "#8A4B0F";

/** The app's own messages are written for people. Errors from the phone's system are not. */
function readable(message: string) {
  return /call to function|exception|caused by|native module/i.test(message)
    ? "Reminders could not be changed on this phone. Do not rely on alerts for now. Check your phone’s notification settings, then try again."
    : message;
}

function Notice({ text, problem }: { text: string; problem: boolean }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        gap: 10,
        padding: 12,
        borderRadius: 14,
        backgroundColor: problem ? "#FEF7E0" : theme.mint,
      }}
    >
      <Icon
        name={problem ? "alert-circle-outline" : "checkmark-circle-outline"}
        size={19}
        color={problem ? amber : theme.green}
      />
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: problem ? amber : theme.deep }}>{text}</Text>
    </View>
  );
}

function OptionRow({
  icon,
  title,
  body,
  disabled,
  onPress,
  on,
}: {
  icon: IconName;
  title: string;
  body?: string;
  disabled?: boolean;
  onPress: () => void;
  /** Set for a switch. Leave out for a row that is tapped. */
  on?: boolean;
}) {
  const content = (
    <>
      <View style={[styles.iconBox, { width: 38, height: 38, borderRadius: 12 }]}>
        <Icon name={icon} size={19} />
      </View>
      <View style={{ flex: 1 }}>
        <Body style={{ fontWeight: "700" }}>{title}</Body>
        {!!body && <Body muted style={{ fontSize: 13, lineHeight: 19 }}>{body}</Body>}
      </View>
    </>
  );
  const row = { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 10, opacity: disabled ? 0.45 : 1 } as const;
  if (on === undefined)
    return (
      <Touch label={title} disabled={disabled} onPress={onPress} style={row}>
        {content}
        <Icon name="chevron-forward" size={18} color={theme.muted} />
      </Touch>
    );
  return (
    <View style={row}>
      {content}
      <Switch
        accessibilityLabel={title}
        value={on}
        disabled={disabled}
        onValueChange={onPress}
        trackColor={{ false: "#D9E2E5", true: theme.green }}
        thumbColor="white"
      />
    </View>
  );
}

/** One line on the Medicines page. Settings that are rarely needed open in a panel. */
export function ReminderSettings() {
  const reminders = useMedicineReminders();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const { enabled, showNames } = reminders.prefs;
  const online = reminders.delivery === "server";
  const web = Platform.OS === "web";
  async function act(action: () => Promise<void>, success = "") {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setFailed(false);
      setMessage(success);
    } catch (e) {
      setFailed(true);
      setMessage(
        e instanceof Error ? e.message : "Could not update reminders.",
      );
    } finally {
      setBusy(false);
    }
  }
  const openSettings = () =>
    void Linking.openSettings().catch(() => {
      setFailed(true);
      setMessage("Open your phone Settings and allow notifications for this app.");
    });
  const status = web
    ? "Available in the mobile app"
    : !reminders.ready
      ? reminders.status
      : !enabled
        ? "Off. Turn on to get an alert at each dose time."
        : reminders.blocked
          ? "Blocked in your phone settings"
          : reminders.error
            ? "On, but not working on this phone"
          : reminders.count
            ? `On · ${reminders.count} ${reminders.count === 1 ? "alert" : "alerts"} a day`
            : "On · no alert times set";
  // While reminders are off, a scheduling problem is only shown after someone tries to turn them on.
  const problem = enabled || !reminders.ready ? reminders.error : "";
  const noticeText = !!(message || problem) && (
    <Notice text={readable(message || problem)} problem={!message || failed} />
  );
  const warn = enabled && (reminders.blocked || !!reminders.error);
  const toggle = (value: boolean) => void act(() => reminders.setEnabled(value));
  const divider = { height: 1, backgroundColor: theme.border };
  return (
    <Card style={{ backgroundColor: "white", paddingVertical: 14, gap: 8 }}>
      <View style={styles.row}>
        <View style={styles.iconBox}>
          <Icon name={enabled && !warn ? "notifications" : "notifications-outline"} />
        </View>
        <View style={{ flex: 1 }}>
          <Title small>Reminders</Title>
          <Body muted style={{ fontSize: 13, lineHeight: 19, ...(warn && { color: amber }) }}>
            {status}
          </Body>
        </View>
        <Switch
          accessibilityLabel="Medicine reminders"
          value={enabled}
          disabled={web || !reminders.ready || busy}
          onValueChange={toggle}
          trackColor={{ false: "#D9E2E5", true: theme.green }}
          thumbColor="white"
        />
      </View>
      {!open && noticeText}
      {reminders.blocked && (
        <Button title="Open phone settings" icon="settings-outline" secondary onPress={openSettings} />
      )}
      {!web && (
        <>
          <View style={divider} />
          <Touch
            label="Reminder options"
            onPress={() => {
              setMessage("");
              setOpen(true);
            }}
            style={{
              minHeight: 44,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: "600", color: theme.green }}>Reminder options</Text>
            <Icon name="chevron-forward" size={18} color={theme.green} />
          </Touch>
        </>
      )}

      <Modal
        visible={open}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        onRequestClose={() => setOpen(false)}
      >
        <View style={{ flex: 1, justifyContent: "flex-end", alignItems: "center" }}>
          <Pressable
            accessible={false}
            onPress={() => setOpen(false)}
            style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "#142A3866" }}
          />
          <View
            style={{
              width: "100%",
              maxWidth: 600,
              maxHeight: "88%",
              backgroundColor: theme.bg,
              borderTopLeftRadius: 30,
              borderTopRightRadius: 30,
            }}
          >
            <View
              style={{
                width: 40,
                height: 4,
                borderRadius: 4,
                marginTop: 12,
                backgroundColor: "#D3DDE1",
                alignSelf: "center",
              }}
            />
            <ScrollView
              style={{ flexGrow: 0 }}
              contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 14 }}
            >
              <View style={[styles.row, { justifyContent: "space-between" }]}>
                <View style={{ flex: 1 }}>
                  <Title small>Reminder options</Title>
                </View>
                <Touch
                  label="Close reminder options"
                  onPress={() => setOpen(false)}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    backgroundColor: "#F1F5F9",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="close" size={18} color={theme.muted} />
                </Touch>
              </View>
              <Card style={{ backgroundColor: "white", paddingVertical: 6, gap: 0 }}>
                <OptionRow
                  icon="notifications-outline"
                  title="Medicine reminders"
                  body={status}
                  on={enabled}
                  disabled={busy || !reminders.ready}
                  onPress={() => toggle(!enabled)}
                />
              </Card>
              {open && noticeText}
              <Card style={{ backgroundColor: "white", paddingVertical: 6, gap: 0 }}>
                <OptionRow
                  icon="eye-outline"
                  title="Show medicine names"
                  body={
                    showNames
                      ? "Names can appear on your lock screen."
                      : "Alerts do not say which medicine it is."
                  }
                  on={showNames}
                  disabled={busy || !enabled}
                  onPress={() => void act(() => reminders.setShowNames(!showNames))}
                />
                {reminders.cloudSupported && (
                  <>
                    <View style={divider} />
                    <OptionRow
                      icon="cloud-outline"
                      title="Send alerts online"
                      body={
                        online
                          ? "This phone needs internet to get alerts."
                          : "Off. Alerts come from this phone and work offline."
                      }
                      on={online}
                      disabled={busy || !enabled}
                      onPress={() => void act(() => reminders.setDelivery(online ? "local" : "server"))}
                    />
                  </>
                )}
                <View style={divider} />
                <OptionRow
                  icon="paper-plane-outline"
                  title="Send a test alert"
                  disabled={busy || !enabled}
                  onPress={() =>
                    void act(
                      reminders.test,
                      online
                        ? "Test alert requested. It should arrive soon if your phone allows notifications."
                        : "A test alert will arrive in about 5 seconds.",
                    )
                  }
                />
              </Card>
              <Card style={{ backgroundColor: "white", paddingVertical: 6, gap: 0 }}>
                {reminders.cloudSupported && (
                  <>
                    <OptionRow
                      icon="sync-outline"
                      title="Sync now"
                      body={reminders.cloudStatus}
                      disabled={busy || !reminders.ready}
                      onPress={() => void act(reminders.refresh)}
                    />
                    <View style={divider} />
                  </>
                )}
                <OptionRow icon="settings-outline" title="Phone notification settings" onPress={openSettings} />
              </Card>
              <Body muted style={{ fontSize: 13, lineHeight: 19 }}>
                Alerts repeat every day until you turn them off or archive the medicine. They follow this phone’s time
                zone. Battery saving can delay them.
              </Body>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </Card>
  );
}
export function MedicineAlertTimes({ medicine }: { medicine: Medicine }) {
  const reminders = useMedicineReminders();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const times = reminderTimes(medicine, reminders.prefs);
  const enabled = reminders.prefs.medicines[medicine.id]?.enabled !== false;
  async function save(enabledValue: boolean) {
    setBusy(true);
    setError("");
    try {
      await reminders.saveMedicine(
        medicine.id,
        editing ? parseReminderTimes(value) : times,
        enabledValue,
      );
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save alert times.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <View
      style={{
        gap: 8,
        borderTopWidth: 1,
        borderColor: theme.border,
        paddingTop: 12,
      }}
    >
      <Text style={{ color: theme.green, fontSize: 13, fontWeight: "700" }}>
        Daily alerts: {enabled && times.length ? times.join(", ") : "Off"}
      </Text>
      {editing ? (
        <>
          <Field
            label="Daily alert times (24-hour clock)"
            value={value}
            onChange={setValue}
            placeholder="08:00, 20:00"
            inputProps={{ autoCapitalize: "none", autoCorrect: false }}
          />
          <Body muted>
            Choose times that match your prescribed routine. This changes
            notifications, not your prescription or dosage.
          </Body>
          <Button
            title="Save alert times"
            loading={busy}
            disabled={busy || !reminders.ready}
            onPress={() => void save(true)}
          />
          <Button
            title="Cancel"
            secondary
            disabled={busy}
            onPress={() => {
              setEditing(false);
              setError("");
            }}
          />
        </>
      ) : (
        <>
          <Button
            title="Edit alert times"
            secondary
            disabled={!reminders.ready || busy}
            onPress={() => {
              setValue(times.join(", "));
              setEditing(true);
              setError("");
            }}
          />
          {!!times.length && (
            <Button
              title={
                enabled
                  ? "Turn off alerts for this medicine"
                  : "Turn on alerts for this medicine"
              }
              secondary
              disabled={!reminders.ready || busy}
              onPress={() => void save(!enabled)}
            />
          )}
        </>
      )}
      {!!error && (
        <Text accessibilityLiveRegion="polite" style={{ color: theme.red }}>
          {error}
        </Text>
      )}
    </View>
  );
}
