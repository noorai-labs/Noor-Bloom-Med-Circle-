import { useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { useUser } from "@clerk/expo";
import { cloudMode } from "../cloud-config";
import { Icon, theme, Touch } from "../components";

export function AccountAvatar({
  size = 54,
  name,
  compact = false,
  onOpenProfile,
}: {
  size?: number;
  /** Shows these initials when there is no photo. */
  name?: string;
  compact?: boolean;
  onOpenProfile?: () => void;
}) {
  const avatar = cloudMode ? (
    <CloudAvatar size={size} name={name} />
  ) : (
    <AvatarImage size={size} name={name} />
  );
  if (!onOpenProfile) return avatar;

  return (
    <Touch
      label="Open your profile"
      onPress={onOpenProfile}
      style={[styles.profileButton, compact && styles.compactButton]}
    >
      {avatar}
      {!compact && <Text style={styles.profileLabel}>Profile</Text>}
    </Touch>
  );
}

function CloudAvatar({ size, name }: { size: number; name?: string }) {
  const { user } = useUser();
  return (
    <AvatarImage
      size={size}
      name={name}
      uri={user?.hasImage ? user.imageUrl : undefined}
    />
  );
}

function AvatarImage({
  size,
  name,
  uri,
}: {
  size: number;
  name?: string;
  uri?: string;
}) {
  const initials = (name || "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0] || "")
    .join("")
    .toUpperCase();
  const [failedUri, setFailedUri] = useState<string>();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        backgroundColor: theme.mint,
        borderWidth: 1,
        borderColor: theme.border,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {uri && failedUri !== uri ? (
        <Image
          accessibilityLabel="Profile photo"
          source={{ uri }}
          style={{ width: "100%", height: "100%" }}
          onError={() => setFailedUri(uri)}
        />
      ) : initials ? (
        <Text
          style={{
            fontSize: size * 0.3,
            fontWeight: "700",
            color: theme.green,
          }}
        >
          {initials}
        </Text>
      ) : (
        <Icon
          name="person-outline"
          size={Math.round(size * 0.44)}
          color={theme.green}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  compactButton: {
    width: 44,
    paddingLeft: 0,
    paddingRight: 0,
    justifyContent: "center",
    borderWidth: 0,
    backgroundColor: "transparent",
  },
  profileButton: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 7,
    paddingRight: 13,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bg,
  },
  profileLabel: {
    color: theme.ink,
    fontSize: 14,
    fontWeight: "600",
  },
});
