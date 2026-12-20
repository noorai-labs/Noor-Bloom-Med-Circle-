import { router } from "expo-router";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Icon, styles, theme, Touch } from "../components";
import { useClinic } from "../store";

export function NavbarActions() {
  const { state } = useClinic();
  const { width } = useWindowDimensions();
  const compact = width < 360;
  const role = state.session?.role ?? "Patient";
  const hasUnread = state.activities.some((item) => !item.read);

  return (
    <View style={[styles.row, compact && nav.compactRow]}>
      <Touch
        label="Activity inbox"
        onPress={() => router.push("/inbox")}
        style={[nav.action, nav.inbox]}
      >
        <Icon name="notifications-outline" color={theme.ink} />
        {hasUnread && <View style={nav.unread} />}
      </Touch>
      {(role === "Patient" || role === "Family") && (
        <Touch
          label="Emergency SOS"
          onPress={() => router.push("/sos")}
          style={[nav.action, nav.sos, compact && nav.compactSos]}
        >
          <Icon name="add-circle-outline" color="white" size={18} />
          <Text style={nav.sosLabel}>SOS</Text>
        </Touch>
      )}
    </View>
  );
}

const nav = StyleSheet.create({
  compactRow: { gap: 6 },
  action: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  inbox: {
    borderRadius: 13,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: "white",
  },
  unread: {
    width: 7,
    height: 7,
    backgroundColor: theme.red,
    borderRadius: 4,
    position: "absolute",
    top: 9,
    right: 9,
  },
  sos: {
    minWidth: 76,
    paddingHorizontal: 12,
    flexDirection: "row",
    gap: 6,
    borderRadius: 22,
    backgroundColor: "#B91C24",
  },
  compactSos: { minWidth: 70, paddingHorizontal: 8, gap: 4 },
  sosLabel: { color: "white", fontSize: 14, fontWeight: "700" },
});
