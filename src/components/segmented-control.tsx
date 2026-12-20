import React, { useEffect, useState } from "react";
import { Animated, Easing, Platform, Text, View } from "react-native";
import {
  Icon,
  type IconName,
  theme,
  Touch,
  useReducedMotion,
} from "../components";
export function SegmentedControl({
  filters,
  filter,
  setFilter,
  presentation,
  accessibilityLabels,
}: {
  filters: readonly string[];
  filter: string;
  setFilter: (filter: string) => void;
  accessibilityLabels?: Record<string, string>;
  presentation?: Record<string, { label: string; icon: IconName }>;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const [slide] = useState(() => new Animated.Value(filters.indexOf(filter)));
  const reduced = useReducedMotion();
  const radius = presentation ? 14 : 999;
  const activeIndex = filters.indexOf(filter);
  const gap = filters.length >= 5 ? 0 : 6;
  const segmentWidth = Math.max(
    0,
    (trackWidth - 8 - gap * (filters.length - 1)) / filters.length,
  );
  useEffect(() => {
    const animation = Animated.timing(slide, {
      toValue: activeIndex,
      duration: reduced ? 0 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [activeIndex, reduced, slide]);
  return (
    <View
      onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}
      style={{
        flexDirection: "row",
        gap,
        padding: 4,
        borderRadius: radius,
        backgroundColor: "#EEF4F1",
      }}
    >
      {segmentWidth > 0 && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 4,
            bottom: 4,
            left: 4,
            width: segmentWidth,
            borderRadius: radius,
            backgroundColor: "white",
            borderWidth: 1,
            borderColor: "#DCEAE2",
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.08,
            shadowRadius: 3,
            elevation: 2,
            transform: [
              { translateX: Animated.multiply(slide, segmentWidth + gap) },
            ],
          }}
        />
      )}
      {filters.map((item) => {
        const active = filter === item;
        return (
          <Touch
            key={item}
            label={
              accessibilityLabels?.[item] ?? presentation?.[item]?.label ?? item
            }
            selected={active}
            onPress={() => setFilter(item)}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: presentation ? 54 : 44,
              gap: 3,
              paddingVertical: 9,
              paddingHorizontal: 2,
              borderRadius: radius,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {presentation?.[item] && (
              <Icon
                name={presentation[item].icon}
                size={15}
                color={active ? theme.green : theme.muted}
              />
            )}
            <Text
              numberOfLines={1}
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: active ? theme.green : theme.muted,
                textAlign: "center",
              }}
            >
              {presentation?.[item]?.label ?? item}
            </Text>
          </Touch>
        );
      })}
    </View>
  );
}
