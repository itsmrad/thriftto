import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import * as Haptics from "expo-haptics";
import * as SystemUI from "expo-system-ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Appearance,
  AppState,
  Easing,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  PlatformColor,
  Pressable,
  type PressableProps,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import type { Provider } from "./products";

const ios = Platform.OS === "ios";
const android = Platform.OS === "android";
export const design = {
  target: ios ? 44 : 48,
  card: ios ? 22 : 28,
  action: ios ? 99 : 16,
  field: ios ? 36 : 24,
  chip: ios ? 24 : 14,
  comparison: ios ? 26 : 32,
  offer: ios ? 16 : 22,
  title: ios ? 22 : 24,
  body: ios ? 17 : 16,
  buttonText: {
    fontSize: ios ? 17 : 16,
    fontWeight: "700",
    flexShrink: 1,
    textAlign: "center",
    paddingVertical: 8,
  } as const,
  duration: ios ? 200 : 260,
  easing: ios ? Easing.out(Easing.cubic) : Easing.bezier(0.2, 0, 0, 1),
  shadow: ios ? "0px 5px 14px #0000003D" : "0px 2px 6px #00000024",
  keyboard: ios ? ("padding" as const) : undefined,
  ios,
};

const themes = {
  dark: {
    ink: "#101413",
    surface: "#1A211F",
    border: "#303B36",
    muted: "#B5C1BA",
    placeholder: "#CBD6CF",
    mint: "#B7F2D1",
    ivory: "#F5F5ED",
    raised: "#212B28",
    outline: "#74877D",
    warning: "#FFBEAA",
    tinted: "#1B3329",
    tile: "#EEF2F0",
    green: "#5BD88E",
    greenSoft: "#13261B",
    glass: "#10141399",
    hint: "#FFFFFF17",
  },
  light: {
    ink: "#F4F6F5",
    surface: "#FFFFFF",
    border: "#DCE3DF",
    muted: "#55625D",
    placeholder: "#65716C",
    mint: "#0B7A1D",
    ivory: "#16201C",
    raised: "#FFFFFF",
    outline: "#8C9A93",
    warning: "#B3261E",
    tinted: "#E6F4EA",
    tile: "#F2F5F3",
    green: "#0B7A1D",
    greenSoft: "#F1FBF3",
    glass: "#FFFFFFB3",
    hint: "#0000000F",
  },
};
// shortcut: resolved once at launch from the system setting; a theme change mid-session applies on the next launch.
export const scheme =
  Appearance.getColorScheme() === "light" ? "light" : "dark";
export const palette = {
  ...themes[scheme],
  focus:
    android && Number(Platform.Version) >= 31
      ? PlatformColor("@android:color/system_accent1_200")
      : themes[scheme].mint,
};

if (android)
  void SystemUI.setBackgroundColorAsync(palette.ink).catch(() => undefined);

export const serif = ios ? "Georgia" : "serif";

export function confirmExternal(url: string) {
  const target = URL.parse(url);
  if (
    !target ||
    !["https:", "http:", "tel:", "mailto:"].includes(target.protocol)
  )
    return;
  Alert.alert(
    "Leave thriftto?",
    `Open ${target.hostname || target.protocol} in another app?`,
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Open",
        onPress: () =>
          void Linking.openURL(url).catch(() =>
            Alert.alert("Couldn’t open the link."),
          ),
      },
    ],
  );
}

export function Material({ radius }: { radius: number }) {
  const [opaque, setOpaque] = useState(true);
  useEffect(() => {
    if (!ios || !isGlassEffectAPIAvailable() || !isLiquidGlassAvailable())
      return;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setOpaque);
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setOpaque,
    );
    return () => subscription.remove();
  }, []);
  const style = [
    StyleSheet.absoluteFill,
    { borderRadius: radius, boxShadow: design.shadow },
  ];
  return opaque ? (
    <View pointerEvents="none" style={[style, styles.fallback]} />
  ) : (
    <GlassView colorScheme={scheme} style={style} pointerEvents="none" />
  );
}

export function Bar({ children }: { children: ReactNode }) {
  return (
    <View style={styles.bar}>
      <Material radius={design.card} />
      {children}
    </View>
  );
}

export function Sheet({
  children,
  title,
  closeLabel,
  close,
  reduced,
  background,
  footer,
}: {
  children: ReactNode;
  title: string;
  closeLabel: string;
  close: () => void;
  reduced: boolean;
  background?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType={reduced ? "none" : "fade"}
      onRequestClose={close}
    >
      <KeyboardAvoidingView style={styles.scrim} behavior={design.keyboard}>
        <Pressable
          accessible={false}
          style={StyleSheet.absoluteFill}
          onPress={close}
        />
        <SafeAreaView pointerEvents="box-none" style={styles.inset}>
          <View
            style={styles.sheet}
            accessibilityViewIsModal
            onAccessibilityEscape={close}
          >
            <Material radius={design.card} />
            <View style={styles.heading}>
              {ios && <View style={{ width: design.target }} />}
              <Text accessibilityRole="header" style={styles.title}>
                {title}
              </Text>
              <Button
                accessibilityLabel={closeLabel}
                onPress={close}
                style={styles.close}
              >
                <Icon name="close" size={18} />
              </Button>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={styles.content}
            >
              {children}
            </ScrollView>
            {footer}
          </View>
        </SafeAreaView>
        {background}
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Skeleton() {
  return (
    <View aria-hidden style={styles.skeleton}>
      <View style={styles.bone} />
      <View style={[styles.bone, { width: "60%" }]} />
    </View>
  );
}

const marks: Record<Provider, [string, string, string]> = {
  blinkit: ["b", "#FBE36D", "#183327"],
  zepto: ["Z", "#7A45D0", "#FFFFFF"],
  instamart: ["i", "#B5471B", "#FFFFFF"],
  bigbasket: ["bb", "#AFD974", "#18250A"],
  "amazon-now": ["a", "#344867", "#FFCF88"],
  "flipkart-minutes": ["F", "#3357B1", "#FFE688"],
  jiomart: ["J", "#0A2885", "#FFFFFF"],
};

export function StoreMark({
  provider,
  small = false,
}: {
  provider: Provider;
  small?: boolean;
}) {
  const [mark, backgroundColor, color] = marks[provider];
  return (
    <View
      aria-hidden
      style={[styles.monogram, small && styles.small, { backgroundColor }]}
    >
      <Text
        allowFontScaling={false}
        style={[
          styles.mark,
          { color },
          mark.length > 1 && { fontSize: 19 },
          small && { fontSize: mark.length > 1 ? 13 : 16 },
        ]}
      >
        {mark}
      </Text>
    </View>
  );
}

const paths = {
  plus: "M5 12h14M12 5v14",
  heart:
    "M12 21S2 15 2 8.5a5.5 5.5 0 0 1 10-3.2 5.5 5.5 0 0 1 10 3.2C22 15 12 21 12 21Z",
  search: "M17 17l4 4 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  down: "m6 9 6 6 6-6",
  up: "m6 15 6-6 6 6",
  close: "M6 6l12 12M6 18 18 6",
  check: "m4 12 5 5L20 6",
  bag: "M4 8h16l1 13H3L4 8ZM8 10V7a4 4 0 0 1 8 0v3",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
};

export function Icon({
  name,
  color = palette.ivory,
  size = 20,
  filled = false,
}: {
  name: keyof typeof paths;
  color?: string;
  size?: number;
  filled?: boolean;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={paths[name]}
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={filled ? color : "none"}
      />
    </Svg>
  );
}

export function Mark() {
  return (
    <Svg width={31} height={31} viewBox="0 0 40 40">
      <Path
        fill={palette.mint}
        d="M1 18 17 4h20L21 18H1Zm2 18 16-14h20L23 36H3Z"
      />
    </Svg>
  );
}

export function Button({
  style,
  onPress,
  ...props
}: Omit<PressableProps, "style"> & {
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      android_ripple={{ color: "#8BADA54D", foreground: true }}
      {...props}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={(event) => {
        void Haptics.selectionAsync().catch((error: unknown) =>
          console.warn("Selection feedback unavailable", error),
        );
        onPress?.(event);
      }}
      style={({ pressed }) => [
        styles.button,
        style,
        pressed && ios && { opacity: 0.72 },
        props.disabled && { opacity: 0.5 },
        focused && styles.focus,
      ]}
    />
  );
}

export function useQuoteTime() {
  const [, setTick] = useState(Date.now);
  useEffect(() => {
    const update = () => setTick(Date.now());
    const timer = setInterval(update, 30_000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") update();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return new Date();
}
export function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduced,
    );
    return () => subscription.remove();
  }, []);
  return reduced;
}

export function Reveal({
  children,
  reduced,
}: {
  children: ReactNode;
  reduced: boolean;
}) {
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: design.duration,
      easing: design.easing,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, reduced]);
  return (
    <Animated.View
      style={{
        opacity: progress,
        transform: [
          {
            translateY: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [ios ? 6 : 14, 0],
            }),
          },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: "#000000A3" },
  inset: { flex: 1, justifyContent: "flex-end", padding: 16 },
  sheet: {
    alignSelf: "center",
    maxWidth: 640,
    width: "100%",
    maxHeight: "95%",
    paddingBottom: 14,
    borderRadius: design.card,
    boxShadow: "0px 12px 28px #00000066",
    backgroundColor: ios ? palette.glass : palette.raised,
    elevation: 8,
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    padding: 16,
    paddingLeft: ios ? 16 : 20,
  },
  title: {
    color: palette.ivory,
    fontSize: ios ? 19 : design.title,
    textAlign: ios ? "center" : "left",
    fontWeight: "700",
    flexShrink: 1,
    letterSpacing: -0.6,
  },
  close: { backgroundColor: ios ? palette.hint : palette.ink },
  content: { paddingHorizontal: 16, paddingBottom: 6, gap: 8 },
  small: { width: 26, height: 26, borderRadius: 9 },
  monogram: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: { fontSize: 24, fontWeight: "800", letterSpacing: -1 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginHorizontal: 12,
    marginVertical: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  fallback: {
    backgroundColor: palette.raised,
    borderWidth: ios ? 1 : 0,
    borderColor: palette.border,
    borderTopColor: scheme === "light" ? palette.border : "#53665D",
  },
  skeleton: { gap: 6, marginTop: 8 },
  bone: {
    backgroundColor: palette.border,
    height: 8,
    borderRadius: 4,
    width: "85%",
  },
  button: {
    minWidth: design.target,
    minHeight: design.target,
    maxWidth: "100%",
    borderRadius: design.action,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  focus: { outlineWidth: 2, outlineOffset: 2, outlineColor: palette.focus },
});
