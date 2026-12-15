import type { PriceSearchResult } from "@thriftto/comparison";
import {
  createDemoSearch,
  DEMO_AREAS,
  InvalidSearchError,
  type SearchResult,
} from "@thriftto/comparison/demo";
import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { demoArea, detectPin, indianPin } from "./location";
import { permit } from "./locationPermission";
import Offers from "./Offers";
import {
  COVERAGE,
  type LiveArea,
  liveArea,
  livePrices,
  pricesEndpoint,
} from "./prices";
import { Discovery, Product, stores, useFavorites } from "./products";
import Shop from "./Shop";
import { Button, palette as c, Icon, Mark, useReducedMotion } from "./ui";

type Area = (typeof DEMO_AREAS)[number] | LiveArea;
type Result = SearchResult | PriceSearchResult | string;
const live = pricesEndpoint();
let demo: ReturnType<typeof createDemoSearch> | undefined;

function search(area: Area, query: string): SearchResult | string {
  if (!query.trim()) return "Enter a grocery to compare.";
  try {
    demo ??= createDemoSearch();
    const result = demo({ pin: area.pin, query });
    return result.groups.length
      ? result
      : `No demo matches in ${area.city}. Try a grocery below.`;
  } catch (error) {
    return error instanceof InvalidSearchError
      ? "Use 2–80 characters with a word or number."
      : "Demo prices are unavailable. Search again to retry.";
  }
}

function SearchBar({
  value,
  change,
  submit,
  browse,
}: {
  value: string;
  change: (text: string) => void;
  submit: () => void;
  browse: () => void;
}) {
  const input = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);
  const [opaque, setOpaque] = useState(true);
  useEffect(() => {
    if (
      Platform.OS !== "ios" ||
      !isGlassEffectAPIAvailable() ||
      !isLiquidGlassAvailable()
    )
      return;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setOpaque);
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setOpaque,
    );
    return () => subscription.remove();
  }, []);
  return (
    <View style={[s.search, opaque && s.fallback, focused && s.focus]}>
      {!opaque && (
        <GlassView
          colorScheme="dark"
          style={[StyleSheet.absoluteFill, s.glass]}
          pointerEvents="none"
        />
      )}
      <Icon name="search" size={22} color={c.muted} />
      <TextInput
        ref={input}
        value={value}
        accessibilityLabel="Search groceries"
        onChangeText={change}
        onFocus={() => {
          setFocused(true);
          browse();
        }}
        onBlur={() => setFocused(false)}
        onSubmitEditing={submit}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        selectTextOnFocus
        placeholder="Search groceries"
        placeholderTextColor={c.muted}
        keyboardAppearance="dark"
        selectionColor={c.mint}
        style={s.input}
      />
      {value.length > 0 && (
        <Button
          accessibilityLabel="Clear search"
          onPress={() => {
            change("");
            input.current?.focus();
          }}
        >
          <Icon name="close" color={c.muted} size={18} />
        </Button>
      )}
      <Button
        accessibilityLabel="Compare prices"
        onPress={submit}
        style={s.submit}
      >
        <Icon name="arrow" color={c.ink} size={22} />
      </Button>
    </View>
  );
}

const device = {
  foreground: () => AppState.currentState !== "background",
  enabled: Location.hasServicesEnabledAsync,
  permit,
  position: () =>
    Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }),
  geocode: Location.reverseGeocodeAsync,
};

function Locations({
  area,
  select,
  close,
  reduced,
}: {
  area: Area;
  select: (next: Area) => void;
  close: () => void;
  reduced: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInputInstance>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  useEffect(() => {
    if (Platform.OS === "ios" && message)
      AccessibilityInfo.announceForAccessibility(message);
  }, [message]);

  function stop() {
    cancel.current?.();
    cancel.current = null;
    setBusy(false);
    setMessage("");
  }

  function locate() {
    Keyboard.dismiss();
    if (cancel.current) return stop();
    setBusy(true);
    setMessage("Looking up your PIN…");
    cancel.current = detectPin(device, (result) => {
      stop();
      if ("error" in result) return setMessage(result.error);
      setPin(result.pin);
      const match = live ? liveArea(result.pin) : demoArea(result.pin);
      setMessage(
        typeof match === "string"
          ? match
          : `Suggested PIN: ${result.pin}${live ? "" : ` · ${match.city}`}. Check it, then tap Use PIN to confirm.`,
      );
    });
  }

  function confirmPin() {
    stop();
    const match = live ? liveArea(pin) : demoArea(pin);
    if (typeof match !== "string") return select(match);
    setMessage(match);
    if (!indianPin.test(pin.trim())) input.current?.focus();
    else Keyboard.dismiss();
  }

  function dismiss() {
    stop();
    Keyboard.dismiss();
    close();
  }

  return (
    <Modal
      transparent
      animationType={reduced ? "none" : "fade"}
      onRequestClose={dismiss}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[s.backdrop, { paddingTop: insets.top }]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={dismiss}
          accessible={false}
        />
        <View
          style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}
          accessibilityViewIsModal
          onAccessibilityEscape={dismiss}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <View style={s.header}>
              <Text accessibilityRole="header" style={s.heading}>
                {live ? "Choose your PIN" : "Choose a demo area"}
              </Text>
              <Button accessibilityLabel="Close area picker" onPress={dismiss}>
                <Icon name="close" />
              </Button>
            </View>
            <Text style={s.secondary}>
              Your device’s geocoder may send your location to its provider.
              thriftto doesn’t save your location.
            </Text>
            <Button onPress={locate} style={s.locate}>
              <Icon name="pin" color={c.mint} />
              <Text style={s.action}>
                {busy ? "Cancel lookup" : "Use current location"}
              </Text>
            </Button>
            <View style={[s.search, focused && s.focus]}>
              <TextInput
                ref={input}
                accessibilityLabel="Six-digit Indian PIN"
                value={pin}
                onChangeText={(value) => {
                  stop();
                  setPin(value);
                }}
                onFocus={() => {
                  if (cancel.current) stop();
                  setFocused(true);
                }}
                onBlur={() => setFocused(false)}
                inputMode="numeric"
                keyboardAppearance="dark"
                autoComplete="off"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={confirmPin}
                placeholder="Indian PIN"
                placeholderTextColor={c.muted}
                selectionColor={c.mint}
                style={s.input}
              />
              <Button onPress={confirmPin} style={s.usePin}>
                <Text style={s.pinLabel}>Use PIN</Text>
              </Button>
            </View>
            {message && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={s.feedback}
              >
                {message}
              </Text>
            )}
            {!live && <Text style={s.demo}>Demo areas</Text>}
            {(live ? [] : DEMO_AREAS).map((option) => (
              <Button
                key={option.pin}
                accessibilityState={{ selected: option.pin === area.pin }}
                onPress={() => {
                  stop();
                  select(option);
                }}
                style={s.location}
              >
                <Icon name="pin" color={c.mint} />
                <View style={s.grow}>
                  <Text style={s.city}>{option.city}</Text>
                  <Text style={s.secondary}>
                    {option.area} · {option.pin}
                  </Text>
                </View>
                {area.pin === option.pin && (
                  <Icon name="check" color={c.mint} />
                )}
              </Button>
            ))}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Compare() {
  const [area, setArea] = useState<Area>(
    live ? { pin: "560001", city: "Deliver to" } : DEMO_AREAS[0],
  );
  const [draft, setDraft] = useState("milk");
  const [query, setQuery] = useState("milk");
  const [result, setResult] = useState<Result | undefined>(() =>
    live ? undefined : search(area, query),
  );
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const [sku, setSku] = useState<string>();
  const [picker, setPicker] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [shop, setShop] = useState(false);
  const reduced = useReducedMotion();
  const favorites = useFavorites();
  const scroll = useRef<ScrollViewInstance>(null);
  const data = typeof result === "object" ? result : undefined;
  const group = data
    ? (data.groups.find((entry) => entry.sku === sku) ?? data.groups[0])
    : undefined;
  const showing = !browsing && draft === query;

  function cancel() {
    request.current?.abort();
    request.current = null;
  }

  function show(next: Result, location: Area) {
    setResult(next);
    scroll.current?.scrollTo({ y: 0, animated: !reduced });
    AccessibilityInfo.announceForAccessibility(
      typeof next === "string"
        ? next
        : next.groups.length
          ? `${next.groups.length} matching packs in ${live ? `PIN ${location.pin}` : location.city}`
          : `No live prices yet at PIN ${location.pin}`,
    );
  }

  function submit(next: string, location = area) {
    Keyboard.dismiss();
    setBrowsing(false);
    if (next !== query) setSku(undefined);
    setArea(location);
    setDraft(next);
    setQuery(next);
    cancel();
    if (!live) return show(search(location, next), location);
    const controller = new AbortController();
    request.current = controller;
    setResult("Checking stores…");
    livePrices(live, location.pin, next, controller.signal).then(
      (found) => {
        if (controller.signal.aborted) return;
        request.current = null;
        show(found, location);
      },
      () => {},
    );
  }

  return (
    <SafeAreaView style={s.root} edges={["top", "left", "right"]}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        ref={scroll}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={s.content}
      >
        <View style={s.header}>
          <View accessible accessibilityLabel="thriftto" style={s.brand}>
            <Mark />
            <Text style={s.wordmark}>thriftto</Text>
          </View>
          <Button
            accessibilityLabel={`${area.city}, PIN ${area.pin}. Change area`}
            onPress={() => {
              Keyboard.dismiss();
              setPicker(true);
            }}
            style={s.picker}
          >
            <Icon name="pin" color={c.mint} size={18} />
            <View style={s.shrink}>
              <Text style={s.city}>{area.city}</Text>
              <Text style={s.pin}>{area.pin}</Text>
            </View>
            <Icon name="down" size={16} />
          </Button>
        </View>
        <SearchBar
          value={draft}
          browse={() => setBrowsing(true)}
          change={(text) => {
            cancel();
            setDraft(text);
          }}
          submit={() => submit(draft)}
        />
        <Text style={s.demo}>
          {live
            ? `Live prices · PIN ${area.pin}`
            : `Demo data · ${area.city} · Not live`}
        </Text>
        <Button
          accessibilityLabel="Shop and capture prices"
          onPress={() => {
            Keyboard.dismiss();
            setShop(true);
          }}
          style={s.shop}
        >
          <Icon name="arrow" color={c.ink} size={20} />
          <Text style={s.pinLabel}>Shop & capture prices</Text>
        </Button>
        {showing && data && group ? (
          <>
            {data.truncated && (
              <Text style={s.secondary}>
                First {data.groups.length} matches. Refine your search for more.
              </Text>
            )}
            <Product
              favorites={favorites}
              group={group}
              groups={data.groups}
              choose={setSku}
              reduced={reduced}
            />
            <Offers
              key={`${area.pin}:${group.sku}`}
              group={group}
              reduced={reduced}
            />
          </>
        ) : (
          <>
            {showing && result !== undefined && (
              <Text accessibilityRole="alert" style={s.notice}>
                {typeof result === "string"
                  ? result
                  : `No live prices for “${query}” at PIN ${area.pin} yet.`}
              </Text>
            )}
            <Discovery
              saved={favorites.saved}
              choose={(name) => submit(name)}
            />
          </>
        )}
        {showing && data && "coverage" in data && (
          <View style={s.coverage}>
            <Text accessibilityRole="header" style={s.city}>
              Stores checked
            </Text>
            {data.coverage.map(({ provider, status }) => (
              <View
                key={provider}
                accessible
                accessibilityLabel={`${stores[provider]}: ${COVERAGE[status]}`}
                style={s.status}
              >
                <Text style={s.city}>{stores[provider]}</Text>
                <Text style={s.secondary}>{COVERAGE[status]}</Text>
              </View>
            ))}
          </View>
        )}
        <SafeAreaView edges={["bottom"]} />
      </ScrollView>
      {shop && (
        <Shop
          initialPin={area.pin}
          reduced={reduced}
          close={() => setShop(false)}
        />
      )}
      {picker && (
        <Locations
          area={area}
          close={() => setPicker(false)}
          reduced={reduced}
          select={(next) => {
            setPicker(false);
            submit(draft, next);
          }}
        />
      )}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Compare />
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ink },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  content: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 20,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 18,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  wordmark: {
    color: c.ivory,
    fontSize: 24,
    fontWeight: "800",
    letterSpacing: -1.3,
    flexShrink: 1,
  },
  picker: { gap: 7, flexShrink: 1 },
  city: { color: c.ivory, fontWeight: "600", fontSize: 15 },
  pin: { color: c.muted, fontSize: 13, letterSpacing: 1 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    padding: 6,
    paddingLeft: 17,
    borderRadius: 32,
    borderWidth: 1,
    borderColor: "#4B5B54",
  },
  fallback: { backgroundColor: "#212B28", borderTopColor: "#66766F" },
  glass: { borderRadius: 32 },
  focus: { borderColor: c.mint, borderTopColor: c.mint },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    color: c.ivory,
    fontSize: 19,
    fontWeight: "500",
    paddingHorizontal: 10,
  },
  submit: { borderRadius: 22, backgroundColor: c.mint },
  demo: { fontSize: 13, marginTop: 10, color: c.muted, alignSelf: "center" },
  notice: { color: c.ivory, fontSize: 18, fontWeight: "500", paddingTop: 26 },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0009" },
  sheet: {
    backgroundColor: c.surface,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    padding: 24,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
    maxHeight: "100%",
  },
  heading: { fontSize: 23, color: c.ivory, fontWeight: "700", flex: 1 },
  locate: { gap: 8, marginVertical: 8 },
  action: { color: c.mint, fontWeight: "600", fontSize: 16, flexShrink: 1 },
  usePin: {
    backgroundColor: c.mint,
    borderRadius: 22,
    paddingHorizontal: 14,
    maxWidth: "50%",
  },
  pinLabel: { color: c.ink, fontWeight: "700", flexShrink: 1 },
  shop: {
    gap: 8,
    marginTop: 14,
    justifyContent: "center",
    backgroundColor: c.mint,
    borderRadius: 22,
    paddingHorizontal: 18,
  },
  coverage: { marginTop: 24, gap: 4 },
  status: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  feedback: { color: c.ivory, marginTop: 10 },
  location: {
    gap: 14,
    paddingVertical: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  secondary: { color: c.muted, fontSize: 14, marginTop: 4 },
});
