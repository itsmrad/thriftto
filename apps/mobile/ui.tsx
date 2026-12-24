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
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  type PressableProps,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import {
  initialWindowMetrics,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import type { Provider } from "./products";
import { useStoreIcon } from "./store-icons";
import { motion, radius, space, themes, type } from "./tokens";

const ios = Platform.OS === "ios";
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

// shortcut: resolved once at launch from the system setting; a theme change mid-session applies on the next launch.
export const scheme =
  Appearance.getColorScheme() === "light" ? "light" : "dark";
const colours = themes[scheme];
export const palette = {
  ...colours,
  focus: colours.ivory,
  // iOS thins this colour itself and paints the cursor with it; Android paints it as it is.
  selection: ios ? colours.ivory : colours.selection,
};

void SystemUI.setBackgroundColorAsync(palette.ink).catch(() => undefined);

export const serif = ios ? "Georgia" : "serif";

export function confirmExternal(
  url: string,
  /** The payment app this link opens, as `checkoutDecision` says. */
  app?: string,
  /** Called once the question is gone: whether the user chose to open it. */
  answered?: (opens: boolean) => void,
) {
  const target = URL.parse(url);
  if (
    !target ||
    (!app && !["https:", "http:", "tel:", "mailto:"].includes(target.protocol))
  )
    return;
  Alert.alert(
    "Leave thriftto?",
    app
      ? `Open ${app} to pay?`
      : `Open ${target.hostname || target.protocol} in another app?`,
    [
      { text: "Cancel", style: "cancel", onPress: () => answered?.(false) },
      {
        text: "Open",
        onPress: () => {
          answered?.(true);
          void Linking.openURL(url).catch(() =>
            app
              ? Alert.alert(
                  `Couldn’t open ${app}`,
                  "It may not be on this phone. The payment page is still open, so you can pay another way.",
                )
              : Alert.alert("Couldn’t open the link."),
          );
        },
      },
    ],
    // Android takes it away without an answer when another alert comes.
    { onDismiss: () => answered?.(false) },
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

const easeOut = Easing.bezier(...motion.out);

/** Comes up from the bottom edge. With reduced motion it only fades in. */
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
  const { height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  // The sheet covers the whole window, but in a tab `bottom` ends above the tab bar.
  const end = {
    paddingBottom: Math.max(
      bottom,
      initialWindowMetrics?.insets.bottom ?? 0,
      space.l,
    ),
  };
  const below = useRef(new Animated.Value(reduced ? 0 : 1)).current;
  // The phone's own fade takes the whole window and shows the page through the rising sheet. An iPhone can use it for closing only; Android would build the window again.
  const [fades, setFades] = useState(reduced || !ios);
  useEffect(() => {
    if (reduced) {
      below.setValue(0);
      return;
    }
    const rise = Animated.timing(below, {
      toValue: 0,
      duration: motion.mid,
      easing: easeOut,
      useNativeDriver: true,
    });
    rise.start(({ finished }) => finished && setFades(true));
    return () => rise.stop();
  }, [below, reduced]);
  const translateY = below.interpolate({
    inputRange: [0, 1],
    outputRange: [0, height],
  });
  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType={fades ? "fade" : "none"}
      onRequestClose={close}
    >
      <KeyboardAvoidingView style={styles.over} behavior={design.keyboard}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.scrim,
            {
              opacity: below.interpolate({
                inputRange: [0, 1],
                outputRange: [1, 0],
              }),
            },
          ]}
        />
        <Pressable
          accessible={false}
          style={StyleSheet.absoluteFill}
          onPress={close}
        />
        <SafeAreaView
          edges={["top"]}
          pointerEvents="box-none"
          style={styles.inset}
        >
          <Animated.View
            style={[
              styles.sheet,
              footer ? end : undefined,
              { transform: [{ translateY }] },
            ]}
            accessibilityViewIsModal
            onAccessibilityEscape={close}
          >
            <View style={styles.heading}>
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
              // Without a footer the content runs on to the screen's edge.
              contentContainerStyle={[styles.content, !footer && end]}
            >
              {children}
            </ScrollView>
            {footer}
          </Animated.View>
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

/** Wordmark initial, brand background, brand ink: what stands for a store until, or unless, its own icon is here. */
const marks: Record<Provider, [string, string, string]> = {
  blinkit: ["b", "#F8CB46", "#1C1C1C"],
  zepto: ["z", "#4B1A8C", "#FFFFFF"],
  instamart: ["i", "#FC8019", "#FFFFFF"],
  bigbasket: ["bb", "#84C225", "#FFFFFF"],
  "amazon-now": ["a", "#232F3E", "#FF9900"],
  "flipkart-minutes": ["f", "#2874F0", "#FFE11B"],
  jiomart: ["j", "#0078AD", "#FFFFFF"],
};

export function StoreMark({
  provider,
  small = false,
  size,
}: {
  provider: Provider;
  small?: boolean;
  size?: number;
}) {
  const [mark, backgroundColor, color] = marks[provider];
  const icon = useStoreIcon(provider);
  /** The letter stays until the picture has really drawn, and for good if it can't. */
  const [drawn, setDrawn] = useState<string>();
  const [broken, setBroken] = useState<string>();
  const shown = !!icon && drawn === icon;
  return (
    <View
      aria-hidden
      style={[
        styles.monogram,
        small && styles.small,
        size !== undefined && {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.28),
        },
        { backgroundColor },
        shown && styles.icon,
      ]}
    >
      {!shown && (
        <Text
          allowFontScaling={false}
          style={[
            styles.mark,
            { color },
            mark.length > 1 && { fontSize: 19 },
            small && { fontSize: mark.length > 1 ? 13 : 16 },
            size !== undefined && {
              fontSize: Math.round(size * (mark.length > 1 ? 0.4 : 0.5)),
            },
          ]}
        >
          {mark}
        </Text>
      )}
      {icon && icon !== broken && (
        <Image
          source={{ uri: icon }}
          resizeMode="contain"
          fadeDuration={0}
          accessibilityIgnoresInvertColors
          onLoad={() => setDrawn(icon)}
          onError={() => setBroken(icon)}
          style={[StyleSheet.absoluteFill, !shown && styles.unseen]}
        />
      )}
    </View>
  );
}

/** A brand-coloured dot for dense rows where a full mark would crowd the text. */
export function StoreDot({ provider }: { provider: Provider }) {
  return (
    <View
      aria-hidden
      style={[styles.dot, { backgroundColor: marks[provider][1] }]}
    />
  );
}

const paths = {
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  clock: "M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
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
  next: "m9 6 6 6-6 6",
  back: "m15 18-6-6 6-6",
  store:
    "M3 9.5 4.5 4h15L21 9.5M3 9.5a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12v8h14v-8M10 20v-5h4v5",
  repeat:
    "M3 12a9 9 0 0 1 15.5-6.3L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.3L3 16M3 21v-5h5",
  basket: "M3 10h18l-2 10H5L3 10ZM8 10l3-6M16 10l-3-6",
  tag: "M4 4h7.5L21 13.5 13.5 21 4 11.5V4ZM8 8h.01",
  car: "M5 17H2v-4.5l3-1L8 6h7l4 5.5 3 1V17h-3M9 17h6M5 11.5h14M9 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM19 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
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

const PressableView = Animated.createAnimatedComponent(Pressable);

/** Whether the phone asks for less motion: yes until it has answered. Buttons read it here, not each from the phone. */
let still = true;
void AccessibilityInfo.isReduceMotionEnabled().then((on) => {
  still = on;
});
AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => {
  still = on;
});

export function Button({
  style,
  onPress,
  onPressIn,
  onPressOut,
  ownPress = false,
  ...props
}: Omit<PressableProps, "style"> & {
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  /** The caller shows the press itself, by another ground. */
  ownPress?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const { backgroundColor, borderWidth, borderRadius } =
    StyleSheet.flatten(style) ?? {};
  const press = useRef(new Animated.Value(0)).current;
  const move = (toValue: number) => {
    if (ios && !ownPress)
      Animated.timing(press, {
        toValue,
        duration: motion.press,
        easing: easeOut,
        useNativeDriver: true,
      }).start();
  };
  const shrinks = !still && !!(backgroundColor || borderWidth);
  const pressed = shrinks
    ? {
        transform: [
          {
            scale: press.interpolate({
              inputRange: [0, 1],
              outputRange: [1, 0.97],
            }),
          },
        ],
      }
    : {
        opacity: press.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 0.6],
        }),
      };
  // Round ends cut words: none without a fill or outline, and a tall pill stops at a card's corner.
  const corner = Math.min(
    Number(
      borderRadius ?? (backgroundColor || borderWidth ? design.action : 0),
    ),
    28,
  );
  return (
    <PressableView
      accessibilityRole="button"
      android_ripple={{
        color:
          backgroundColor === palette.green
            ? `${palette.onGreen}40`
            : palette.selection,
        foreground: true,
      }}
      {...props}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={(event) => {
        void Haptics.selectionAsync().catch((error: unknown) =>
          console.warn("Selection feedback unavailable", error),
        );
        onPress?.(event);
      }}
      onPressIn={(event) => {
        move(1);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        move(0);
        onPressOut?.(event);
      }}
      style={[
        styles.button,
        props.disabled && styles.disabled,
        style,
        { borderRadius: corner },
        ios && !ownPress && !props.disabled && pressed,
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
  over: { flex: 1 },
  scrim: { backgroundColor: "#000000A3" },
  inset: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    alignSelf: "center",
    maxWidth: 640,
    width: "100%",
    maxHeight: "95%",
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderCurve: "continuous",
    backgroundColor: palette.surface,
    // An outline, not a border: no shadow shows on black, and a border would push the content in.
    outlineWidth: StyleSheet.hairlineWidth,
    outlineColor: palette.edge,
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
  },
  title: { ...type.title, color: palette.ivory, flexShrink: 1 },
  close: { backgroundColor: palette.hint, borderRadius: radius.pill },
  content: { paddingHorizontal: space.l, paddingBottom: space.s, gap: space.s },
  small: { width: 26, height: 26, borderRadius: 9 },
  // The edge shows a dark dot on black.
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: palette.outline,
  },
  monogram: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: { fontSize: 24, fontWeight: "700", letterSpacing: -1 },
  // White behind a see-through icon, in dark too; the hairline shows where a white or a black one ends.
  icon: {
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
    overflow: "hidden",
  },
  unseen: { opacity: 0 },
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
    borderTopColor: scheme === "light" ? palette.border : palette.edge,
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
    borderCurve: "continuous",
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.5 },
  focus: { outlineWidth: 2, outlineOffset: 2, outlineColor: palette.focus },
});
