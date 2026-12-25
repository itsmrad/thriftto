import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import {
  DefaultTheme,
  NavigationContainer,
  useIsFocused,
} from "@react-navigation/native";
import { requireNativeView } from "expo";
import { type ReactNode, useLayoutEffect, useState } from "react";
import {
  Keyboard,
  Platform,
  StyleSheet,
  useWindowDimensions,
  type ViewProps,
} from "react-native";
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { enableScreens } from "react-native-screens";
import type { Provider } from "../capture";
import { space, type, weights } from "../tokens";
import { palette as c, Icon, scheme } from "../ui";
import {
  groceryOf,
  Rides,
  RidesSoon,
  ridesOn,
  ridesSoon,
  Shopping,
  shoppingOn,
} from "./modes";

/** One tab alone needs no bar, so then the app is Grocery and nothing else. */
export const tabbed = shoppingOn || ridesOn || ridesSoon;

/** What the Grocery tab hears from the tabs around it, and tells them. */
export type GroceryTab = {
  /** It is in front. Behind another tab its pages go on. */
  active: boolean;
  /** Whether a grocery search runs. */
  busy: (on: boolean) => void;
  /**
   * A shop's page on a grocery store's site was opened: that store's place may have changed. A new object each
   * time, also when Shop comes in front or goes behind, as that page can still be open there. `inFront`: Shop is.
   */
  visit?: { provider: Provider; inFront: boolean } | undefined;
};

/**
 * Its screens give a tab behind another one `display: "none"`, whatever the tab library is told. An iPhone then
 * ends that tab's pages, and Android gives them no size, so nothing on them can be read. Plain views only lie
 * behind the tab in front. See docs/adr/0011-tabs-as-plain-views.md.
 * shortcut: this holds for the whole app, so a native stack needs another way to keep the tabs' pages.
 */
enableScreens(false);

const Tab = createBottomTabNavigator();
const theme = {
  ...DefaultTheme,
  dark: scheme === "dark",
  // The bar's labels take this one: the app's own typeface, not a medium cut of it.
  fonts: { ...DefaultTheme.fonts, medium: DefaultTheme.fonts.regular },
  colors: {
    primary: c.ivory,
    background: c.ink,
    card: c.ink,
    text: c.ivory,
    border: c.border,
    notification: c.warning,
  },
};
const ICON = 24;

/**
 * Android's keyboard focus would go into a tab behind another one: React Native can't forbid that for all it holds.
 * Our own view in modules/tab-focus does.
 */
const TabFocus =
  tabbed && Platform.OS === "android"
    ? requireNativeView<ViewProps & { behind: boolean }>("TabFocus")
    : undefined;

/**
 * Beside the bar a tab reaches less far down than the screen, so it measures its own safe area.
 * Otherwise what sits at its bottom would keep clear of the home indicator a second time.
 */
function Scene({ children }: { children: (active: boolean) => ReactNode }) {
  const active = useIsFocused();
  // Its text field would keep the focus behind another tab, and take Enter from a keyboard there. This runs as the
  // tab goes behind, before anything in the tab in front can take the focus.
  useLayoutEffect(
    () => (active ? () => Keyboard.dismiss() : undefined),
    [active],
  );
  const scene = <SafeAreaProvider>{children(active)}</SafeAreaProvider>;
  return TabFocus ? (
    <TabFocus behind={!active} style={s.scene}>
      {scene}
    </TabFocus>
  ) : (
    scene
  );
}

/** All tabs are mounted from the start and stay attached: a page taken out of the window would reload or stop. */
export function Tabs({ grocery }: { grocery: (tab: GroceryTab) => ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [visit, setVisit] = useState<GroceryTab["visit"]>();
  const { fontScale } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  // Three tabs side by side have room for twice the size. A long press shows an iPhone's larger one.
  const scale = Math.min(fontScale, 2);
  const lineHeight = Math.ceil(type.micro.lineHeight * scale);
  const tab = (
    title: string,
    icon: "basket" | "tag" | "car",
    render: (active: boolean) => ReactNode,
    /** It came in front, or went behind. */
    moved?: (inFront: boolean) => void,
  ) => (
    <Tab.Screen
      name={title}
      listeners={{ focus: () => moved?.(true), blur: () => moved?.(false) }}
      options={{
        tabBarIcon: ({ color, focused }) => (
          <Icon name={icon} size={ICON} color={color} filled={focused} />
        ),
      }}
    >
      {() => <Scene>{render}</Scene>}
    </Tab.Screen>
  );
  return (
    <NavigationContainer theme={theme}>
      <Tab.Navigator
        screenOptions={({ navigation }) => ({
          lazy: false,
          headerShown: false,
          tabBarInactiveTintColor: c.muted,
          tabBarLabelPosition: "below-icon",
          tabBarAllowFontScaling: false,
          tabBarLabelStyle: {
            fontSize: type.micro.fontSize * scale,
            lineHeight,
            fontWeight: navigation.isFocused() ? weights.bold : weights.regular,
          },
          tabBarStyle: {
            height: space.l + ICON + space.xs + lineHeight + bottom,
            borderTopWidth: StyleSheet.hairlineWidth,
          },
        })}
      >
        {tab("Grocery", "basket", (active) =>
          grocery({ active, busy: setBusy, visit }),
        )}
        {shoppingOn &&
          tab(
            "Shop",
            "tag",
            (active) => (
              <Shopping
                active={active}
                groceriesBusy={busy}
                onVisit={(shop) => {
                  const provider = groceryOf[shop];
                  if (provider) setVisit({ provider, inFront: active });
                }}
              />
            ),
            (inFront) => setVisit((last) => last && { ...last, inFront }),
          )}
        {(ridesOn || ridesSoon) &&
          tab("Rides", "car", (active) =>
            ridesOn ? <Rides active={active} /> : <RidesSoon />,
          )}
      </Tab.Navigator>
    </NavigationContainer>
  );
}

const s = StyleSheet.create({ scene: { flex: 1 } });
