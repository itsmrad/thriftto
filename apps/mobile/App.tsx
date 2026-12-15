import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PriceSearchResult } from "@thriftto/comparison";
import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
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
import { CartSheet, useCart } from "./Cart";
import {
  ingestEndpoint,
  type Provider,
  parseToken,
  type ReviewItem,
  sendObservations,
  TOKEN_KEY,
} from "./capture";
import { addToCart } from "./cart";
import { detectPin, indianPin, pinArea } from "./location";
import { permit } from "./locationPermission";
import Offers from "./Offers";
import { COVERAGE, livePrices, pricesEndpoint } from "./prices";
import { Discovery, Product, stores, useFavorites } from "./products";
import Shop from "./Shop";
import {
  ConnectStores,
  HiddenPages,
  Results,
  StorePage,
  useConnected,
  type Visible,
} from "./Stores";
import {
  deliver,
  groupByPack,
  type Job,
  KEPT_KEY,
  type StoreResult,
  startSearch,
} from "./search";
import { Button, palette as c, Icon, Mark, useReducedMotion } from "./ui";

type Area = { pin: string };
const live = pricesEndpoint();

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
  area: Area | undefined;
  select: (next: Area) => void;
  close: () => void;
  reduced: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [pin, setPin] = useState(area?.pin ?? "");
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
      setMessage(
        `Suggested PIN: ${result.pin}. Check it, then tap Use PIN to confirm.`,
      );
    });
  }

  function confirmPin() {
    stop();
    const match = pinArea(pin);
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
                Choose your PIN
              </Text>
              <Button accessibilityLabel="Close PIN picker" onPress={dismiss}>
                <Icon name="close" />
              </Button>
            </View>
            <Text style={s.secondary}>
              Your device’s geocoder may send your location to its provider.
              thriftto doesn’t save your location. Set the same delivery
              location on each store.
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
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

async function savedToken() {
  try {
    return parseToken((await SecureStore.getItemAsync(TOKEN_KEY)) ?? "");
  } catch {
    return undefined;
  }
}

function Compare() {
  const [area, setArea] = useState<Area>();
  const [draft, setDraft] = useState("milk");
  const [query, setQuery] = useState("milk");
  const [result, setResult] = useState<PriceSearchResult | string>();
  const request = useRef<AbortController | null>(null);
  const run = useRef<ReturnType<typeof startSearch> | null>(null);
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  const [storeResults, setStoreResults] = useState<
    Partial<Record<Provider, StoreResult | "loading">>
  >({});
  const [found, setFound] = useState<ReviewItem[]>([]);
  const [note, setNote] = useState("");
  const [page, setPage] = useState<Visible>();
  const [storesOpen, setStoresOpen] = useState(false);
  const [debug, setDebug] = useState(false);
  const [sku, setSku] = useState<string>();
  const [picker, setPicker] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [shop, setShop] = useState(false);
  const { connected, connect, disconnect } = useConnected();
  const { cart, update: updateCart } = useCart();
  const [cartOpen, setCartOpen] = useState(false);
  const cartCount = cart.reduce((sum, entry) => sum + entry.quantity, 0);
  const reduced = useReducedMotion();
  const favorites = useFavorites();
  const scroll = useRef<ScrollViewInstance>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      run.current?.cancel();
    },
    [],
  );
  const data = typeof result === "object" ? result : undefined;
  const group = data
    ? (data.groups.find((entry) => entry.sku === sku) ?? data.groups[0])
    : undefined;
  const showing = !browsing && draft === query;
  const searched = Object.keys(storeResults).length > 0;

  function cancel() {
    request.current?.abort();
    request.current = null;
    run.current?.cancel();
    run.current = null;
  }

  function searchStores(next: string, pin: string | undefined) {
    if (!connected.length) return;
    setStoreResults(
      Object.fromEntries(connected.map((provider) => [provider, "loading"])),
    );
    setFound([]);
    setNote("");
    const current = startSearch({
      query: next,
      connected,
      mount: setJobs,
      update: (provider, outcome) => {
        setStoreResults((all) => ({ ...all, [provider]: outcome }));
        if (outcome.status === "found")
          setFound((items) => [...items, ...outcome.items]);
      },
      done: (items) => {
        if (run.current !== current) return;
        run.current = null;
        AccessibilityInfo.announceForAccessibility(
          `${items.length} prices from your stores`,
        );
        void savedToken().then((token) =>
          deliver({
            items,
            pin,
            token,
            endpoint: ingestEndpoint(),
            send: (endpoint, key, body) =>
              sendObservations(endpoint, key, body),
            read: () => AsyncStorage.getItem(KEPT_KEY),
            write: (value) => AsyncStorage.setItem(KEPT_KEY, value),
          }).then(
            (outcome) =>
              setNote(
                outcome === "sent"
                  ? "Prices sent to thriftto."
                  : outcome === "kept"
                    ? "Prices kept on this device."
                    : "",
              ),
            () => setNote("Couldn't keep these prices."),
          ),
        );
      },
    });
    run.current = current;
  }

  function submit(next: string, location = area) {
    Keyboard.dismiss();
    setBrowsing(false);
    if (next !== query) setSku(undefined);
    setArea(location);
    setDraft(next);
    setQuery(next);
    cancel();
    if (!next.trim()) {
      setResult("Enter a grocery to compare.");
      return;
    }
    if (!connected.length && !live) {
      setResult("Connect your stores to search.");
      return;
    }
    setResult(undefined);
    searchStores(next, location?.pin);
    scroll.current?.scrollTo({ y: 0, animated: !reduced });
    if (!live) return;
    const controller = new AbortController();
    request.current = controller;
    livePrices(live, location?.pin ?? "", next, controller.signal).then(
      (prices) => {
        if (controller.signal.aborted) return;
        request.current = null;
        setResult(prices);
      },
      () => {},
    );
  }

  function finishPage() {
    if (page && page.mode !== "buy") {
      if (!connected.includes(page.provider)) connect(page.provider);
      setStoreResults((all) => {
        const { [page.provider]: _, ...rest } = all;
        return rest;
      });
    }
    setPage(undefined);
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
            accessibilityLabel={
              area ? `Delivery PIN ${area.pin}. Change PIN` : "Set delivery PIN"
            }
            onPress={() => {
              Keyboard.dismiss();
              setPicker(true);
            }}
            style={s.picker}
          >
            <Icon name="pin" color={c.mint} size={18} />
            <View style={s.shrink}>
              <Text style={s.city}>Deliver to</Text>
              <Text style={s.pin}>{area?.pin ?? "Set PIN"}</Text>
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
        <Button
          accessibilityLabel={`Connect your stores. ${connected.length} of 7 connected`}
          onPress={() => {
            Keyboard.dismiss();
            setStoresOpen(true);
          }}
          style={s.shop}
        >
          <Icon name="arrow" color={c.ink} size={20} />
          <Text style={s.pinLabel}>
            {connected.length
              ? `${connected.length} of 7 stores connected`
              : "Connect your stores"}
          </Text>
        </Button>
        {cart.length > 0 && (
          <Button
            accessibilityLabel={`Cart, ${cartCount} items`}
            onPress={() => setCartOpen(true)}
            style={s.ghost}
          >
            <Text style={s.action}>Cart · {cartCount}</Text>
          </Button>
        )}
        {debug && (
          <Button
            accessibilityLabel="Manual capture (debug)"
            onPress={() => setShop(true)}
            style={s.ghost}
          >
            <Text style={s.action}>Manual capture (debug)</Text>
          </Button>
        )}
        {showing && searched && (
          <Results
            connected={connected.filter((provider) => provider in storeResults)}
            results={storeResults}
            groups={groupByPack(found)}
            fix={(provider, uri) => setPage({ provider, uri, mode: "fix" })}
            buy={(item) =>
              setPage({
                provider: item.provider,
                uri: item.productUrl,
                mode: "buy",
              })
            }
            add={(item) => {
              updateCart((current) => addToCart(current, item));
              AccessibilityInfo.announceForAccessibility(
                `Added ${item.label} to your cart`,
              );
            }}
          />
        )}
        {showing && note ? <Text style={s.label}>{note}</Text> : null}
        {showing && data && group ? (
          <>
            <Text accessibilityRole="header" style={[s.city, s.section]}>
              Prices from thriftto
            </Text>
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
              key={`${area?.pin}:${group.sku}`}
              group={group}
              reduced={reduced}
            />
          </>
        ) : (
          <>
            {showing && typeof result === "string" && (
              <Text accessibilityRole="alert" style={s.notice}>
                {result}
              </Text>
            )}
            {!searched && (
              <Discovery
                saved={favorites.saved}
                choose={(name) => submit(name)}
              />
            )}
          </>
        )}
        {showing && data && (
          <View style={s.coverage}>
            <Text accessibilityRole="header" style={s.city}>
              Stores in thriftto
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
      <HiddenPages
        jobs={jobs}
        report={(id, event) => run.current?.event(id, event)}
      />
      {storesOpen && (
        <ConnectStores
          connected={connected}
          results={storeResults}
          open={(next) => {
            setStoresOpen(false);
            setPage(next);
          }}
          disconnect={disconnect}
          debug={debug}
          setDebug={setDebug}
          close={() => setStoresOpen(false)}
          reduced={reduced}
        />
      )}
      {cartOpen && (
        <CartSheet
          cart={cart}
          update={updateCart}
          connected={connected}
          open={(next) => {
            setCartOpen(false);
            setPage(next);
          }}
          close={() => setCartOpen(false)}
          reduced={reduced}
        />
      )}
      {page && (
        <StorePage
          key={`${page.provider}:${page.uri}`}
          page={page}
          done={finishPage}
          close={() => {
            setPage(undefined);
            if (page.mode === "checkout") setCartOpen(true);
          }}
          reduced={reduced}
        />
      )}
      {shop && (
        <Shop
          initialPin={area?.pin ?? ""}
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
            setArea(next);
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
  label: { fontSize: 13, marginTop: 10, color: c.muted, alignSelf: "center" },
  ghost: { alignSelf: "center", marginTop: 4 },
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
  section: { marginTop: 24 },
  status: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  feedback: { color: c.ivory, marginTop: 10 },
  secondary: { color: c.muted, fontSize: 14, marginTop: 4 },
});
