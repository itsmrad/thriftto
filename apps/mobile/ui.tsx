import * as Haptics from "expo-haptics";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  type PressableProps,
  type StyleProp,
  StyleSheet,
  type ViewStyle,
} from "react-native";
import Svg, { Path } from "react-native-svg";

export const palette = {
  ink: "#101413",
  surface: "#1A211F",
  border: "#303B36",
  muted: "#B5C1BA",
  mint: "#B7F2D1",
  ivory: "#F5F5ED",
};

export const serif = Platform.OS === "ios" ? "Georgia" : "serif";

const paths = {
  heart:
    "M12 21S2 15 2 8.5a5.5 5.5 0 0 1 10-3.2 5.5 5.5 0 0 1 10 3.2C22 15 12 21 12 21Z",
  search: "M17 17l4 4 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  down: "m6 9 6 6 6-6",
  up: "m6 15 6-6 6 6",
  close: "M6 6l12 12M6 18 18 6",
  check: "m4 12 5 5L20 6",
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
}: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle> }) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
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
        pressed && { opacity: 0.65 },
        focused && styles.focus,
      ]}
    />
  );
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
      duration: 180,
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
              outputRange: [6, 0],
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
  button: {
    minWidth: 44,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  focus: { outlineWidth: 2, outlineOffset: 2, outlineColor: palette.mint },
});
