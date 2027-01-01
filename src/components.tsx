import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  ColorValue,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { router, useSegments, type Href } from "expo-router";
import { canRead, providers, Role } from "./clinic";
import { useCallFloating } from "./call-floating";
import { usePullRefresh } from "./pull-refresh";
import { useClinic } from "./store";
import { BloomHeader } from "./components/bloom-header";
export const theme = {
  bg: "#F9FAF5",
  ink: "#162C35",
  muted: "#657882",
  green: "#147D68",
  deep: "#0F6656",
  mint: "#E5F5EF",
  border: "#E7EDF0",
  red: "#C44C5C",
  lilac: "#EEEAFB",
  blue: "#E8F0FF",
};
export type IconName = React.ComponentProps<typeof Ionicons>["name"];
export function Icon({
  name,
  color = theme.green,
  size = 22,
}: {
  name: IconName;
  color?: ColorValue;
  size?: number;
}) {
  return (
    <Ionicons
      name={name}
      size={size}
      color={typeof color === "number" ? theme.green : color || theme.green}
    />
  );
}
export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const listener = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduced,
    );
    return () => listener.remove();
  }, []);
  return reduced;
}
export const FocusedFieldContext = createContext<
  (field: React.ComponentRef<typeof TextInput> | null) => void
>(() => {});
export function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setOpen(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return open;
}
export function Touch({
  children,
  onPress,
  style,
  containerStyle,
  label,
  disabled,
  selected,
}: {
  children: React.ReactNode;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  label?: string;
  disabled?: boolean;
  selected?: boolean;
}) {
  const [scale] = useState(() => new Animated.Value(1));
  const reduced = useReducedMotion();
  const spring = (value: number) => {
    if (!reduced)
      Animated.spring(scale, {
        toValue: value,
        speed: 28,
        bounciness: 3,
        useNativeDriver: Platform.OS !== "web",
      }).start();
  };
  const flat = StyleSheet.flatten(style);
  const layoutStyle = flat
    ? {
        flex: flat.flex,
        flexGrow: flat.flexGrow,
        flexShrink: flat.flexShrink,
        width: flat.width,
        maxWidth: flat.maxWidth,
        minWidth: flat.minWidth,
        alignSelf: flat.alignSelf,
      }
    : undefined;
  const pressableStyle = flat
    ? (() => {
        const {
          flex: _flex,
          flexGrow: _flexGrow,
          flexShrink: _flexShrink,
          width: _width,
          maxWidth: _maxWidth,
          minWidth: _minWidth,
          alignSelf: _alignSelf,
          ...rest
        } = flat;
        return [
          rest,
          flat.width !== undefined || flat.flex !== undefined
            ? { width: "100%" as const }
            : undefined,
        ];
      })()
    : style;
  return (
    <Animated.View
      style={[
        layoutStyle,
        containerStyle,
        { transform: [{ scale }], opacity: disabled ? 0.45 : 1 },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !!disabled, selected: !!selected }}
        disabled={disabled}
        onPressIn={() => spring(0.97)}
        onPressOut={() => spring(1)}
        onPress={() => {
          if (Platform.OS !== "web") Haptics.selectionAsync().catch(() => {});
          onPress();
        }}
        style={pressableStyle}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
export function Entrance({
  children,
  delay = 0,
}: {
  children: React.ReactNode;
  delay?: number;
}) {
  const [value] = useState(() => new Animated.Value(0));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      value.setValue(1);
      return;
    }
    value.setValue(0);
    const animation = Animated.timing(value, {
      toValue: 1,
      duration: 360,
      delay,
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [delay, reduced, value]);
  return (
    <Animated.View
      style={{
        opacity: value,
        transform: [
          {
            translateY: value.interpolate({
              inputRange: [0, 1],
              outputRange: [14, 0],
            }),
          },
        ],
        gap: 18,
      }}
    >
      {React.Children.map(children, (child) =>
        typeof child === "string" && !child.trim() ? null : child,
      )}
    </Animated.View>
  );
}
export function SlideDownFade({
  children,
  duration = 450,
  distance = 18,
  delay = 0,
  style,
}: {
  children: React.ReactNode;
  duration?: number;
  distance?: number;
  delay?: number;
  style?: ViewStyle | ViewStyle[];
}) {
  const [value] = useState(() => new Animated.Value(0));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      value.setValue(1);
      return;
    }
    value.setValue(0);
    const animation = Animated.timing(value, {
      toValue: 1,
      duration,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [delay, duration, reduced, value]);
  return (
    <Animated.View
      style={[
        {
          opacity: value,
          transform: [
            {
              translateY: value.interpolate({
                inputRange: [0, 1],
                outputRange: [-distance, 0],
              }),
            },
          ],
        },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}

export function Skeleton({
  width = "100%",
  height = 16,
  borderRadius = 8,
  style,
}: {
  width?: number | `${number}%` | "auto";
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const [pulse] = useState(() => new Animated.Value(0.35));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      pulse.setValue(0.5);
      return;
    }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.75,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== "web",
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== "web",
        }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [pulse, reduced]);
  return (
    <Animated.View
      accessibilityElementsHidden={true}
      importantForAccessibility="no"
      style={[
        {
          width: width as any,
          height,
          borderRadius,
          backgroundColor: "#DCE5E8",
          opacity: pulse,
        },
        style,
      ]}
    />
  );
}

export function SkeletonCard({ lines = 2 }: { lines?: number }) {
  return (
    <Card style={{ gap: 14 }}>
      <View style={styles.row}>
        <Skeleton width={52} height={52} borderRadius={18} />
        <View style={{ flex: 1, gap: 8 }}>
          <Skeleton width="60%" height={16} />
          <Skeleton width="40%" height={12} />
        </View>
      </View>
      <View style={styles.divider} />
      <View style={{ gap: 8 }}>
        <Skeleton width="85%" height={14} />
        {lines > 1 && <Skeleton width="55%" height={14} />}
      </View>
    </Card>
  );
}

export function SkeletonList({
  count = 3,
  lines = 2,
}: {
  count?: number;
  lines?: number;
}) {
  return (
    <View style={{ gap: 14 }}>
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} lines={lines} />
      ))}
    </View>
  );
}

export function ErrorBanner({
  title,
  message,
  onRetry,
  retryLabel = "Retry",
  onDismiss,
  style,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <SlideDownFade duration={320} distance={10}>
      <View
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={[
          {
            backgroundColor: "#FDF2F3",
            borderColor: "#F7C3C8",
            borderWidth: 1,
            borderRadius: 16,
            padding: 14,
            gap: 10,
          },
          style,
        ]}
      >
        <View
          style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}
        >
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              backgroundColor: "#FDE0E3",
              alignItems: "center",
              justifyContent: "center",
              marginTop: 1,
            }}
          >
            <Icon name="alert-circle" color={theme.red} size={18} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            {title && (
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "700",
                  color: "#9C2636",
                  lineHeight: 18,
                }}
              >
                {title}
              </Text>
            )}
            <Text
              style={{
                fontSize: 13,
                color: "#7D1D2B",
                lineHeight: 19,
                flexShrink: 1,
              }}
            >
              {message}
            </Text>
          </View>
          {onDismiss && (
            <Touch
              label="Dismiss alert"
              onPress={onDismiss}
              style={{ padding: 4 }}
            >
              <Icon name="close" size={16} color="#9C2636" />
            </Touch>
          )}
        </View>
        {onRetry && (
          <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
            <Touch
              label={retryLabel}
              onPress={onRetry}
              style={{
                backgroundColor: theme.red,
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 10,
                alignSelf: "flex-start",
              }}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Icon name="refresh" size={14} color="white" />
                <Text
                  style={{
                    color: "white",
                    fontWeight: "700",
                    fontSize: 12,
                  }}
                >
                  {retryLabel}
                </Text>
              </View>
            </Touch>
          </View>
        )}
      </View>
    </SlideDownFade>
  );
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
  retryLabel = "Try again",
  secondaryAction,
  onSecondaryPress,
  icon = "cloud-offline-outline",
  style,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  secondaryAction?: string;
  onSecondaryPress?: () => void;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <SlideDownFade duration={360} distance={14}>
      <Card
        style={[
          {
            alignItems: "center",
            paddingVertical: 36,
            paddingHorizontal: 24,
            gap: 16,
            borderColor: "#F7C3C8",
            backgroundColor: "#FFFBFB",
          },
          style,
        ]}
      >
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: 32,
            backgroundColor: "#FDE0E3",
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 2,
            borderColor: "#F7C3C8",
            marginBottom: 2,
          }}
        >
          <Icon name={icon} size={30} color={theme.red} />
        </View>
        <View style={{ gap: 6, alignItems: "center", width: "100%" }}>
          <Text
            style={[
              styles.cardTitle,
              {
                textAlign: "center",
                color: "#9C2636",
                fontSize: 19,
                lineHeight: 26,
                flexShrink: 1,
              },
            ]}
          >
            {title}
          </Text>
          <Text
            style={[
              styles.body,
              {
                color: "#7D1D2B",
                textAlign: "center",
                lineHeight: 22,
                maxWidth: 400,
                flexShrink: 1,
              },
            ]}
          >
            {message}
          </Text>
        </View>
        {(onRetry || secondaryAction) && (
          <View
            style={{
              width: "100%",
              maxWidth: 280,
              gap: 10,
              marginTop: 4,
            }}
          >
            {onRetry && (
              <Button
                title={retryLabel}
                icon="refresh"
                danger
                onPress={onRetry}
              />
            )}
            {secondaryAction && onSecondaryPress && (
              <Button
                title={secondaryAction}
                secondary
                onPress={onSecondaryPress}
              />
            )}
          </View>
        )}
      </Card>
    </SlideDownFade>
  );
}

export function Button({
  title,
  onPress,
  secondary,
  outline,
  danger,
  disabled,
  icon,
  loading,
  loadingTitle,
  style,
  leading,
  label,
}: {
  title: string;
  leading?: React.ReactNode;
  label?: string;
  onPress: () => void;
  secondary?: boolean;
  outline?: boolean;
  danger?: boolean;
  disabled?: boolean;
  icon?: IconName;
  loading?: boolean;
  loadingTitle?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const displayTitle = loading ? loadingTitle || title : title;
  return (
    <Touch
      disabled={disabled || loading}
      onPress={onPress}
      style={[
        styles.button,
        {
          backgroundColor: outline
            ? "#FFFFFF"
            : secondary
              ? theme.mint
              : danger
                ? theme.red
                : theme.green,
          borderWidth: outline ? 1.5 : 0,
          borderColor: outline ? theme.border : "transparent",
        },
        style,
      ]}
      label={label || displayTitle}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
          flexWrap: "wrap",
          width: "100%",
        }}
      >
        {loading ? (
          <ActivityIndicator
            size="small"
            color={outline ? theme.ink : secondary ? theme.green : "white"}
          />
        ) : (
          leading ||
          (icon && (
            <Icon
              name={icon}
              color={outline ? theme.ink : secondary ? theme.green : "white"}
              size={18}
            />
          ))
        )}
        <Text
          style={{
            fontSize: 15,
            fontWeight: "700",
            color: outline ? theme.ink : secondary ? theme.green : "white",
            textAlign: "center",
            flexShrink: 1,
          }}
        >
          {displayTitle}
        </Text>
      </View>
    </Touch>
  );
}
export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.card, style]}>{children}</View>;
}
/** Indian scripts stack marks far above and below the letters, and Android cuts them at the edge of a tight line. */
export function indicLine(text: React.ReactNode, fontSize = 14) {
  return /[\u0900-\u0D7F]/.test(String(text))
    ? { lineHeight: Math.ceil(fontSize * 1.7) }
    : undefined;
}
export function Title({
  children,
  small,
  style,
}: {
  children: React.ReactNode;
  small?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const text = [small ? styles.cardTitle : styles.title, style];
  return (
    <Text
      style={[text, indicLine(children, StyleSheet.flatten(text)?.fontSize)]}
    >
      {children}
    </Text>
  );
}
export function Body({
  children,
  muted,
  style,
}: {
  children: React.ReactNode;
  muted?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const text = [styles.body, muted && { color: theme.muted }, style];
  return (
    <Text
      style={[text, indicLine(children, StyleSheet.flatten(text)?.fontSize)]}
    >
      {children}
    </Text>
  );
}
export function Label({ children }: { children: React.ReactNode }) {
  return <Text style={styles.label}>{children}</Text>;
}
export function Chip({
  title,
  active,
  onPress,
  icon,
  warn,
  style,
}: {
  title: string;
  active?: boolean;
  onPress?: () => void;
  icon?: IconName;
  /** Amber, for a status that needs attention. */
  warn?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const filled = !onPress || active !== false;
  const bg = warn ? "#FDF0C4" : filled ? theme.green : "white";
  const border = filled ? theme.green : theme.border;
  const textColor = warn ? "#8A4B0F" : filled ? "white" : theme.ink;

  const content = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        flexShrink: 1,
      }}
    >
      {icon && <Icon name={icon} size={13} color={textColor} />}
      <Text
        style={[
          styles.chipText,
          { color: textColor, flexShrink: 1 },
          !onPress && { fontSize: 12, lineHeight: 16, fontWeight: "700" },
        ]}
      >
        {title}
      </Text>
    </View>
  );

  if (!onPress)
    return (
      <View
        style={[
          styles.chip,
          {
            backgroundColor: bg,
            borderWidth: 1,
            borderColor: "transparent",
            minHeight: 26,
            minWidth: 0,
            paddingVertical: 4,
            paddingHorizontal: 10,
            borderRadius: 999,
          },
          style,
        ]}
      >
        {content}
      </View>
    );
  return (
    <Touch
      selected={active}
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: bg,
          borderWidth: 1,
          borderColor: border,
        },
        style,
      ]}
    >
      {content}
    </Touch>
  );
}
export function Chips({
  values,
  value,
  onChange,
}: {
  values: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <View style={styles.wrap}>
      {values.map((t) => (
        <Chip
          key={t}
          title={t}
          active={value === t}
          onPress={() => onChange(t)}
        />
      ))}
    </View>
  );
}
export function Field({
  label,
  value,
  onChange,
  placeholder,
  multiline,
  numeric,
  inputProps,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  numeric?: boolean;
  inputProps?: TextInputProps;
  error?: string;
}) {
  const [focus, setFocus] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const reveal = useContext(FocusedFieldContext);
  return (
    <View style={{ gap: 8, width: "100%", minWidth: 0 }}>
      <Label>{label}</Label>
      <TextInput
        ref={input}
        accessibilityLabel={label}
        aria-invalid={!!error}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#94A3AD"
        keyboardType={numeric ? "number-pad" : "default"}
        multiline={multiline}
        {...inputProps}
        onFocus={(event) => {
          setFocus(true);
          reveal(input.current);
          inputProps?.onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocus(false);
          reveal(null);
          inputProps?.onBlur?.(event);
        }}
        style={[
          styles.input,
          {
            borderColor: error ? theme.red : focus ? theme.green : theme.border,
            backgroundColor: error ? "#FFF9FA" : "white",
          },
          multiline && { minHeight: 100, textAlignVertical: "top" },
          inputProps?.style,
        ]}
      />
      {!!error && (
        <SlideDownFade duration={250} distance={6}>
          <View
            accessibilityLiveRegion="polite"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              marginTop: 2,
            }}
          >
            <Icon name="alert-circle" size={14} color={theme.red} />
            <Text
              style={{
                color: theme.red,
                fontSize: 12,
                lineHeight: 18,
                fontWeight: "600",
                flexShrink: 1,
              }}
            >
              {error}
            </Text>
          </View>
        </SlideDownFade>
      )}
    </View>
  );
}
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function formatIsoDate(year: number, monthZero: number, day: number): string {
  return `${year}-${String(monthZero + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseIsoDate(iso: string): [number, number, number] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return [y, m - 1, d];
}

export function DatePickerField({
  label,
  value,
  onChange,
  minDate,
  onOpen,
  placeholder = "Select future date",
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  minDate?: string;
  onOpen?: () => void;
  placeholder?: string;
  error?: string;
}) {
  const now = new Date();
  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  const defaultMin = formatIsoDate(
    tomorrow.getFullYear(),
    tomorrow.getMonth(),
    tomorrow.getDate(),
  );
  const effectiveMin = minDate && parseIsoDate(minDate) ? minDate : defaultMin;
  const [minYear, minMonth] = parseIsoDate(effectiveMin) || [
    tomorrow.getFullYear(),
    tomorrow.getMonth(),
    tomorrow.getDate(),
  ];

  const [open, setOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<"day" | "month" | "year">("day");
  const [yearPageStart, setYearPageStart] = useState(minYear);
  const parsedValue = parseIsoDate(value);
  const [viewYear, setViewYear] = useState(
    parsedValue ? parsedValue[0] : minYear,
  );
  const [viewMonth, setViewMonth] = useState(
    parsedValue ? parsedValue[1] : minMonth,
  );

  const openModal = () => {
    Keyboard.dismiss();
    onOpen?.();
    const target = parseIsoDate(value);
    if (target && value >= effectiveMin) {
      setViewYear(target[0]);
      setViewMonth(target[1]);
    } else {
      setViewYear(minYear);
      setViewMonth(minMonth);
    }
    setYearPageStart(minYear);
    setPickerMode("day");
    setOpen(true);
  };

  const canGoPrev =
    pickerMode === "year"
      ? yearPageStart > minYear
      : pickerMode === "month"
        ? viewYear > minYear
        : viewYear > minYear || (viewYear === minYear && viewMonth > minMonth);

  const stepMonth = (delta: number) => {
    if (pickerMode === "year") {
      setYearPageStart((prev) => Math.max(minYear, prev + delta * 12));
      return;
    }
    if (pickerMode === "month") {
      const ny = viewYear + delta;
      if (ny < minYear) return;
      setViewYear(ny);
      if (ny === minYear && viewMonth < minMonth) {
        setViewMonth(minMonth);
      }
      return;
    }
    const next = new Date(viewYear, viewMonth + delta, 1);
    const ny = next.getFullYear();
    const nm = next.getMonth();
    if (ny < minYear || (ny === minYear && nm < minMonth)) return;
    setViewYear(ny);
    setViewMonth(nm);
  };

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <View style={{ gap: 8, width: "100%", minWidth: 0 }}>
      <Label>{label}</Label>
      <Touch
        label={value ? `${label}: ${value}` : label}
        onPress={openModal}
        style={[
          styles.input,
          {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            borderColor: error ? theme.red : open ? theme.green : theme.border,
          },
        ]}
      >
        <View style={[styles.row, { flex: 1, gap: 10 }]}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              backgroundColor: theme.mint,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="calendar-outline" size={17} color={theme.green} />
          </View>
          <Text
            style={{
              fontSize: 16,
              color: value ? theme.ink : "#94A3AD",
              fontWeight: value ? "600" : "400",
            }}
          >
            {value || placeholder}
          </Text>
        </View>
        <Icon name="chevron-down" size={18} color={theme.muted} />
      </Touch>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable
          onPress={() => setOpen(false)}
          style={{
            flex: 1,
            backgroundColor: "rgba(15, 23, 42, 0.45)",
            justifyContent: "center",
            alignItems: "center",
            padding: 18,
          }}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 380,
              backgroundColor: theme.bg,
              borderRadius: 24,
              padding: 18,
              gap: 14,
              borderWidth: 1,
              borderColor: theme.border,
              shadowColor: "#0F172A",
              shadowOpacity: 0.14,
              shadowRadius: 20,
              shadowOffset: { width: 0, height: 10 },
              elevation: 8,
            }}
          >
            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <View style={[styles.row, { gap: 8 }]}>
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    backgroundColor: theme.mint,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="calendar-outline" size={18} color={theme.green} />
                </View>
                <Text style={styles.cardTitle}>Select expiry date</Text>
              </View>
              <Touch
                label="Close calendar"
                onPress={() => setOpen(false)}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  backgroundColor: "#F1F5F9",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="close" size={18} color={theme.muted} />
              </Touch>
            </View>

            <View
              style={[
                styles.row,
                {
                  justifyContent: "space-between",
                  backgroundColor: "#F8FAFC",
                  borderRadius: 14,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderWidth: 1,
                  borderColor: "#E2E8F0",
                },
              ]}
            >
              <Touch
                label={
                  pickerMode === "year"
                    ? "Previous years"
                    : pickerMode === "month"
                      ? "Previous year"
                      : "Previous month"
                }
                disabled={!canGoPrev}
                onPress={() => stepMonth(-1)}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: canGoPrev ? 1 : 0.28,
                }}
              >
                <Icon name="chevron-back" size={18} color={theme.ink} />
              </Touch>

              <View style={[styles.row, { gap: 6 }]}>
                <Touch
                  label="Select month"
                  onPress={() =>
                    setPickerMode((m) => (m === "month" ? "day" : "month"))
                  }
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor:
                      pickerMode === "month" ? theme.mint : "white",
                    borderWidth: 1,
                    borderColor:
                      pickerMode === "month" ? theme.green : "#E2E8F0",
                  }}
                >
                  <Text
                    style={{
                      color: pickerMode === "month" ? theme.green : theme.ink,
                      fontSize: 14,
                      fontWeight: "700",
                    }}
                  >
                    {MONTH_NAMES[viewMonth]}
                  </Text>
                  <Icon
                    name={
                      pickerMode === "month" ? "chevron-up" : "chevron-down"
                    }
                    size={14}
                    color={pickerMode === "month" ? theme.green : theme.muted}
                  />
                </Touch>

                <Touch
                  label="Select year"
                  onPress={() => {
                    setYearPageStart(
                      Math.max(minYear, viewYear - ((viewYear - minYear) % 12)),
                    );
                    setPickerMode((m) => (m === "year" ? "day" : "year"));
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor:
                      pickerMode === "year" ? theme.mint : "white",
                    borderWidth: 1,
                    borderColor:
                      pickerMode === "year" ? theme.green : "#E2E8F0",
                  }}
                >
                  <Text
                    style={{
                      color: pickerMode === "year" ? theme.green : theme.ink,
                      fontSize: 14,
                      fontWeight: "700",
                    }}
                  >
                    {viewYear}
                  </Text>
                  <Icon
                    name={pickerMode === "year" ? "chevron-up" : "chevron-down"}
                    size={14}
                    color={pickerMode === "year" ? theme.green : theme.muted}
                  />
                </Touch>
              </View>

              <Touch
                label={
                  pickerMode === "year"
                    ? "Next years"
                    : pickerMode === "month"
                      ? "Next year"
                      : "Next month"
                }
                onPress={() => stepMonth(1)}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="chevron-forward" size={18} color={theme.ink} />
              </Touch>
            </View>

            {pickerMode === "month" ? (
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 8,
                  paddingVertical: 4,
                }}
              >
                {MONTH_NAMES.map((mName, idx) => {
                  const disabled = viewYear === minYear && idx < minMonth;
                  const selected = idx === viewMonth;
                  return (
                    <Touch
                      key={mName}
                      label={mName}
                      disabled={disabled}
                      onPress={() => {
                        setViewMonth(idx);
                        setPickerMode("day");
                      }}
                      style={{
                        width: "31%",
                        paddingVertical: 12,
                        borderRadius: 12,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: selected ? theme.green : "#F8FAFC",
                        borderWidth: 1,
                        borderColor: selected ? theme.green : "#E2E8F0",
                        opacity: disabled ? 0.28 : 1,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "700",
                          color: selected ? "white" : theme.ink,
                        }}
                      >
                        {mName.slice(0, 3)}
                      </Text>
                    </Touch>
                  );
                })}
              </View>
            ) : pickerMode === "year" ? (
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 8,
                  paddingVertical: 4,
                }}
              >
                {Array.from(
                  { length: 12 },
                  (_, idx) => yearPageStart + idx,
                ).map((yr) => {
                  const selected = yr === viewYear;
                  return (
                    <Touch
                      key={yr}
                      label={String(yr)}
                      onPress={() => {
                        setViewYear(yr);
                        if (yr === minYear && viewMonth < minMonth) {
                          setViewMonth(minMonth);
                        }
                        setPickerMode("day");
                      }}
                      style={{
                        width: "31%",
                        paddingVertical: 12,
                        borderRadius: 12,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: selected ? theme.green : "#F8FAFC",
                        borderWidth: 1,
                        borderColor: selected ? theme.green : "#E2E8F0",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight: "700",
                          color: selected ? "white" : theme.ink,
                        }}
                      >
                        {yr}
                      </Text>
                    </Touch>
                  );
                })}
              </View>
            ) : (
              <View style={{ gap: 4 }}>
                <View style={{ flexDirection: "row" }}>
                  {WEEKDAYS.map((wd) => (
                    <Text
                      key={wd}
                      style={{
                        flex: 1,
                        textAlign: "center",
                        color: theme.muted,
                        fontSize: 12,
                        fontWeight: "700",
                        paddingVertical: 4,
                      }}
                    >
                      {wd}
                    </Text>
                  ))}
                </View>

                {Array.from({ length: cells.length / 7 }, (_, rowIdx) => (
                  <View key={rowIdx} style={{ flexDirection: "row" }}>
                    {cells
                      .slice(rowIdx * 7, rowIdx * 7 + 7)
                      .map((day, colIdx) => {
                        if (!day) {
                          return (
                            <View
                              key={`empty-${rowIdx}-${colIdx}`}
                              style={{ flex: 1, height: 40 }}
                            />
                          );
                        }
                        const iso = formatIsoDate(viewYear, viewMonth, day);
                        const disabled = iso < effectiveMin;
                        const selected = iso === value;
                        return (
                          <Touch
                            key={iso}
                            label={iso}
                            selected={selected}
                            disabled={disabled}
                            onPress={() => {
                              onChange(iso);
                              setOpen(false);
                            }}
                            style={{
                              flex: 1,
                              height: 40,
                              margin: 2,
                              borderRadius: 12,
                              alignItems: "center",
                              justifyContent: "center",
                              backgroundColor: selected
                                ? theme.green
                                : "transparent",
                              opacity: disabled ? 0.26 : 1,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 14,
                                fontWeight: selected ? "700" : "500",
                                color: selected
                                  ? "white"
                                  : disabled
                                    ? theme.muted
                                    : theme.ink,
                              }}
                            >
                              {day}
                            </Text>
                          </Touch>
                        );
                      })}
                  </View>
                ))}
              </View>
            )}

            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <Touch
                label="Clear date"
                disabled={!value}
                onPress={() => {
                  onChange("");
                  setOpen(false);
                }}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  opacity: value ? 1 : 0.35,
                }}
              >
                <Text style={{ color: theme.muted, fontWeight: "600" }}>
                  Clear
                </Text>
              </Touch>
              <Touch
                label="Done"
                onPress={() => setOpen(false)}
                style={{
                  paddingHorizontal: 18,
                  paddingVertical: 10,
                  borderRadius: 12,
                  backgroundColor: theme.green,
                }}
              >
                <Text style={{ color: "white", fontWeight: "700" }}>Done</Text>
              </Touch>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
export function OtpInput({
  value,
  onChange,
  onComplete,
  length = 6,
  error,
  autoFocus = false,
  editable = true,
}: {
  value: string;
  onChange: (v: string) => void;
  onComplete?: (code: string) => void;
  length?: number;
  error?: string;
  autoFocus?: boolean;
  editable?: boolean;
}) {
  const [focus, setFocus] = useState(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const reveal = useContext(FocusedFieldContext);

  const digits = Array.from({ length }, (_, i) => value[i] || "");

  function handleChange(text: string) {
    if (!editable) return;
    const cleaned = text.replace(/\D/g, "").slice(0, length);
    onChange(cleaned);
    if (cleaned.length === length) {
      onComplete?.(cleaned);
    }
  }

  return (
    <View style={{ gap: 8, width: "100%" }}>
      <Touch
        disabled={!editable}
        label="Enter 6-digit verification code"
        onPress={() => inputRef.current?.focus()}
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 6,
          paddingVertical: 4,
        }}
      >
        {digits.map((digit, idx) => {
          const isCurrent = focus && idx === Math.min(value.length, length - 1);
          const isFilled = digit.length > 0;
          return (
            <View
              key={idx}
              style={{
                flex: 1,
                maxWidth: 48,
                minHeight: 52,
                paddingVertical: 4,
                borderRadius: 14,
                borderWidth: isCurrent || (error && !isFilled) ? 2 : 1.5,
                borderColor: error
                  ? theme.red
                  : isCurrent
                    ? theme.green
                    : isFilled
                      ? "#1E6B52"
                      : "#DDE7E2",
                backgroundColor: error
                  ? "#FFF9FA"
                  : isCurrent
                    ? "#F3F9F6"
                    : isFilled
                      ? "#F9FCFB"
                      : "white",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 22,
                  fontWeight: "700",
                  color: isFilled ? theme.ink : "#BAC7C1",
                }}
              >
                {digit || (isCurrent ? "·" : "—")}
              </Text>
            </View>
          );
        })}
      </Touch>

      <TextInput
        editable={editable}
        ref={inputRef}
        value={value}
        onChangeText={handleChange}
        keyboardType="number-pad"
        maxLength={32}
        autoFocus={autoFocus}
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        accessibilityLabel="6-digit verification code"
        onFocus={() => {
          setFocus(true);
          reveal(inputRef.current);
        }}
        onBlur={() => {
          setFocus(false);
          reveal(null);
        }}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          opacity: 0.01,
          color: "transparent",
        }}
        caretHidden
      />

      {!!error && (
        <SlideDownFade duration={250} distance={6}>
          <View
            accessibilityLiveRegion="polite"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              marginTop: 2,
            }}
          >
            <Icon name="alert-circle" size={14} color={theme.red} />
            <Text
              style={{
                color: theme.red,
                fontSize: 12,
                lineHeight: 18,
                fontWeight: "600",
                flexShrink: 1,
              }}
            >
              {error}
            </Text>
          </View>
        </SlideDownFade>
      )}
    </View>
  );
}
export function Avatar({
  providerId,
  name,
  size = 54,
  circular = false,
}: {
  providerId?: string;
  name?: string;
  size?: number;
  circular?: boolean;
}) {
  const p = providers.find((v) => v.id === providerId);
  const derivedInitials = name
    ?.trim()
    .replace(/^dr\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => {
      const cp = part.codePointAt(0);
      return cp !== undefined ? String.fromCodePoint(cp).toUpperCase() : "";
    })
    .join("");
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * (circular ? 0.5 : 0.32),
        backgroundColor: p?.color || theme.mint,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        style={{ fontSize: size * 0.3, fontWeight: "700", color: theme.ink }}
      >
        {p?.initials || derivedInitials || "AS"}
      </Text>
    </View>
  );
}
export function Section({
  title,
  action,
  onPress,
}: {
  title: string;
  action?: string;
  onPress?: () => void;
}) {
  return (
    <View style={[styles.row, { justifyContent: "space-between" }]}>
      <Title small>{title}</Title>
      {action && onPress && (
        <Touch onPress={onPress}>
          <Text
            style={{
              color: theme.green,
              fontWeight: "600",
              paddingVertical: 10,
            }}
          >
            {action} →
          </Text>
        </Touch>
      )}
    </View>
  );
}
export function Empty({
  title,
  body,
  icon = "leaf-outline",
  action,
  actionIcon,
  onPress,
  secondaryAction,
  onSecondaryPress,
  style,
}: {
  title: string;
  body: string;
  icon?: IconName;
  action?: string;
  actionIcon?: IconName;
  onPress?: () => void;
  secondaryAction?: string;
  onSecondaryPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const [iconValue] = useState(() => new Animated.Value(0));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      iconValue.setValue(1);
      return;
    }
    iconValue.setValue(0);
    const animation = Animated.timing(iconValue, {
      toValue: 1,
      duration: 380,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [iconValue, reduced]);

  return (
    <SlideDownFade duration={380} distance={12}>
      <Card
        style={[
          {
            alignItems: "center",
            paddingVertical: 36,
            paddingHorizontal: 24,
            gap: 16,
          },
          style,
        ]}
      >
        <Animated.View
          style={{
            width: 64,
            height: 64,
            borderRadius: 32,
            backgroundColor: theme.mint,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 2,
            borderColor: "#D3EBE2",
            marginBottom: 2,
            opacity: iconValue,
            transform: [
              {
                translateY: iconValue.interpolate({
                  inputRange: [0, 1],
                  outputRange: [8, 0],
                }),
              },
              {
                scale: iconValue.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.92, 1],
                }),
              },
            ],
          }}
        >
          <Icon name={icon} size={30} color={theme.green} />
        </Animated.View>
        <View style={{ gap: 6, alignItems: "center", width: "100%" }}>
          <Text
            style={[
              styles.cardTitle,
              {
                textAlign: "center",
                fontSize: 18,
                lineHeight: 25,
                flexShrink: 1,
              },
              indicLine(title, 18),
            ]}
          >
            {title}
          </Text>
          <Text
            style={[
              styles.body,
              {
                color: theme.muted,
                textAlign: "center",
                lineHeight: 22,
                maxWidth: 380,
                flexShrink: 1,
              },
              indicLine(body),
            ]}
          >
            {body}
          </Text>
        </View>
        {(action || secondaryAction) && (
          <View
            style={{
              width: "100%",
              maxWidth: 280,
              gap: 10,
              marginTop: 4,
            }}
          >
            {action && onPress && (
              <Button title={action} icon={actionIcon} onPress={onPress} />
            )}
            {secondaryAction && onSecondaryPress && (
              <Button
                title={secondaryAction}
                secondary
                onPress={onSecondaryPress}
              />
            )}
          </View>
        )}
      </Card>
    </SlideDownFade>
  );
}
export function Hero({
  eyebrow,
  title,
  body,
  button,
  onPress,
}: {
  eyebrow: string;
  title: string;
  body: string;
  button?: string;
  onPress?: () => void;
}) {
  return (
    <LinearGradient
      colors={["#157D6A", "#0F574E"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.hero}
    >
      <View
        style={{
          position: "absolute",
          width: 190,
          height: 190,
          borderRadius: 95,
          right: -65,
          top: -45,
          borderWidth: 30,
          borderColor: "#FFFFFF0C",
        }}
      />
      <Text
        style={{
          fontSize: 10,
          letterSpacing: 2,
          color: "#ACE4D7",
          fontWeight: "700",
        }}
      >
        {eyebrow}
      </Text>
      <Text
        style={{
          fontSize: 27,
          lineHeight: 34,
          fontWeight: "700",
          color: "white",
          letterSpacing: -0.8,
        }}
      >
        {title}
      </Text>
      <Text style={{ fontSize: 13, lineHeight: 21, color: "#D0EDE6" }}>
        {body}
      </Text>
      {button && onPress && (
        <Touch
          onPress={onPress}
          style={{
            backgroundColor: "white",
            padding: 14,
            borderRadius: 14,
            alignSelf: "flex-start",
          }}
        >
          <Text style={{ color: theme.green, fontWeight: "700" }}>
            {button} ↗
          </Text>
        </Touch>
      )}
    </LinearGradient>
  );
}
export function Screen({
  children,
  title,
  subtitle,
  headerAction,
  back,
  allowed,
  noGuard = false,
  anytime = false,
  maxWidth = 760,
  fullBleed = false,
  scrollable = true,
  keyboardPadding = false,
  footer,
  onRefresh,
}: {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
  headerAction?: React.ReactNode;
  back?: boolean | Href;
  allowed?: Role[];
  noGuard?: boolean;
  /** Opens for everyone, even signed out or before care data has loaded. */
  anytime?: boolean;
  maxWidth?: number;
  fullBleed?: boolean;
  scrollable?: boolean;
  keyboardPadding?: boolean;
  footer?: React.ReactNode;
  /** Pull down to refresh. Keep it set for the life of the page: Android remounts the content when it comes or goes. */
  onRefresh?: () => Promise<unknown>;
}) {
  const { state, ready, notify } = useClinic();
  const { refreshing, pull } = usePullRefresh(onRefresh, () =>
    notify("Could not refresh. Please try again.", "error"),
  );
  const insets = useSafeAreaInsets();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef<React.ComponentRef<typeof View>>(null);
  const focused = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);
  const retries = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const clearRetries = useCallback(() => {
    retries.current.forEach(clearTimeout);
    retries.current = [];
  }, []);
  const revealFocused = useCallback(() => {
    const field = focused.current;
    const scroller = scroll.current;
    if (!field || !scroller) return;
    if (Platform.OS === "web") {
      try {
        (
          field as unknown as { scrollIntoView?: (opt: object) => void }
        )?.scrollIntoView?.({
          behavior: "smooth",
          block: "center",
        });
      } catch {}
      return;
    }
    viewport.current?.measureInWindow((_x, top, _width, viewportHeight) => {
      field.measureInWindow((_fieldX, y, _fieldWidth, fieldHeight) => {
        const visibleBottom = Math.min(
          top + viewportHeight,
          keyboardTop.current ?? top + viewportHeight,
        );
        const overlap = y + fieldHeight + 175 - visibleBottom;
        if (y < top + 16) {
          scroller.scrollTo({
            y: Math.max(0, offset.current + y - top - 16),
            animated: true,
          });
        } else if (overlap > 0) {
          const maxScrollUp = Math.max(0, y - (top + 16));
          const scrollDelta = Math.min(overlap + 24, maxScrollUp);
          scroller.scrollTo({
            y: Math.max(0, offset.current + scrollDelta),
            animated: true,
          });
        }
      });
    });
  }, []);
  const scheduleReveal = useCallback(() => {
    clearRetries();
    retries.current.push(setTimeout(revealFocused, 50));
    retries.current.push(setTimeout(revealFocused, 180));
    retries.current.push(setTimeout(revealFocused, 350));
  }, [clearRetries, revealFocused]);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      keyboardTop.current = event.endCoordinates.screenY;
      setKeyboardOpen(true);
      scheduleReveal();
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      keyboardTop.current = null;
      setKeyboardOpen(false);
    });
    return () => {
      show.remove();
      hide.remove();
      clearRetries();
    };
  }, [clearRetries, scheduleReveal]);
  if (!ready && !anytime) return null;
  if (
    !noGuard &&
    !anytime &&
    (!canRead(state) || (allowed && !allowed.includes(state.session!.role)))
  )
    return (
      <SafeAreaView style={styles.loading}>
        <Empty
          title={state.session ? "Access is restricted" : "Sign in to continue"}
          body={
            state.session?.role === "Family"
              ? "Enable family consent in the patient profile first."
              : "This screen is available to the assigned care role."
          }
          icon="lock-closed-outline"
          action="Go to profile"
          onPress={() =>
            router.replace(state.session ? "/(tabs)/profile" : "/sign-in")
          }
        />
      </SafeAreaView>
    );
  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      style={{ flex: 1, backgroundColor: theme.bg }}
    >
      {/* Pages without a title, such as Home and the chat, draw their own header. */}
      {!!title && <BloomHeader top={insets.top} />}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={
          Platform.OS === "ios" || (keyboardPadding && Platform.OS === "android")
            ? "padding"
            : undefined
        }
        keyboardVerticalOffset={Platform.OS === "ios" && !keyboardPadding ? 12 : 0}
      >
        {title && (
          <View
            style={[
              styles.row,
              {
                padding: 20,
                width: "100%",
                maxWidth,
                alignSelf: "center",
              },
            ]}
          >
            {back && (
              <Touch
                label="Go back"
                onPress={() =>
                  router.canGoBack()
                    ? router.back()
                    : router.replace(back === true ? "/(tabs)" : back)
                }
                style={styles.iconButton}
              >
                <Icon name="arrow-back" color={theme.ink} />
              </Touch>
            )}
            <View style={{ flex: 1 }}>
              <Title>{title}</Title>
              {subtitle && <Body style={{ color: "#4F626C" }}>{subtitle}</Body>}
            </View>
            {headerAction}
          </View>
        )}
        {!scrollable ? (
          <View
            style={{ flex: 1, width: "100%", maxWidth, alignSelf: "center" }}
          >
            {children}
          </View>
        ) : (
          <View ref={viewport} collapsable={false} style={{ flex: 1 }}>
            <ScrollView
              ref={scroll}
              style={{ flex: 1 }}
              refreshControl={
                onRefresh && Platform.OS !== "web" ? (
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => void pull()}
                    colors={[theme.green]}
                    progressBackgroundColor="white"
                    tintColor={theme.green}
                  />
                ) : undefined
              }
              onScroll={(event) => {
                offset.current = event.nativeEvent.contentOffset.y;
              }}
              scrollEventThrottle={16}
              onLayout={scheduleReveal}
              onContentSizeChange={scheduleReveal}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                padding: fullBleed ? 0 : 20,
                paddingTop: title || fullBleed ? 0 : 20,
                paddingBottom: keyboardOpen
                  ? 320
                  : Math.max(36, insets.bottom + 24),
                width: "100%",
                maxWidth: fullBleed ? undefined : maxWidth,
                alignSelf: "center",
              }}
            >
              <FocusedFieldContext.Provider
                value={(field) => {
                  focused.current = field;
                  if (field) scheduleReveal();
                }}
              >
                <Entrance>{children}</Entrance>
              </FocusedFieldContext.Provider>
            </ScrollView>
          </View>
        )}
      </KeyboardAvoidingView>
      {footer && (
        <View
          style={{
            backgroundColor: theme.bg,
            borderTopWidth: 1,
            borderTopColor: theme.border,
            paddingHorizontal: 18,
            paddingTop: 12,
            paddingBottom: pinnedSpace(insets.bottom, 14),
            shadowColor: "#0F172A",
            shadowOpacity: 0.06,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: -4 },
            elevation: 8,
          }}
        >
          <View style={{ width: "100%", maxWidth, alignSelf: "center" }}>
            {footer}
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}
/**
 * Space under (or beside) anything pinned to a screen edge. Android's button bar is about 48
 * and needs clear air above it; gesture bars and home indicators stay under 36 and already look airy.
 */
export function pinnedSpace(inset: number, least: number) {
  return inset >= 36 ? inset + 12 : Math.max(inset, least);
}
export const TAB_BAR_HEIGHT = 70;
export function ClinicToast() {
  const { toast, toastTone } = useClinic();
  const { bottom } = useSafeAreaInsets();
  const segments = useSegments();
  const floating = useCallFloating();
  if (!toast || floating) return null;
  const icon =
    toastTone === "success"
      ? "checkmark-circle"
      : toastTone === "error"
        ? "alert-circle"
        : "information-circle";
  const color = toastTone === "error" ? "#ffaaa9" : "#65dec1";
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 16,
        right: 16,
        zIndex: 5,
        bottom:
          segments[0] === "(tabs)"
            ? pinnedSpace(bottom, 12) + TAB_BAR_HEIGHT + 8
            : bottom + 16,
      }}
    >
      <View
        pointerEvents="none"
        accessibilityLiveRegion="polite"
        style={styles.toast}
      >
        <Icon name={icon} color={color} size={21} />
        <Text
          style={[
            { color: "white", flex: 1, lineHeight: 20, fontWeight: "600" },
            indicLine(toast),
          ]}
        >
          {toast}
        </Text>
      </View>
    </View>
  );
}

export function Confirm({
  visible,
  title,
  body,
  confirm,
  cancel = "Cancel",
  onConfirm,
  onClose,
  danger,
}: {
  visible: boolean;
  title: string;
  body: string;
  confirm: string;
  cancel?: string;
  onConfirm: () => void;
  onClose: () => void;
  danger?: boolean;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
    >
      <View
        style={{
          flex: 1,
          justifyContent: "flex-end",
          alignItems: "center",
          backgroundColor: "#142A3866",
        }}
      >
        <View
          style={{
            paddingBottom: insets.bottom,
            backgroundColor: theme.bg,
            borderTopLeftRadius: 30,
            borderTopRightRadius: 30,
            width: "100%",
            maxWidth: 600,
            maxHeight: "100%",
          }}
        >
          <View
            style={{
              padding: 26,
              gap: 20,
              flexShrink: 1,
              maxWidth: 760,
              width: "100%",
              alignSelf: "center",
            }}
          >
            <View
              style={{
                width: 40,
                height: 4,
                borderRadius: 4,
                backgroundColor: theme.border,
                alignSelf: "center",
              }}
            />
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              contentContainerStyle={{ gap: 20 }}
            >
              <Title>{title}</Title>
              <Body>{body}</Body>
            </ScrollView>
            <Button title={confirm} onPress={onConfirm} danger={danger} />
            <Button title={cancel} secondary onPress={onClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
export const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: {
    borderRadius: 22,
    padding: 20,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
    gap: 14,
    boxShadow: "0 2px 8px #0F2A220B",
  },
  title: {
    color: theme.ink,
    fontWeight: "700",
    fontSize: 26,
    lineHeight: 34,
    letterSpacing: -0.8,
  },
  cardTitle: {
    color: theme.ink,
    fontWeight: "700",
    fontSize: 17,
    lineHeight: 24,
    letterSpacing: -0.3,
  },
  body: { fontSize: 14, color: theme.ink, lineHeight: 22 },
  label: {
    color: theme.muted,
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 18,
  },
  button: {
    borderRadius: 16,
    minHeight: 52,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  chip: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    minHeight: 44,
    minWidth: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  chipText: {
    fontSize: 13,
    fontWeight: "600",
    color: theme.green,
    lineHeight: 18,
  },
  input: {
    backgroundColor: "white",
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: theme.ink,
    fontSize: 16,
    lineHeight: 22,
    minHeight: 52,
  },
  iconBox: {
    width: 48,
    height: 48,
    backgroundColor: theme.mint,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: theme.border,
    boxShadow: "0 1px 4px #0F2A220A",
  },
  hero: { padding: 24, gap: 14, borderRadius: 25, overflow: "hidden" },
  loading: {
    flex: 1,
    padding: 24,
    gap: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bg,
  },
  toast: {
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 15,
    backgroundColor: "#20323e",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    elevation: 5,
    shadowColor: "#14242b",
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  divider: { height: 1, backgroundColor: theme.border },
  stat: {
    flex: 1,
    minWidth: 130,
    padding: 17,
    borderRadius: 20,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
    gap: 6,
  },
});
