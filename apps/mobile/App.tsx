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
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Keyboard,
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
import Offers from "./Offers";
import { Discovery, Product, useFavorites } from "./products";
import { Button, palette as c, Icon, Mark, useReducedMotion } from "./ui";

type Area = (typeof DEMO_AREAS)[number];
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
        accessibilityLabel="Search demo groceries"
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
  return (
    <Modal
      transparent
      animationType={reduced ? "none" : "fade"}
      onRequestClose={close}
    >
      <View style={[s.backdrop, { paddingTop: insets.top }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={close}
          accessible={false}
        />
        <View
          style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}
          accessibilityViewIsModal
          onAccessibilityEscape={close}
        >
          <View style={s.header}>
            <Text accessibilityRole="header" style={s.heading}>
              Choose a demo area
            </Text>
            <Button accessibilityLabel="Close area picker" onPress={close}>
              <Icon name="close" />
            </Button>
          </View>
          <ScrollView>
            {DEMO_AREAS.map((option) => (
              <Button
                key={option.pin}
                accessibilityState={{ selected: option.pin === area.pin }}
                onPress={() => select(option)}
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
      </View>
    </Modal>
  );
}

function Compare() {
  const [area, setArea] = useState<Area>(DEMO_AREAS[0]);
  const [draft, setDraft] = useState("milk");
  const [query, setQuery] = useState("milk");
  const [result, setResult] = useState(() => search(area, query));
  const [sku, setSku] = useState<string>();
  const [picker, setPicker] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const reduced = useReducedMotion();
  const favorites = useFavorites();
  const scroll = useRef<ScrollViewInstance>(null);
  const group =
    typeof result !== "string"
      ? (result.groups.find((entry) => entry.sku === sku) ?? result.groups[0])
      : undefined;

  function submit(next: string, location = area) {
    Keyboard.dismiss();
    setBrowsing(false);
    if (next !== query) setSku(undefined);
    setArea(location);
    setDraft(next);
    setQuery(next);
    const data = search(location, next);
    setResult(data);
    scroll.current?.scrollTo({ y: 0, animated: !reduced });
    AccessibilityInfo.announceForAccessibility(
      typeof data === "string"
        ? data
        : `${data.groups.length} matching packs in ${location.city}`,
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
          change={setDraft}
          submit={() => submit(draft)}
        />
        <Text style={s.demo}>Demo data · {area.city} · Not live</Text>
        {!browsing && draft === query && typeof result !== "string" && group ? (
          <>
            {result.truncated && (
              <Text style={s.secondary}>
                First {result.groups.length} matches. Refine your search for
                more.
              </Text>
            )}
            <Product
              favorites={favorites}
              group={group}
              groups={result.groups}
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
            {!browsing && draft === query && typeof result === "string" && (
              <Text accessibilityRole="alert" style={s.notice}>
                {result}
              </Text>
            )}
            <Discovery
              saved={favorites.saved}
              choose={(name) => submit(name)}
            />
          </>
        )}
        <SafeAreaView edges={["bottom"]} />
      </ScrollView>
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
  location: {
    gap: 14,
    paddingVertical: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  secondary: { color: c.muted, fontSize: 14, marginTop: 4 },
});
