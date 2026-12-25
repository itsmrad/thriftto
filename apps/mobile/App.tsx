import type { PriceSearchResult } from "@thriftto/comparison";
import { fetch } from "expo/fetch";
import { randomUUID } from "expo-crypto";
import * as Location from "expo-location";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  Alert,
  AppState,
  FlatList,
  Keyboard,
  Linking,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Assistant } from "./Assistant";
import { useBack } from "./back";
import { askLocked, CartSheet, checkoutPage, useCart } from "./Cart.tsx";
import {
  COMPARED,
  PROVIDERS,
  type Provider,
  type ReviewItem,
  STORES,
} from "./capture";
import {
  type CartItem,
  type Drops,
  dropped,
  maybeOrdered,
  type Outcome,
  reconcileStore,
  setPinned,
  setQuantity,
  unconfirmPrices,
} from "./cart";
import {
  asksUser,
  BY_HAND,
  type Header,
  hasCity,
  placeOf,
  userSets,
  withCity,
} from "./confirm-area";
import type { TestAdd } from "./dev-e2e";
import {
  brands,
  byBrand,
  current as isCurrent,
  keepPlaces,
  type Sort,
  sortProducts,
  suggest,
} from "./grid";
import { Home } from "./Home";
import { selection } from "./list";
import {
  type Area,
  detectPin,
  indianPin,
  onePin,
  pinArea,
  sameDeliveryArea,
} from "./location";
import { permit } from "./locationPermission";
import { MapPicker } from "./MapPicker";
import Offers from "./Offers";
import { ProductSheet } from "./Picker";
import {
  AddSheet,
  BrandSheet,
  FilterBar,
  GridSkeleton,
  gridColumns,
  ProductTile,
  Suggestions,
} from "./ProductGrid";
import { type PlaceWatch, PlaceWatchContext } from "./place-watch";
import { livePrices, pricesEndpoint, storeCoverage } from "./prices";
import {
  groceries,
  Product,
  stores,
  useFavorites,
  useRecentItems,
  useRecentSearches,
} from "./products";
import Shop from "./Shop";
import {
  ConnectStores,
  connectionLabel,
  HiddenPages,
  type ListingAdd,
  Results,
  StorePage,
  useConnected,
  type Visible,
} from "./Stores";
import { SwitchPin } from "./SwitchPin";
import { asOffer, maybeSame } from "./same-product";
import { useSavedSetup } from "./saved-setup";
import {
  ADDRESS_PAGES,
  activeSyncStores,
  type Connection,
  closeLatePage,
  connectionState,
  fitting,
  initialConnection,
  instamartRefused,
  type Job,
  leftOut,
  leftOutResult,
  missingStores,
  onFirstPage,
  openStoreCount,
  PRODUCTION_PARALLEL,
  replied,
  type StoreResult,
  saysNoList,
  setupPage,
  startSearch,
  stopped,
  walled,
} from "./search";
import { type GroceryTab, Tabs, tabbed } from "./shell/Tabs";
import {
  addError,
  addSelection,
  CHECKING,
  type Hear,
  heardKey,
  matching,
  nextOrder,
  type OrderSession,
  onlyClose,
  type ProductPacks,
  relevance,
} from "./shopping";
import { pointStores, storePoint } from "./store-point";
import { numerals, radius, space, type } from "./tokens";
import {
  Button,
  palette as c,
  design,
  Icon,
  Sheet,
  scheme,
  useQuoteTime,
  useReducedMotion,
} from "./ui";
import { useAssistant, useProducts } from "./useAssistant";

const live = pricesEndpoint();

const placeholders = ["milk", "atta", "eggs", "paneer", "rice", "bread", "oil"];

function SearchBar({
  value,
  change,
  submit,
  browse,
  input,
  reduced,
}: {
  value: string;
  change: (text: string) => void;
  submit: () => void;
  /** The box got the focus, or lost it. */
  browse: (focused: boolean) => void;
  input: RefObject<TextInputInstance | null>;
  reduced: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [hint, setHint] = useState(0);
  const rotating = !reduced && !focused && !value;
  useEffect(() => {
    if (!rotating) return;
    const timer = setInterval(
      () => setHint((index) => (index + 1) % placeholders.length),
      2500,
    );
    return () => clearInterval(timer);
  }, [rotating]);
  return (
    <View style={[s.search, focused && s.focus]}>
      <Icon name="search" size={18} color={c.ivory} />
      <TextInput
        ref={input}
        value={value}
        accessibilityLabel="Search groceries"
        onChangeText={change}
        onFocus={() => {
          setFocused(true);
          browse(true);
        }}
        onBlur={() => {
          setFocused(false);
          browse(false);
        }}
        onSubmitEditing={submit}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        // Android selects again when the box changes size, so it would replace the first letter.
        selectTextOnFocus={design.ios || !focused}
        placeholder={`Search \u201C${placeholders[hint]}\u201D`}
        placeholderTextColor={c.placeholder}
        keyboardAppearance={scheme}
        selectionColor={c.selection}
        cursorColor={c.ivory}
        selectionHandleColor={c.ivory}
        style={s.input}
      />
      {value.length > 0 && (
        <Button
          accessibilityLabel="Clear search"
          onPress={() => {
            change("");
            // Only once the empty box is drawn: emptied with the focus, Android may drop what is typed next.
            requestAnimationFrame(() =>
              setTimeout(() => input.current?.focus()),
            );
          }}
          style={s.clear}
        >
          <Icon name="close" color={c.muted} size={16} />
        </Button>
      )}
      {value.trim().length > 0 && (
        <Button
          accessibilityLabel="Compare prices"
          onPress={submit}
          style={s.submit}
        >
          <Icon name="arrow" color={c.ink} size={16} />
        </Button>
      )}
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

export function Locations({
  area,
  unread = false,
  forget,
  select,
  close,
  reduced,
}: {
  area: Area | undefined;
  /** An address is saved but can't be shown, so it can still be forgotten. */
  unread?: boolean;
  forget?: () => void;
  select: (next: Area) => void;
  close: () => void;
  reduced: boolean;
}) {
  const [pin, setPin] = useState(area?.pin ?? "");
  const [locality, setLocality] = useState(area?.locality ?? "");
  const [label, setLabel] = useState(area?.label ?? "");
  const [unit, setUnit] = useState(area?.unit ?? "");
  /** The city of the last look-up. */
  const [found, setFound] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInputInstance>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  /** The area as typed, while a look-up's city stands behind it. That city belongs to that PIN only. */
  const typed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (design.ios && message)
      AccessibilityInfo.announceForAccessibility(message);
  }, [message]);

  function stop() {
    cancel.current?.();
    cancel.current = null;
    setBusy(false);
    setMessage("");
  }

  /** Any change by hand ends the look-up first, so this never meets a newer text. */
  function suggestPlace({ pin, city }: { pin: string; city: string }) {
    stop();
    setPin(pin);
    setFound(city);
    const text = typed.current ?? locality;
    const next = withCity(text, city);
    typed.current = next === text ? undefined : text;
    setLocality(next);
    setMessage(
      city
        ? `Suggested PIN: ${pin}, city: ${city}. Check both before syncing.`
        : `Suggested PIN: ${pin}. Check it before syncing.`,
    );
  }

  function locate() {
    Keyboard.dismiss();
    if (cancel.current) return stop();
    setBusy(true);
    setMessage("Looking up your PIN…");
    cancel.current = detectPin(device, (result) => {
      if (!("error" in result)) return suggestPlace(result);
      stop();
      setMessage(result.error);
    });
  }

  async function searchArea() {
    stop();
    Keyboard.dismiss();
    let active = true;
    cancel.current = () => {
      active = false;
    };
    setBusy(true);
    setMessage("Looking up your area…");
    try {
      if (Platform.OS === "android" && !(await permit())) throw Error();
      if (!active) return;
      const points = await Location.geocodeAsync(`${locality.trim()}, India`);
      if (!active) return;
      if (points.length !== 1 || !points[0]) throw Error();
      const addresses = await Location.reverseGeocodeAsync(points[0]);
      if (!active) return;
      const place = onePin(addresses);
      if (!place) throw Error();
      suggestPlace(place);
    } catch {
      if (!active) return;
      stop();
      setMessage(
        "Couldn’t find a single area. Include the city or enter a PIN manually.",
      );
    }
  }

  function confirmPin() {
    stop();
    const match = pinArea(pin);
    if (!/\p{L}/u.test(locality))
      return setMessage("Enter an area or locality.");
    if (typeof match !== "string")
      return select({
        ...match,
        ...(area?.point &&
          sameDeliveryArea(area, { ...match, locality, point: area.point }) && {
            point: area.point,
          }),
        locality: locality.trim(),
        ...(label.trim() && { label: label.trim() }),
        ...(unit.trim() && { unit: unit.trim() }),
      });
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
    <Sheet
      title="Default delivery location"
      closeLabel="Close PIN picker"
      close={dismiss}
      reduced={reduced}
    >
      <Text style={s.secondary}>
        Saved on this phone. Stores search for your area, never your flat
        number. Sync uses your device or Photon to look up your locality and PIN
        and shares the resulting point with stores.
      </Text>
      {(
        [
          ["Area or locality", locality, setLocality],
          ["Label (optional, e.g. Home)", label, setLabel],
          ["House or flat (display only)", unit, setUnit],
        ] as const
      ).map(([title, value, update]) => (
        <View key={title} style={s.search}>
          <TextInput
            accessibilityLabel={title}
            placeholder={title}
            selectionColor={c.selection}
            cursorColor={c.ivory}
            selectionHandleColor={c.ivory}
            placeholderTextColor={c.placeholder}
            autoComplete="off"
            autoCorrect={false}
            maxLength={80}
            value={value}
            onChangeText={(text) => {
              stop();
              if (update === setLocality) typed.current = undefined;
              update(text);
            }}
            style={s.input}
          />
          {update === setLocality && (
            <Button
              accessibilityLabel="Search area for PIN"
              disabled={busy || locality.trim().length < 2}
              onPress={searchArea}
            >
              <Text style={s.action}>Search</Text>
            </Button>
          )}
        </View>
      ))}
      {!busy && /\p{L}/u.test(locality) && !hasCity(locality, found) && (
        <Text style={s.secondary}>
          Add the city, for example: DLF Phase 5, Gurugram
        </Text>
      )}
      <Button
        accessibilityLabel={busy ? "Cancel lookup" : "Use current location"}
        onPress={locate}
        style={s.locate}
      >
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
            setLocality(typed.current ?? locality);
            typed.current = undefined;
            setPin(value);
          }}
          onFocus={() => {
            if (cancel.current) stop();
            setFocused(true);
          }}
          onBlur={() => setFocused(false)}
          inputMode="numeric"
          keyboardAppearance={scheme}
          autoComplete="off"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={confirmPin}
          placeholder="Indian PIN"
          placeholderTextColor={c.placeholder}
          selectionColor={c.selection}
          cursorColor={c.ivory}
          selectionHandleColor={c.ivory}
          style={s.input}
        />
      </View>
      <Button
        accessibilityLabel="Sync to stores"
        onPress={confirmPin}
        style={s.usePin}
      >
        <Text style={s.pinLabel}>Sync to stores</Text>
      </Button>
      {(area?.locality || unread) && forget && (
        <Button
          accessibilityLabel="Forget saved location"
          onPress={() => {
            stop();
            forget();
          }}
        >
          <Text style={s.action}>Forget saved location</Text>
        </Button>
      )}
      {message && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={s.feedback}
        >
          {message}
        </Text>
      )}
    </Sheet>
  );
}

/** As long as Instamart's own pause. */
const STORE_REST_MS = 60_000;
/** A search to run again once a store connects. `asked`: it is still the user's own request. */
/** `stores`: only these are missing from the search on screen. */
type Unanswered = { text: string; asked: boolean; stores?: Provider[] };

function Compare({
  watch,
  tab,
}: {
  watch: RefObject<PlaceWatch | undefined>;
  tab?: GroceryTab;
}) {
  const [area, setArea] = useState<Area>();
  const [switchTo, setSwitchTo] = useState<Area>();
  const [pendingQuery, setPendingQuery] = useState<string>();
  /** A search that no store has answered yet. It runs once, when a store connects. */
  const [unanswered, setUnanswered] = useState<Unanswered>();
  const devSession = useRef<string | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<PriceSearchResult | string>();
  const request = useRef<AbortController | null>(null);
  const run = useRef<ReturnType<typeof startSearch> | null>(null);
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  /** The search the app repeats for repaired stores only. It has a run of its own, so it ends no other store's. */
  const extraRun = useRef<ReturnType<typeof startSearch> | null>(null);
  const [extraJobs, setExtraJobs] = useState<readonly Job[]>([]);
  /** Its page is slow and stays open, but nothing waits for it. */
  const [lateStore, setLateStore] = useState<Provider>();
  const pages = [...jobs, ...extraJobs].filter(
    (job) => job.provider !== lateStore,
  ).length;
  const working = pages > 0;
  const listingAdd = useRef<ListingAdd>(undefined);
  /** How each store's last set-up ended without its place: the store list says what to do. */
  const [ends, setEnds] = useState<Partial<Record<Provider, StoreResult>>>({});
  const [storeResults, setStoreResults] = useState<
    Partial<Record<Provider, StoreResult | "loading">>
  >({});
  /** An Instamart refusal, or the newer reason that replaced it, kept apart from search results. */
  const [refusal, setRefusal] = useState<StoreResult>();
  /** Checks and refusals by store, so that the store list still shows them. */
  const [stops, setStops] = useState<Partial<Record<Provider, StoreResult>>>(
    {},
  );
  /** What a set-up's price check said of a store without quick delivery, for its row in the store list. */
  const [lateStores, setLateStores] = useState<
    Partial<Record<Provider, StoreResult>>
  >({});
  function noteLate(provider: Provider, late?: StoreResult) {
    setLateStores(({ [provider]: _, ...rest }) =>
      late ? { ...rest, [provider]: late } : rest,
    );
  }
  const [found, setFound] = useState<ReviewItem[]>([]);
  const [basketOffers, setBasketOffers] = useState<ReviewItem[]>([]);
  const [basketHeard, setBasketHeard] = useState<readonly string[]>([]);
  // Here, because the cart closes when a store's page opens.
  const [asks, setAsks] = useState<Record<string, Outcome>>({});
  const hear: Hear = (item, answered, asked = PROVIDERS) =>
    setBasketHeard((previous) => {
      const old = asked.map((provider) => heardKey(provider, item));
      return [
        ...previous.filter((key) => !old.includes(key)),
        ...answered.map((provider) => heardKey(provider, item)),
      ];
    });
  /** Stores with prices read by a search, a list or the cart, and not dropped since. */
  const pricesRead = useRef(new Set<Provider>());
  const dropOffers = (provider: Provider) => {
    pricesRead.current.delete(provider);
    setBasketOffers((items) =>
      items.filter((item) => item.provider !== provider),
    );
    setBasketHeard((keys) =>
      keys.filter((key) => !key.startsWith(`${provider}:`)),
    );
  };

  const [page, setPage] = useState<Visible>();
  /** A store: the list opens with the question about its place. */
  const [storesOpen, setStoresOpen] = useState<boolean | Provider>(false);
  const [lastStore, setLastStore] = useState<Provider>();
  const [pendingStore, setPendingStore] = useState<Visible>();
  const [queue, setQueue] = useState<Provider[]>([]);
  /** Stores that just refused or showed a check, and what they said. */
  const resting = useRef<
    Partial<Record<Provider, { until: number; outcome: StoreResult }>>
  >({});
  const syncRun = useRef(0);
  /** The setup run that follows the user's own choice of a place, and when that was. */
  const placedRun = useRef({ run: -1, at: 0 });
  /** Location questions that a run has answered: its second try leaves them alone. */
  const shared = useRef(new Set<string>());
  const [retried, setRetried] = useState<Provider[]>([]);
  /** Stores whose lost place is set again by itself: one try, and what fails is the user's to finish. */
  const [placing, setPlacing] = useState<Provider[]>([]);
  const placedAgain = useRef(new Set<Provider>());
  /** How often the user came back after the phone may have stopped a page: those that read or set a place again start anew. */
  const [returns, setReturns] = useState(0);
  /** Stores whose place was read again since the app was opened, or is to be. */
  const woken = useRef(new Set<Provider>());
  /** Location steps a sync has passed, so that its retry only checks prices. */
  const located = useRef(new Map<string, boolean>());
  /** A refusal ends the carrying over of an unconfirmed Instamart, until it connects again. */
  const turnedAway = useRef(false);
  const [synced, setSynced] = useState<Provider[]>([]);
  /** Confirmed stores whose place may have changed since, on their own page or by themselves. It is read again. */
  const [doubted, setDoubted] = useState<Provider[]>([]);
  /** Their place may have changed since the app was opened, so no price of theirs shows before it is read. */
  const [touched, setTouched] = useState<Provider[]>([]);
  /** The store whose place a trip to Shop put in doubt, until it is read. */
  const [afterShop, setAfterShop] = useState<Provider>();
  useEffect(() => {
    if (afterShop && !doubted.includes(afterShop)) setAfterShop(undefined);
  }, [afterShop, doubted]);
  /** Stores that gave prices while their place was in doubt. */
  const readInDoubt = useRef(new Set<Provider>());
  const [drops, setDrops] = useState<Drops>({});
  /** What each store's page showed as its place, since its last visit. Only for the store list; never saved. */
  const [places, setPlaces] = useState<
    Partial<Record<Provider, Header | null>>
  >({});
  const latestPlaces = useRef(places);
  /** Stores whose place is read on the user's word. Their earlier prices may be from another place. */
  const asked = useRef(new Set<Provider>());
  const [debug, setDebug] = useState(false);
  const [sku, setSku] = useState<string>();
  const [picker, setPicker] = useState(false);
  const [manual, setManual] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  /** The search box has the focus. The suggestions stay after that, until a search. */
  const [typing, setTyping] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [shop, setShop] = useState(false);
  /** A new object with each tap, so the chosen sort tapped again also sorts again. */
  const [sort, setSort] = useState<{ by: Sort }>({ by: "Relevance" });
  /** The cards on the screen in their order, and the sort they were put in. A search empties it with the results. */
  const placed = useRef<{ sort?: typeof sort; cards: ProductPacks[] }>({
    cards: [],
  });
  const [addFor, setAddFor] = useState<ProductPacks>();
  const [details, setDetails] = useState<ProductPacks>();
  const { width, fontScale } = useWindowDimensions();
  const { columns, tile: tileWidth } = gridColumns(width, fontScale);
  const [brand, setBrand] = useState<string>();
  const [brandsOpen, setBrandsOpen] = useState(false);
  const { recent, remember } = useRecentSearches();
  const recentItems = useRecentItems();
  const input = useRef<TextInputInstance>(null);
  const {
    cart,
    update: updateCart,
    ready,
    savedArea,
    savePin,
    unread,
    cartBroken,
    cartStuck,
    readSaved,
    startNewCart,
  } = useCart();
  // It holds only for the line it was learned for, so not after a new price, quantity or place, nor once that was deleted.
  // Nor for one that may have been ordered: it would invite the user to buy it a second time.
  useEffect(() => {
    const kept = Object.entries(asks).filter(([key, { item }]) =>
      cart.some(
        (line) =>
          line.key === key &&
          !maybeOrdered(line) &&
          line.pin === item.pin &&
          line.storeId === item.storeId &&
          line.priceInr === item.priceInr &&
          line.quantity === item.quantity,
      ),
    );
    if (kept.length < Object.keys(asks).length)
      setAsks(Object.fromEntries(kept));
  }, [asks, cart]);
  const {
    connected,
    states = {},
    sessions,
    amazonGuest = false,
    observe,
    record,
    connect,
    disconnect,
    firstRun,
    off = [],
    reset,
    unshown = [],
    byYou = [],
    byMap = [],
    elsewhere = [],
    waking = [],
    inDoubt = [],
    trusted = [],
    saidYes = [],
    unproven,
    yesTo,
    differs,
    sayYes,
    takeBack,
    hold,
    visited,
    away,
    heard,
    isYes,
    unread: storesUnread,
    readAgain,
  } = useConnected(ready && !unread, savedArea);
  function readAll() {
    if (unread) void readSaved();
    readAgain();
  }
  const minutes = states["flipkart-minutes"];
  useEffect(() => {
    if (typeof minutes !== "object") return;
    const timer = setTimeout(
      () => {
        // Open again, so it needs a check. It stays known, unlike a store the user disconnects.
        record("flipkart-minutes", initialConnection("flipkart-minutes"));
        if (savedArea?.locality)
          setQueue((current) =>
            current.includes("flipkart-minutes")
              ? current
              : [...current, "flipkart-minutes"],
          );
      },
      Math.max(1000, minutes.until - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [minutes, savedArea?.locality, record]);
  const onboarded = useRef(false);
  useEffect(() => {
    if (firstRun && ready && !onboarded.current) {
      onboarded.current = true;
      setStoresOpen(true);
      if (!savedArea) setPicker(true);
    }
  }, [firstRun, ready, savedArea]);
  const { ask, consent } = useAssistant() ?? {};
  const cartPin = cart[0]?.pin;
  useEffect(() => {
    if (savedArea) setArea(savedArea);
    else if (cartPin) setArea({ pin: cartPin });
  }, [cartPin, savedArea]);
  const [cartOpen, setCartOpen] = useState(false);
  const [listSearching, setListSearching] = useState(false);
  const [cartWorking, setCartWorking] = useState(false);
  /** A refresh in the open cart waits for the places of `waking`. */
  const [cartWaits, setCartWaits] = useState(false);
  /** The stores of `rechecks` whose page is open. */
  const looking = useRef<readonly Provider[]>([]);
  const goesOn = (store: Provider) => looking.current.includes(store);
  // Never a look on its own at a store that refused, wanted a check or asked for a sign-in.
  const rechecks = doubted
    .filter(
      (provider) =>
        connected.includes(provider) &&
        !queue.includes(provider) &&
        !stops[provider],
    )
    // One that goes on comes first: cut off, it would be loaded once more.
    .sort((a, b) => Number(goesOn(b)) - Number(goesOn(a)));
  const shopVisit = tab?.visit;
  // Read now, it could be the place from before the user changes it on the shop's page.
  const held = shopVisit?.inFront ? shopVisit.provider : undefined;
  /** Its place is read, or about to be, since a trip to Shop. No search asks it before that. */
  const reread =
    area?.locality && rechecks.find((store) => store === afterShop);
  const inShop = useRef({ held, reread });
  useLayoutEffect(() => {
    inShop.current = { held, reread };
  });
  /**
   * A sync waits for a search, the cart and a store's own page, so that no store has two pages at work.
   * The stores it was busy with start again after that.
   * A place that is only read again, or lost and set again, also goes on behind the cart, where its prices count,
   * and so does one that the cart's refresh waits for.
   * After a trip to Shop it is also read beside a search, where that leaves a page free, and so is, after a start,
   * the place of a store that has answered: its prices wait only for that.
   */
  const wanted = [
    ...rechecks,
    ...queue.filter(
      (store) =>
        !cartOpen ||
        placing.includes(store) ||
        (cartWaits && waking.includes(store)),
    ),
  ].filter(
    // They wait for the late page, not for a place: JioMart's setup stays alone, also beside it.
    (store) =>
      store !== held &&
      (!lateStore || (store !== lateStore && store !== "jiomart")),
  );
  /** A look since the start may go on beside the search. None begins while a store that Shop left out comes first. */
  const besideSearch = (store: Provider) =>
    rechecks.includes(store) &&
    replied(storeResults[store]) &&
    (goesOn(store) ||
      (waking.includes(store) && !Object.values(storeResults).some(leftOut)));
  const activeSync =
    listSearching || (cartOpen && cartWorking) || page
      ? []
      : working
        ? wanted
            .filter(
              (store) =>
                (store === reread || besideSearch(store)) &&
                // After a sign-in stop the search on screen asks the store itself.
                ![...jobs, ...extraJobs].some((job) => job.provider === store),
            )
            .slice(0, Math.max(0, PRODUCTION_PARALLEL - pages))
        : activeSyncStores(wanted);
  useLayoutEffect(() => {
    looking.current = activeSync.filter((store) => rechecks.includes(store));
  });
  const { cut, setCut, gone } = useSavedSetup(
    ready && !unread,
    savedArea?.scope,
    // A place that is only set again waits for a search, also when the app was closed in between.
    { waiting: queue.filter((store) => !placing.includes(store)), retried },
    activeSync.filter(
      (provider) => queue.includes(provider) && !placing.includes(provider),
    ),
    (next, closed) => {
      // What the user started since then comes first.
      if (closed && (syncRun.current || !savedArea?.locality)) return false;
      if (closed)
        for (const store of next.waiting) placedAgain.current.add(store);
      setQueue((current) => [
        ...new Set([
          ...next.waiting,
          ...current.filter((store) => closed || placing.includes(store)),
        ]),
      ]);
      // The other stores' one try stays used.
      setRetried((current) => [
        ...next.retried,
        ...current.filter((store) => !next.waiting.includes(store)),
      ]);
      if (closed) lookUp("setup", savedArea);
      else if (next.cut.some((provider) => pointStores.includes(provider)))
        lookUp("retry");
      return true;
    },
    () => setReturns((count) => count + 1),
  );
  const [orders, setOrders] = useState<OrderSession>();
  const [handoff, setHandoff] = useState<Provider>();
  const cartCount = cart.reduce((sum, entry) => sum + entry.quantity, 0);
  const reduced = useReducedMotion();
  const consentSheet = consent && (
    <Sheet
      title="Use AI for this session?"
      closeLabel="Cancel AI request"
      close={() => consent.answer(false)}
      reduced={reduced}
    >
      <Text style={s.disclosure}>
        When you tap Ask thriftto, thriftto sends the selected line or product
        descriptions to Anthropic. Our API uses a random installation ID for
        rate limits. Don’t include personal details.
      </Text>
      <Button
        accessibilityLabel="Allow AI for this session"
        onPress={() => consent.answer(true)}
      >
        <Text style={s.action}>Allow AI for this session</Text>
      </Button>
      <Button
        accessibilityLabel="Not now"
        onPress={() => consent.answer(false)}
      >
        <Text style={s.action}>Not now</Text>
      </Button>
    </Sheet>
  );
  const favorites = useFavorites();
  const scroll = useRef<FlatList<ProductPacks>>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      run.current?.cancel();
      extraRun.current?.cancel();
    },
    [],
  );
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "background") closeLatePage();
    });
    return () => listener.remove();
  }, []);
  const data = typeof result === "object" ? result : undefined;
  const group = data
    ? (data.groups.find((entry) => entry.sku === sku) ?? data.groups[0])
    : undefined;
  const showing = !browsing && draft === query;
  const searched =
    !!query.trim() &&
    (Object.keys(storeResults).length > 0 || !connected.length);

  /** The one answer to "do this store's prices count?" for the results, the cart, its plan, checkout and the list. */
  const counting = useMemo(
    () => connected.filter((provider) => !elsewhere.includes(provider)),
    [connected, elsewhere],
  );
  const counted = useMemo(
    () =>
      found.filter(
        (item) =>
          !elsewhere.includes(item.provider) && !waking.includes(item.provider),
      ),
    [found, elsewhere, waking],
  );
  /** They answered, and their place, confirmed before the app was closed, is only read once more. */
  const rereading = trusted.filter(
    (store) =>
      doubted.includes(store) &&
      !queue.includes(store) &&
      !stops[store] &&
      !touched.includes(store) &&
      replied(storeResults[store]),
  );
  const rereadKey = rereading.join();
  /** For the results' grid alone, where the prices of `rereading` are marked. They count nowhere. */
  const onShow = useMemo(
    () =>
      rereadKey
        ? found.filter(
            (item) =>
              counted.includes(item) ||
              rereadKey.split(",").includes(item.provider),
          )
        : counted,
    [found, counted, rereadKey],
  );
  /** A store that a trip to Shop left out of the search on screen, once its place is confirmed again. */
  const backIn = counting.find(
    (store) =>
      leftOut(storeResults[store]) &&
      !unshown.includes(store) &&
      !doubted.includes(store),
  );
  /**
   * A store that isn't read yet since the app was opened has no answer until its place is. One that was left out is
   * still to come while its place is read, but only for a search on screen: no search is left at Grocery's home. If
   * its page shows another place, its row says so instead. One that waits for the user's sign-in keeps saying that,
   * as its place isn't read before.
   */
  const answers = Object.fromEntries(
    Object.entries(storeResults).map(([provider, outcome]) => [
      provider,
      (waking.includes(provider as Provider) &&
        typeof outcome === "object" &&
        (outcome.status === "found" || outcome.status === "no_results")) ||
      (leftOut(outcome) &&
        searched &&
        (provider === reread || provider === backIn))
        ? "loading"
        : leftOut(outcome)
          ? (stops[provider as Provider] ??
            (elsewhere.includes(provider as Provider) ? undefined : outcome))
          : outcome,
    ]),
  ) as typeof storeResults;
  const missing = missingStores(answers, counting);

  const now = useQuoteTime();
  const matches = useProducts(
    onShow,
    connected,
    unshown,
    working ? undefined : ask,
    query,
  );
  /** Every price of it waits for its store's place. */
  const isMarked = (product: ProductPacks) =>
    product.packs.every((pack) =>
      pack.items.every((item) => rereading.includes(item.provider)),
    );
  const isClose = onlyClose(query);
  // Close matches stand below what has every searched word, so they wait for the stores that may still have it. One
  // slow store holds nothing back, and what is on show stays.
  const awaited = Object.entries(answers).some(
    ([provider, answer]) => answer === "loading" && provider !== lateStore,
  );
  const keyOf = (item: ReviewItem) => `${item.provider}:${item.productId}`;
  const onScreen = new Set(
    awaited
      ? placed.current.cards.flatMap(({ packs }) =>
          packs.flatMap((pack) => pack.items.map(keyOf)),
        )
      : [],
  );
  const listed = matches.products
    .map((product) => ({ ...product, close: isClose(product) }))
    .filter(
      ({ packs, close }) =>
        !close ||
        !awaited ||
        packs.some((pack) =>
          pack.items.some((item) => onScreen.has(keyOf(item))),
        ),
    );
  // A card shows marked prices alone, and only while no other store's price of the product counts.
  const offered = listed.map((product) => {
    if (!rereading.length || isMarked(product)) return product;
    const fresh = product.packs
      .flatMap((pack) => pack.items)
      .filter((item) => isCurrent(item, now));
    const onlyMarked =
      fresh.some((item) => rereading.includes(item.provider)) &&
      fresh.every(
        (item) =>
          rereading.includes(item.provider) || unshown.includes(item.provider),
      );
    return {
      ...product,
      packs: product.packs
        .map((pack) => ({
          ...pack,
          items: pack.items.filter(
            (item) => rereading.includes(item.provider) === onlyMarked,
          ),
        }))
        .filter((pack) => pack.items.length),
    };
  });
  const cards = keepPlaces(
    sortProducts(offered, sort.by, now, unshown).sort(
      (a, b) =>
        Number(a.close) - Number(b.close) ||
        Number(isMarked(a)) - Number(isMarked(b)),
    ),
    placed.current.sort === sort ? placed.current.cards : [],
    query,
    cart,
  );
  useLayoutEffect(() => {
    placed.current = { sort, cards };
  });
  const products = showing && searched ? cards : [];
  /** An open sheet shows the current offers, so a store that answers late counts. */
  const latest = (opened: ProductPacks) =>
    cards.find((product) => product.key === opened.key && !isMarked(product)) ??
    opened;
  /** For the product's page: once a store has answered, its offers from before are gone. */
  const latestOffers = (opened: ProductPacks) => {
    const product = latest(opened);
    if (product !== opened) return product;
    const packs = opened.packs
      .map((pack) => ({
        ...pack,
        items: pack.items.filter(
          (item) =>
            counted.includes(item) || answers[item.provider] === "loading",
        ),
      }))
      .filter((pack) => pack.items.length);
    return { ...opened, packs };
  };
  /** Also the stores whose dropped price a sheet still shows. */
  const unsureOn = (product: ProductPacks) => [
    ...unshown,
    ...PROVIDERS.filter(
      (provider) =>
        !unshown.includes(provider) &&
        product.packs.some((pack) =>
          pack.items.some(
            (item) => item.provider === provider && dropped(item, drops),
          ),
        ),
    ),
  ];
  const brandList = brands(products);
  const filtered = byBrand(
    products,
    brand && brandList.some((b) => b.name === brand) ? brand : undefined,
  );
  const hints = browsing
    ? suggest(draft, recent, groceries, [
        ...new Map(
          [...cart, ...counted].map((item) => [item.label.toLowerCase(), item]),
        ).values(),
      ])
    : [];
  const atHome = !searched && !(browsing && hints.length);
  useBack(atHome, queue.length > 0, () => {
    Keyboard.dismiss();
    changeDraft("");
    setQuery("");
    setResult(undefined);
    setBrowsing(false);
    scroll.current?.scrollToOffset({ offset: 0, animated: false });
  });
  const loading = Object.values(answers).includes("loading");
  const refused =
    !!refusal || instamartRefused("instamart", storeResults.instamart);
  useEffect(() => {
    if (refused) turnedAway.current = true;
  }, [refused]);
  /** Ends the search and the sync. A search, the cart or a store's page must not: nothing starts a sync again. */
  function cancel() {
    // The setup may have set another address already, so a look at it proves nothing for prices from before.
    for (const store of doubted)
      if (queue.includes(store) && readInDoubt.current.has(store))
        dropPrices(store);
    syncRun.current++;
    placing.forEach(cutOff);
    setQueue([]);
    setPlacing([]);
    // A look goes on, and with it its one try.
    setRetried((stores) =>
      stores.filter(
        (store) => waking.includes(store) && doubted.includes(store),
      ),
    );
    setCut([]);
    cancelSearch();
  }
  /** A store's own page goes first: that store leaves the sync, and the others go on after it. */
  /** Without a place name the store's place can't be read, so it is asked for before a store is connected. The cart's PIN isn't enough. */
  function askPlace(next: Visible) {
    // Where the user sets the place, a page opened without one couldn't be asked about after Done.
    if (
      area?.locality ||
      (cartPin && connected.includes(next.provider) && !userSets(next.provider))
    )
      return false;
    setPendingStore(next);
    setPicker(true);
    return true;
  }
  /** Its place wasn't set to the end, so the next search starts with that again. */
  function cutOff(provider: Provider) {
    if (!queue.includes(provider)) return;
    woken.current.delete(provider);
    placedAgain.current.delete(provider);
  }
  function visitStore(provider: Provider) {
    if (placing.includes(provider)) cutOff(provider);
    delete resting.current[provider];
    // The other stores' answers stay, and those still loading go on.
    endSearch(provider);
    if (storeResults[provider] === "loading")
      setStoreResults(({ [provider]: _, ...rest }) => rest);
    setRetried((stores) => stores.filter((store) => store !== provider));
    setQueue((stores) => stores.filter((store) => store !== provider));
  }
  function endSearch(provider: Provider) {
    run.current?.end(provider);
    extraRun.current?.end(provider);
  }
  function cancelSearch() {
    request.current?.abort();
    request.current = null;
    run.current?.cancel();
    run.current = null;
    extraRun.current?.cancel();
    extraRun.current = null;
    setStoreResults((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([, value]) => value !== "loading"),
      ),
    );
  }
  function changeDraft(text: string) {
    cancelSearch();
    if (text !== draft) setUnanswered(undefined);
    setDraft(text);
  }

  /** Stores whose mark stands: connected with a proven place, or left since by a failed or a sign-in check, which denies nothing. */
  const standing = useRef<readonly Provider[]>([]);
  // The mark goes with its proof, whoever ended that: the user, another header, a visit, closed hours.
  useLayoutEffect(() => {
    const now = PROVIDERS.filter((store) =>
      connected.includes(store)
        ? !unshown.includes(store) &&
          (!byYou.includes(store) || byMap.includes(store))
        : states[store] === "retry" || states[store] === "login",
    );
    for (const store of standing.current)
      if (!now.includes(store)) setProven(store, false);
    standing.current = now;
  });
  const confirmed = useRef<readonly Provider[]>([]);
  useLayoutEffect(() => {
    confirmed.current = connected.filter((store) => !unshown.includes(store));
  }, [connected, unshown]);
  /**
   * From here on the store's prices count nowhere, old or new, until its place is confirmed again. False for a store
   * that didn't count before either.
   */
  function doubt(provider: Provider) {
    setTouched((stores) =>
      stores.includes(provider) ? stores : [...stores, provider],
    );
    keepPlace(provider);
    setProven(provider, false);
    // Its place changes a second time, so what was read after the first change can't be confirmed any more.
    if (doubted.includes(provider) && readInDoubt.current.has(provider))
      dropPrices(provider);
    if (
      !confirmed.current.includes(provider) &&
      !(connected.includes(provider) && elsewhere.includes(provider))
    )
      return doubted.includes(provider);
    connect(provider, true, true);
    setDoubted((stores) => [
      ...stores.filter((store) => store !== provider),
      provider,
    ]);
    return true;
  }
  function keepPlace(provider: Provider, header?: Header | null) {
    latestPlaces.current = { ...latestPlaces.current, [provider]: header };
    setPlaces(latestPlaces.current);
  }
  // No load of its own: the row says what the store showed, and the user changes it there.
  useLayoutEffect(() => {
    watch.current = {
      area: savedArea,
      away: (provider) => {
        keepPlace(provider);
        setProven(provider, false);
        away(provider);
      },
      yes: yesTo,
    };
  });
  /** Where the user sets the place, an open question stays open over a restart. */
  const notYetRead = waking.filter(
    (store) => !(BY_HAND.includes(store) && inDoubt.includes(store)),
  );
  /** Their place still has to be set: more than not read yet since the start. */
  const unplaced = unshown.filter((store) => !notYetRead.includes(store));
  /** Only for the number on show: a store that merely waits for its look since the start stays in it. */
  const connectedCount = connected.filter(
    (store) =>
      !unshown.includes(store) ||
      (waking.includes(store) && !inDoubt.includes(store)),
  ).length;
  /** Whether each store's last header was the one the user said yes to. */
  const sameAsYes = useRef<Partial<Record<Provider, Promise<boolean>>>>({});
  /**
   * The look since the start didn't prove the place: then it is lost. Only after the user's yes a header that is the
   * same, or that can't be read, says nothing of the kind.
   */
  async function isLost(provider: Provider) {
    // Where the user sets the place, they are asked: a set-up of ours has nothing to press there.
    if (
      BY_HAND.includes(provider) ||
      (provider === "amazon-now" && sessions?.[provider] === "signed-in")
    )
      return false;
    const header = latestPlaces.current[provider];
    const { says } = placeOf(provider, header, area ?? { pin: "" });
    // Now's page can't prove the place of an account. With our PIN and no other place in its header a set-up has
    // nothing to set either: only the user's yes is missing.
    if (
      provider === "amazon-now" &&
      says === "place" &&
      !!area &&
      header?.text.match(/\d+/g)?.includes(area.pin)
    )
      return false;
    if (!saidYes.includes(provider)) return true;
    return !(await sameAsYes.current[provider]) && says !== "nothing";
  }
  /** A yes stands only for exactly the header it was given for. `mapped`: the store's map proved it, so it needs no user. */
  async function readPlace(
    provider: Provider,
    header: Header | null,
    mapped = false,
  ) {
    const drop = asked.current.has(provider);
    keepPlace(provider, header);
    const still = () => latestPlaces.current[provider] === header;
    const same =
      mapped && header
        ? sayYes(provider, header, still, true)
        : heard(provider, header, still);
    sameAsYes.current[provider] = same;
    if (!(await same)) return;
    if (mapped) setProven(provider, true);
    if (drop) dropPrices(provider);
    else readInDoubt.current.delete(provider);
  }
  /** The user wants to see what the store shows now. */
  function look(provider: Provider) {
    asked.current.add(provider);
    setDoubted((stores) => [
      ...stores.filter((store) => store !== provider),
      provider,
    ]);
  }
  /** The header each store showed last when the search on screen asked it. */
  const searchedUnder = useRef<{ [P in Provider]?: Header | null | undefined }>(
    {},
  );
  async function confirmArea(provider: Provider) {
    const header = latestPlaces.current[provider];
    const still = () => latestPlaces.current[provider] === header;
    if (!header || !(await sayYes(provider, header, still))) return;
    // Searched since exactly this header was read, and it didn't change: those prices count from the yes on.
    const answer = storeResults[provider];
    if (
      searchedUnder.current[provider] === header &&
      !elsewhere.includes(provider) &&
      (answer === "loading" || (answer && answer.status === "found"))
    ) {
      readInDoubt.current.delete(provider);
      unconfirmLines(provider, answer === "loading" ? [] : answer.items);
      return dropOffers(provider);
    }
    // Read before the yes, so maybe at another place.
    dropPrices(provider);
    compareAgain(provider);
  }
  function noteRead(provider: Provider, outcome?: StoreResult) {
    if (outcome?.status === "found") pricesRead.current.add(provider);
    if (!confirmed.current.includes(provider))
      readInDoubt.current.add(provider);
  }
  const visit = useEffectEvent((provider: Provider) => {
    located.current.delete(`${syncRun.current}:${provider}`);
    visited?.(provider);
    const inDoubtNow = doubt(provider);
    if (provider === lateStore) closeLatePage();
    return inDoubtNow;
  });
  /**
   * The place may change in Shop, so a page loaded before that says nothing any more, and neither does what was
   * read in doubt or at another place. The store is said to be missing until it is searched once more. One that is
   * no longer connected keeps its words, as nothing asks it again.
   */
  const visitInShop = useEffectEvent((provider: Provider) => {
    const answer = storeResults[provider];
    const gone =
      elsewhere.includes(provider) ||
      answer === "loading" ||
      (answer && readInDoubt.current.has(provider));
    const left = connected.includes(provider)
      ? leftOutResult(provider)
      : answer;
    if (!visit(provider)) return;
    // After the visit, which takes what was read in doubt off the results.
    if (gone && left) {
      run.current?.end(provider);
      extraRun.current?.end(provider);
      setStoreResults((all) => ({ ...all, [provider]: left }));
    }
    setAfterShop(provider);
    // One look for each trip, also where the page stays silent. A set-up keeps its second try.
    if (!queue.includes(provider))
      setRetried((stores) => [...new Set([...stores, provider])]);
  });
  const visiting = page?.provider;
  // When the page opens, not when it closes: the app may be ended in between.
  useEffect(() => {
    if (visiting) visit(visiting);
  }, [visiting]);
  useEffect(() => {
    if (shopVisit) visitInShop(shopVisit.provider);
  }, [shopVisit]);
  const busy = tab?.busy;
  const searchingStores = working || listSearching;
  useEffect(() => busy?.(searchingStores), [busy, searchingStores]);

  function searchStores(
    next: string,
    pin: string | undefined,
    providers: readonly Provider[] = connected,
    report?: (result: StoreResult) => void,
    verify = false,
    /** The user asked for this search, not the app by itself. */
    asked = false,
    forStore?: Provider,
    /** What the other stores answered stays. */
    beside = false,
  ) {
    if (!providers.length) return;
    const starting = onFirstPage(asked ? providers : [], clearStops);
    // A search the app repeats keeps the answer of a store that refused, wanted a check or asked
    // for a sign-in. The user's own search asks it, and so does their Done on that store's page.
    const before = (provider: Provider) =>
      asked || report || provider === forStore ? undefined : stops[provider];
    for (const provider of providers)
      searchedUnder.current[provider] = latestPlaces.current[provider];
    if (providers.includes("instamart") && !before("instamart"))
      setRefusal(undefined);
    setStoreResults((all) => ({
      ...(beside && all),
      ...Object.fromEntries(
        providers.map((provider) => [provider, before(provider) ?? "loading"]),
      ),
    }));
    if (!beside) setFound([]);

    const mine = beside ? extraRun : run;
    let open = 0;
    let settled = false;
    const answering = new Set<Provider>();
    const current = startSearch({
      // The other page is the one that reads the place, and after it that store's own search.
      parallel: PRODUCTION_PARALLEL - Number(!!reread && !beside),
      late: true,
      ...(pin ? { pin } : {}),
      query: next,
      connected: providers.filter((provider) => !before(provider)),
      mount: (active, late) => {
        starting(active);
        (beside ? setExtraJobs : setJobs)(active);
        // The other run's late page stays the late one.
        setLateStore(
          (now) =>
            late?.provider ??
            (now && providers.includes(now) ? undefined : now),
        );
        open = active.length;
        // The late page ended after the search.
        if (settled && !open && mine.current === current) mine.current = null;
      },
      moved: doubt,
      update: (provider, outcome) => {
        noteRead(provider, outcome);
        if (replied(outcome)) answering.add(provider);
        const state = connectionState(outcome);
        observe?.(provider, state === "login" ? "price-gate" : outcome.session);
        if (!verify && lostPlace(provider, state, outcome)) return;
        const inconclusive =
          outcome.status === "no_results" ||
          outcome.status === "timed_out" ||
          (outcome.status === "attention" &&
            (outcome.reason === "error" ||
              outcome.reason === "unreadable" ||
              outcome.reason === "unverified" ||
              outcome.reason === "quickService" ||
              instamartRefused(provider, outcome)));
        // It may be asked for at one product only, so the store stays connected and the next search asks again.
        if (state === "login" && !verify) noteSignIn(provider, outcome);
        else if (verify || !inconclusive) record(provider, state);
        const read = outcome.status === "found" ? outcome.items : [];
        const score = matching(next, read);
        const fits = verify ? outcome : saysNoList(fitting(outcome, score));
        const result: StoreResult =
          !verify && fits.status === "found" && !read.some(relevance(next))
            ? { ...fits, close: true }
            : fits;
        if (result.status === "found") {
          const { items } = result;
          if (!verify && provider === "zepto")
            items.sort((a, b) => score(b) - score(a));
          setFound((previous) => [...previous, ...items]);
        }
        noteStop(provider, result);
        // What the set-up said of its delivery no longer holds.
        if (outcome.status === "found") noteLate(provider);
        setStoreResults((all) => ({ ...all, [provider]: result }));
        report?.(result);
      },
      done: (items) => {
        if (mine.current !== current) return;
        settled = true;
        if (!open) mine.current = null;
        // Their prices wait only for their place, and a silent store's page may keep its slot for 90 s. Only here,
        // before the looks begin, and behind the one that goes on already: a page cut off is loaded once more.
        // Shop's open page and a late page hold two of them back: those go last, or they would cut one off later.
        const { held, reread } = inShop.current;
        const turn = (store: Provider) =>
          store === held || store === "jiomart"
            ? 3
            : store === reread
              ? 0
              : answering.has(store)
                ? 1
                : 2;
        if (!beside)
          setDoubted((stores) => [...stores].sort((a, b) => turn(a) - turn(b)));
        const score = matching(next, items);
        // Which stores are elsewhere may have changed since the search began.
        const count = items.filter(
          (item) =>
            score(item) &&
            !wereElsewhere.current.includes(item.provider) &&
            !waking.includes(item.provider),
        ).length;
        // Nothing is said of stores whose place is still being read.
        if (count || !waking.length)
          AccessibilityInfo.announceForAccessibility(
            `${count} prices from your stores`,
          );
      },
    });
    mine.current = current;
  }

  /** `asked`: the user asked for this search, so it isn't one the app runs again by itself. */
  function submit(
    next: string,
    location = area,
    providers = connected,
    asked = true,
    /** The one store the user just asked for, where the app repeats the search for it. */
    forStore?: Provider,
  ) {
    if (!ready) return;
    // Behind another tab the keyboard is that tab's.
    if (tab?.active !== false) Keyboard.dismiss();
    setBrowsing(false);
    setTyping(false);
    if (next !== query) {
      setSku(undefined);
      setBrand(undefined);
    }
    remember(next);

    setDraft(next);
    setQuery(next);
    setUnanswered(providers.length ? undefined : { text: next, asked });
    cancelSearch();
    setFound([]);
    setStoreResults({});
    setResult(undefined);
    if (!next.trim()) {
      setResult("Enter a grocery to compare.");
      return;
    }
    if (!providers.length && !live) return;
    if (!location || cart.some((item) => item.pin !== location.pin)) {
      setPendingQuery(next);
      setPicker(true);
      return;
    }
    const again = asked ? wake(location) : [];
    // Its own page has just shown the place, so that store is asked at once.
    const later = reread === forStore ? undefined : reread;
    const wait = providers.filter(
      (store) =>
        again.includes(store) ||
        store === later ||
        (placing.includes(store) && queue.includes(store)),
    );
    beginSearch(
      next,
      location.pin,
      providers.filter((store) => !wait.includes(store)),
      asked,
      forStore,
    );
    if (wait.length)
      setStoreResults((all) => ({
        ...all,
        ...Object.fromEntries(
          wait.map((store) => [
            store,
            store === later ? leftOutResult(store) : "loading",
          ]),
        ),
      }));
  }
  /**
   * The first search, list or cart refresh after the app was opened: every store connected before has its place
   * read once more. Nothing is loaded without one. It returns the stores that are not to be searched before that.
   */
  function wake(location = area): Provider[] {
    if (!location?.locality) return [];
    const stores = waking.filter(
      (store) => !woken.current.has(store) && !queue.includes(store),
    );
    if (!stores.length) return [];
    for (const store of stores) woken.current.add(store);
    // Read while nobody knew the place, so no proof of today makes an old price count.
    void updateCart((current) =>
      inDoubt.reduce(
        (lines, provider) =>
          lines.some((line) => line.provider === provider && line.observedAt)
            ? unconfirmPrices(lines, { provider })
            : lines,
        current,
      ),
    );
    // JioMart forgets its place with every start and shows goods of a place of its own (seen twice, 23 Dec 2026).
    // A look at it first would only be one load more.
    const forgot: Provider[] = stores.filter((store) => store === "jiomart");
    const read = stores.filter((store) => !forgot.includes(store));
    setDoubted((all) => [...new Set([...all, ...read])]);
    // One look each, also where the page stays silent.
    setRetried((all) => [...new Set([...all, ...read])]);
    return placeAgain(forgot) ? forgot : [];
  }
  /** Sets the lost place once in each run, with no second try. False where it was done before. */
  function placeAgain(stores: Provider[]) {
    const next = stores.filter(
      (store) =>
        !placedAgain.current.has(store) &&
        // Only the user sets a place there.
        !BY_HAND.includes(store),
    );
    if (!next.length) return false;
    for (const store of next) placedAgain.current.add(store);
    setPlacing((all) => [...new Set([...all, ...next])]);
    setRetried((all) => [...new Set([...all, ...next])]);
    setQueue((all) => [...new Set([...all, ...next])]);
    setStoreResults((all) => ({
      ...all,
      ...Object.fromEntries(
        next.filter((store) => all[store]).map((store) => [store, "loading"]),
      ),
    }));
    return true;
  }
  /** The store asks for a place since the app was opened, so it has none any more. */
  function lostPlace(
    provider: Provider,
    state: Connection,
    outcome?: StoreResult,
  ) {
    return (
      state === "address" &&
      outcome?.status === "attention" &&
      outcome.reason === "location" &&
      !outcome.share &&
      waking.includes(provider) &&
      placeAgain([provider])
    );
  }
  /** The stores whose place is being read or set since the app was opened. The cart and a list wait for them. */
  const reading = waking.filter(
    (store) =>
      queue.includes(store) || (doubted.includes(store) && !stops[store]),
  );
  function beginSearch(
    next: string,
    pin: string,
    providers: readonly Provider[],
    asked: boolean,
    forStore?: Provider,
  ) {
    searchStores(next, pin, providers, undefined, false, asked, forStore);
    scroll.current?.scrollToOffset({ offset: 0, animated: !reduced });
    if (!live) return;
    const controller = new AbortController();
    request.current = controller;
    livePrices(live, pin, next, controller.signal, fetch).then(
      (prices) => {
        if (controller.signal.aborted) return;
        request.current = null;
        if (typeof prices === "string") return setResult(prices);
        const score = relevance(next);
        setResult({
          ...prices,
          groups: prices.groups
            .filter(score)
            .sort((a, b) => score(b) - score(a)),
        });
      },
      () => {},
    );
  }

  const searchAgain = useEffectEvent(({ text, asked, stores }: Unanswered) => {
    if (stores) {
      const left = stores.filter(
        (store) => typeof storeResults[store] !== "object",
      );
      if (text.trim() && showing && text === query && area)
        searchStores(
          text,
          area.pin,
          left,
          undefined,
          false,
          false,
          undefined,
          true,
        );
      return;
    }
    // A search that never started is still the user's; one the app repeats is not.
    if (text && text === query && draft === query && !searched)
      submit(text, area, connected, asked);
  });
  const checking = activeSync.length > 0;
  // It waits while the box is in use, as a search would take the keyboard away, and while a
  // store's page or the cart is open, so that no store gets two pages.
  useEffect(() => {
    if (!unanswered || !connected.length || typing || page || cartOpen) return;
    // A search would close the pages on which other places are being read or set, and load them once more.
    if (unanswered.stores && (checking || extraJobs.length)) return;
    setUnanswered(undefined);
    searchAgain(unanswered);
  }, [
    unanswered,
    connected.length,
    typing,
    page,
    cartOpen,
    checking,
    extraJobs.length,
  ]);

  const searchBackIn = useEffectEvent((provider: Provider) => {
    searchStores(
      query,
      area?.pin,
      [provider],
      undefined,
      false,
      false,
      undefined,
      true,
    );
  });
  // It waits as a repeated search does. Any new search takes its place, as it asks all stores.
  useEffect(() => {
    if (!backIn || !showing || typing || page || cartOpen || unanswered) return;
    // Back at Grocery's home there are no words to search for.
    if (!query.trim() || listSearching || checking || extraJobs.length) return;
    searchBackIn(backIn);
  }, [
    backIn,
    query,
    listSearching,
    showing,
    typing,
    page,
    cartOpen,
    unanswered,
    checking,
    extraJobs.length,
  ]);

  /** A check or a refusal takes the store out of the setup that is waiting. */
  function noteStop(provider: Provider, outcome?: StoreResult) {
    if (!outcome || !stopped(outcome)) return;
    // For a minute no setup, sync or new area loads it again. Only the user's own tap does.
    resting.current[provider] = { until: Date.now() + STORE_REST_MS, outcome };
    setStops((all) => ({ ...all, [provider]: outcome }));
    setQueue((stores) => stores.filter((store) => store !== provider));
  }
  /** The store stays connected, but the app doesn't ask it again by itself. */
  function noteSignIn(provider: Provider, outcome?: StoreResult) {
    if (!outcome || connectionState(outcome) !== "login") return;
    setStops((all) => ({ [provider]: outcome, ...all }));
    setQueue((stores) => stores.filter((store) => store !== provider));
    // A guest may be shown another place than the one the user said yes to: nothing counts until its header is read.
    hold(provider);
  }
  /**
   * Only the user clears a stop, never a later answer: another page may answer late. A page
   * they asked for clears it when it starts to load, not before: it may never start.
   */
  function clearStops(providers: readonly Provider[]) {
    // Asked by the user since: the store rests no longer. A new refusal rests it again.
    for (const provider of providers) delete resting.current[provider];
    setStops((all) => {
      const rest = { ...all };
      for (const provider of providers) delete rest[provider];
      return rest;
    });
  }

  /** The list or the cart read this store, maybe a new price. */
  function readElsewhere(provider: Provider, outcome?: StoreResult) {
    noteRead(provider, outcome);
    // What the set-up said of its delivery no longer holds.
    if (outcome?.status === "found") noteLate(provider);
    answered(provider, outcome);
    noteSignIn(provider, outcome);
  }
  /** An Instamart answer from outside the main search replaces an old refusal. */
  function answered(provider: Provider, outcome?: StoreResult) {
    noteStop(provider, outcome);
    if (provider !== "instamart") return;
    const reason = outcome && "url" in outcome ? outcome : undefined;
    setRefusal((old) =>
      old || refused || instamartRefused(provider, outcome) ? reason : old,
    );
    setStoreResults((all) => {
      const { instamart, ...rest } = all;
      return instamartRefused(provider, instamart) ? rest : all;
    });
  }

  /** Cart lines stay, but no price read for the old area counts any more. */
  function resetArea(pin?: string) {
    cancel();
    if (area) setUnanswered(undefined);
    if (cart.length)
      void updateCart((current) =>
        unconfirmPrices(current, pin ? { pin } : {}),
      );
    reset(!pin);
    latestPlaces.current = {};
    setPlaces({});
    setSynced([]);
    pricesRead.current.clear();
    setLastStore(undefined);
    setRefusal(undefined);
    setEnds({});
    setStops({});
    setLateStores({});
    setStoreResults({});
    setFound([]);
    setBasketOffers([]);
    setBasketHeard([]);
    setOrders(undefined);
    setResult(undefined);
  }

  function changeArea(value: Area) {
    const same = sameDeliveryArea(area, value);
    const next = {
      ...value,
      scope: same && area?.scope ? area.scope : randomUUID(),
    };
    // The cart goes first: if the app closes in between, its PIN wins and no old price is current.
    if (!same) resetArea(next.pin);
    savePin(next)?.then((saved) => {
      if (!saved)
        Alert.alert(
          "Couldn’t save location",
          "Your change only applies until you close the app.",
        );
    });
    setArea(next);
    if (!same && (cart.length || next.locality || area?.locality))
      setStoresOpen(true);
  }
  function cannotSave() {
    Alert.alert(
      "Couldn’t save location",
      "thriftto couldn’t read what’s saved on this phone, so your location stays as it was.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Try again", onPress: readAll },
      ],
    );
  }
  /** While the old address can't be read, nothing of it goes before the new one is saved. */
  function whenSaved(next: Area, apply: () => void) {
    if (!unread) return apply();
    if (unread === "cart") return cannotSave();
    void savePin(next).then((saved) => (saved ? apply() : cannotSave()));
  }
  function setProven(provider: Provider, proven: boolean) {
    setSynced((previous) => [
      ...previous.filter((store) => store !== provider),
      ...(proven ? [provider] : []),
    ]);
  }
  /** A typed area's map point is looked up before the page of a store that needs it asks. */
  function lookUp(ask: "setup" | "retry", next = area) {
    if (next) void storePoint(next, Location, ask);
  }
  /** `placed`: the user has just set this place, so a store's location question may be answered. */
  function syncStores(first?: Visible, next = area, placed = false) {
    cancel();
    setRetried([]);
    const at = Date.now();
    placedRun.current = { run: placed ? syncRun.current : -1, at };
    setSynced([]);
    if (first) delete resting.current[first.provider];
    const rests = PROVIDERS.filter(
      (provider) => (resting.current[provider]?.until ?? 0) > Date.now(),
    );
    for (const provider of rests)
      if (!off.includes(provider)) noteUnset(provider);
    // A resting store keeps its words, so the list says why nothing happens.
    setRefusal(
      rests.includes("instamart")
        ? resting.current.instamart?.outcome
        : undefined,
    );
    setStops(
      Object.fromEntries(
        rests.map((provider) => [provider, resting.current[provider]?.outcome]),
      ),
    );
    setLateStores({});
    setStoreResults({});
    setFound([]);
    // While the saved data can't be read, this may be the first run too.
    const visibleInstamart =
      (firstRun || unread) && !connected.includes("instamart");
    // Instamart's page may need two minutes, so it goes last and holds nobody up.
    const providers = [
      ...PROVIDERS.filter((provider) => provider !== "instamart"),
      "instamart" as const,
    ].filter(
      (provider) =>
        COMPARED.includes(provider) &&
        provider !== first?.provider &&
        !off.includes(provider) &&
        !rests.includes(provider),
    );
    if (first?.provider === "instamart" && visibleInstamart)
      setPage({
        ...setupPage(first.provider, "address"),
        ...(placed && { placed: at }),
      });
    else if (first) providers.unshift(first.provider);
    for (const provider of providers) placedAgain.current.add(provider);
    setQueue(providers);
    lookUp("setup", next);
  }
  function selectArea(next: Area) {
    setManual(false);
    setPicker(false);
    setPendingQuery(undefined);
    if (cart.length && cartPin !== next.pin) {
      cancelSearch();
      setSwitchTo(next);
      return;
    }
    whenSaved(next, () => applyArea(next));
  }
  function applyArea(next: Area) {
    if (next.locality || next.pin !== area?.pin) changeArea(next);
    if (next.locality && !sameDeliveryArea(area, next)) {
      syncStores(pendingStore, next, true);
      setPendingStore(undefined);
      return;
    }
    if (pendingStore) {
      setPage(pendingStore);
      setPendingStore(undefined);
      return;
    }
    if (pendingQuery) submit(pendingQuery, next);
  }
  function removeStore(provider: Provider) {
    if (!connected.includes(provider)) return;
    disconnect(provider);
    clearStops([provider]);
    if (provider === "instamart") setRefusal(undefined);
    setProven(provider, false);
    setFound([]);
    setStoreResults({});
    dropOffers(provider);
  }
  function addItem(item: ReviewItem, quantity: number, pinned = false) {
    setBasketOffers((previous) => {
      const offers = new Map<string, ReviewItem>();
      const known = [...previous, ...found];
      const lines = cart.map((line) =>
        asOffer(
          line,
          known.find((o) => `${o.provider}:${o.productId}` === line.key),
        ),
      );
      for (const offer of known) {
        if (
          [item, ...lines].some(
            (entry) => entry.label === offer.label || maybeSame(offer, entry),
          )
        )
          offers.set(`${offer.provider}:${offer.productId}`, offer);
      }
      return [...offers.values()];
    });
    hear(
      item,
      COMPARED.filter((provider) => !missing.includes(provider)),
    );
    recentItems.remember({
      provider: item.provider,
      label: item.label,
      pack: item.pack,
      ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
    });
    const key = `${item.provider}:${item.productId}`;
    const count = (cart: readonly { key: string; quantity: number }[]) =>
      cart.find((entry) => entry.key === key)?.quantity ?? 0;
    const saved = updateCart((current) => {
      const next = addSelection(current, item, quantity);
      return pinned && count(next) > count(current)
        ? setPinned(next, key, true)
        : next;
    });
    AccessibilityInfo.announceForAccessibility(
      `Added ${quantity} ${item.label} to your cart`,
    );
    return saved;
  }
  function sayChecking() {
    Alert.alert(
      CHECKING,
      "You can add this once its store’s area is confirmed.",
    );
  }
  function addFound(item: ReviewItem, quantity: number, pinned = false) {
    // A sheet can outlive its prices: they leave `found` once the store's area is confirmed.
    const error = counted.includes(item)
      ? addError(cart, item, area?.pin, new Date())
      : "That price has expired. Search again to add this item.";
    if (error) {
      Alert.alert("Couldn’t add item", error);
      return false;
    }
    void addItem(item, quantity, pinned);
    return true;
  }
  function stepLine(line: CartItem, quantity: number) {
    void updateCart((current) => setQuantity(current, line.key, quantity));
  }
  const [testAdd, setTestAdd] = useState<TestAdd>();
  const adding = useRef(false);
  const lastSearch = useRef<ReviewItem[]>([]);
  const onTestLink = useEffectEvent((raw: string, session: string) => {
    if (typeof __DEV__ === "undefined" || !__DEV__) return;
    const { drive } = require("./dev-e2e") as typeof import("./dev-e2e");
    drive(raw, session, {
      busy:
        !!run.current ||
        !!extraRun.current ||
        !!request.current ||
        cartOpen ||
        adding.current ||
        !!orders ||
        picker ||
        !!storesOpen ||
        !!switchTo ||
        (!!page && page.mode !== "checkout"),
      count: cartCount,
      pin(value) {
        const next = pinArea(value);
        if (typeof next === "string" || (cart.length && cartPin !== next.pin))
          return false;
        selectArea(next);
        return true;
      },
      confirmed: (provider) =>
        cart.reduce(
          (total, item) =>
            total + (item.provider === provider ? item.added : 0),
          0,
        ),
      reset() {
        setBasketOffers([]);
        setHandoff(undefined);
        setTestAdd(undefined);
        return updateCart(() => [], PROVIDERS);
      },
      query,
      offers: lastSearch.current.filter((item) => found.includes(item)),
      connected,
      label: connectionLabel,
      search(provider, q, verify, done) {
        setPage(undefined);
        setQuery(q);
        setDraft(q);
        setBrowsing(false);
        lastSearch.current = [];
        searchStores(
          q,
          area?.pin ?? cartPin,
          [provider],
          (result) => {
            if (!verify && result.status === "found")
              lastSearch.current = result.items;
            done(result);
          },
          verify,
        );
      },
      add(item, reply) {
        const error = addError(cart, item, area?.pin ?? cartPin, new Date());
        if (error) return reply(error, "blocked");
        const key = `${item.provider}:${item.productId}`;
        if (cart.some((entry) => entry.key === key))
          return reply("Item already in cart.", "blocked");
        adding.current = true;
        setPage(undefined);
        void addItem(item, 1).then((saved) => {
          if (!saved) {
            adding.current = false;
            return reply("Couldn’t save cart.", "blocked");
          }
          setTestAdd({
            provider: item.provider,
            key,
            reply(result, status, reason) {
              adding.current = false;
              setTestAdd(undefined);
              setCartOpen(false);
              reply(result, status, reason);
            },
          });
          setCartOpen(true);
        });
      },
      cart(provider) {
        const next = checkoutPage(provider);
        setPage(next);
        return next.uri;
      },
    });
  });
  useEffect(() => {
    if (typeof __DEV__ === "undefined" || !__DEV__ || !ready) return;
    if (!devSession.current) {
      devSession.current = randomUUID();
      console.log(`[thriftto-e2e] session: ${devSession.current}`);
    }
    const session = devSession.current;
    let active = true;
    const sub = Linking.addEventListener("url", ({ url }) => {
      active = false;
      onTestLink(url, session);
    });
    void Linking.getInitialURL()
      .then((url) => {
        if (active && url) onTestLink(url, session);
      })
      .catch(() => {});
    return () => {
      active = false;
      sub.remove();
    };
  }, [ready]);

  /** `read`: a line added from one of these keeps its price. */
  function unconfirmLines(
    provider: Provider,
    read: readonly ReviewItem[] = [],
  ) {
    const goes = (line: CartItem) =>
      line.provider === provider &&
      !!line.observedAt &&
      !read.some(
        (item) =>
          item.productId === line.productId &&
          item.observedAt === line.observedAt &&
          item.priceInr === line.priceInr,
      );
    // The latest cart: a line may have been added while the store was being checked.
    void updateCart((current) =>
      current.some(goes)
        ? current.flatMap((line) =>
            goes(line) ? unconfirmPrices([line], { provider }) : [line],
          )
        : current,
    );
  }
  function dropPrices(provider: Provider) {
    readInDoubt.current.delete(provider);
    unconfirmLines(provider);
    dropFound(provider);
    dropResult(provider);
  }
  const wereElsewhere = useRef(elsewhere);
  const dropElsewhere = useEffectEvent(() => {
    const before = wereElsewhere.current;
    wereElsewhere.current = elsewhere;
    for (const provider of PROVIDERS)
      if (before.includes(provider) !== elsewhere.includes(provider))
        dropPrices(provider);
    if (elsewhere.every((provider) => before.includes(provider))) return;
    // For good, as the price would come back with the store. A sheet with nothing left closes.
    const without = (opened: ProductPacks | undefined) => {
      const packs = opened?.packs
        .map((pack) => ({
          ...pack,
          items: pack.items.filter((i) => !elsewhere.includes(i.provider)),
        }))
        .filter((pack) => pack.items.length);
      return opened && packs?.length ? { ...opened, packs } : undefined;
    };
    setAddFor(without);
    setDetails(without);
  });
  // What was read before belongs to another place, both when a store turns out to be elsewhere and when it is back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: It runs when a store leaves or comes back.
  useLayoutEffect(() => dropElsewhere(), [elsewhere]);
  function dropFound(provider: Provider) {
    setFound((items) => items.filter((item) => item.provider !== provider));
    dropOffers(provider);
    setDrops((all) => ({ ...all, [provider]: new Date().toISOString() }));
  }
  /** It counts as not compared until the next search. */
  function dropResult(provider: Provider) {
    setStoreResults(({ [provider]: old, ...rest }) =>
      old && leftOut(old) ? { ...rest, [provider]: old } : rest,
    );
  }
  /** The store is no longer connected, so its prices can't be added any more, not even from an open sheet. */
  function failStore(
    provider: Provider,
    state: Connection,
    outcome: StoreResult,
  ) {
    record(provider, state);
    setEnds((all) => ({ ...all, [provider]: outcome }));
    setStoreResults((all) =>
      Object.keys(all).length ? { ...all, [provider]: outcome } : all,
    );
    dropFound(provider);
  }
  /** Its first set-up ended before the place was set, so it is known from now on, as a store that needs its place. */
  function noteUnset(provider: Provider) {
    if (!states[provider]) record(provider, initialConnection(provider));
  }
  /** Prices read before the area was confirmed may be for another area, so they go. */
  function connectStore(provider: Provider, pinNotShown?: boolean) {
    const old = storeResults[provider];
    if (old)
      setUnanswered((now) =>
        now?.stores ? now : { text: query, asked: false },
      );
    if (
      !connected.includes(provider) ||
      (unshown.includes(provider) &&
        (!doubted.includes(provider) ||
          asked.current.has(provider) ||
          readInDoubt.current.has(provider)))
    )
      dropPrices(provider);
    else if (old && !replied(old)) dropResult(provider);
    setDoubted((stores) => stores.filter((store) => store !== provider));
    // Its prices were read since, so no sign-in was needed.
    const stop = stops[provider];
    if (stop && connectionState(stop) === "login") clearStops([provider]);
    connect(provider, pinNotShown);
  }

  function finishPage(
    pinNotShown = false,
    moved = false,
    late?: StoreResult,
    known = false,
  ) {
    if (page?.mode === "connect" || page?.mode === "fix") {
      const uri =
        ADDRESS_PAGES[page.provider] ??
        (area?.locality ? STORES[page.provider].start : undefined);
      if (uri) {
        setPage({
          provider: page.provider,
          uri,
          mode: "address",
          ...(page.mode === "fix" && { afterDone: true }),
        });
        return;
      }
    }
    if (page && page.mode !== "buy") {
      if (page.provider === "instamart") setRefusal(undefined);
      connectStore(page.provider, pinNotShown);
      noteLate(page.provider, late);
      if (moved) {
        setProven(page.provider, false);
        setDoubted((stores) => [...stores, page.provider]);
      }
      // What the store showed is the user's to judge, right away.
      const asks =
        pinNotShown && page.mode === "address" && asksUser(page.provider);
      // A place they have said yes to is no question.
      if (asks && !known) setStoresOpen(page.provider);
      const place = placeOf(
        page.provider,
        latestPlaces.current[page.provider],
        area ?? { pin: "" },
      );
      // Searched before the yes to another place, its page would only take the question away. The yes starts the search.
      if (
        !asks ||
        place.says !== "other" ||
        !place.sure ||
        place.shown === yesTo(page.provider)
      )
        compareAgain(page.provider);
      // Nor may a search that waited for the first store.
      else setUnanswered((now) => (now?.stores ? now : undefined));
    }
    setPage(undefined);
  }
  /** The store counts again, so the search on screen asks it once more. What the others answered stays. */
  function compareAgain(store: Provider) {
    if (!showing) {
      // No search now, so old results without this store must not come back.
      setStoreResults({});
      setFound([]);
    } else if (
      query.trim() &&
      (unshown.includes(store) || storeResults[store])
    ) {
      // A failed check may have disconnected it, and this render doesn't know it is back.
      const others = connected.filter((provider) => provider !== store);
      // The app repeats it by itself, so it clears no refusal.
      if (!others.some((provider) => storeResults[provider]))
        return submit(query, area, [...others, store], false, store);
      endSearch(store);
      setFound((items) => items.filter((item) => item.provider !== store));
      const waits = !!extraRun.current;
      setUnanswered((now) => {
        const stores = (now?.stores ?? []).filter((other) => other !== store);
        if (waits) stores.push(store);
        return stores.length
          ? { text: query, asked: false, stores }
          : undefined;
      });
      // One such search at a time: the next begins when it ends.
      if (waits) {
        clearStops([store]);
        setStoreResults((all) => ({ ...all, [store]: "loading" }));
      } else
        searchStores(
          query,
          area?.pin,
          [store],
          undefined,
          false,
          false,
          store,
          true,
        );
    }
  }

  return (
    <SafeAreaView style={s.root} edges={["top", "left", "right"]}>
      {consent?.task === "match" && consentSheet}
      <StatusBar
        barStyle={scheme === "light" ? "dark-content" : "light-content"}
      />
      <View style={s.top}>
        <View style={s.header}>
          <Button
            disabled={!ready}
            accessibilityLabel={
              area ? `Delivery PIN ${area.pin}. Change PIN` : "Set delivery PIN"
            }
            accessibilityValue={area?.locality ? { text: area.locality } : {}}
            onPress={() => {
              Keyboard.dismiss();
              setPicker(true);
            }}
            style={s.picker}
          >
            <Text style={s.city}>Deliver to</Text>
            <View style={s.pinRow}>
              <Text numberOfLines={1} style={s.pin}>
                {area?.label || area?.locality || area?.pin || "Set PIN"}
              </Text>
              <Icon name="down" size={16} />
            </View>
          </Button>
          <Button
            accessibilityLabel={`Connect your stores. ${connectedCount} of ${openStoreCount(states)} connected`}
            onPress={() => {
              Keyboard.dismiss();
              setStoresOpen(true);
            }}
            style={s.round}
          >
            <Icon name="store" size={20} />
          </Button>
        </View>
        <SearchBar
          input={input}
          reduced={reduced}
          value={draft}
          browse={(focused) => {
            clearTimeout(leaving.current);
            // A tap on a suggestion may take the focus first. It must still find the suggestion there.
            if (!focused)
              leaving.current = setTimeout(() => setTyping(false), 500);
            else {
              setTyping(true);
              setBrowsing(true);
            }
          }}
          change={changeDraft}
          submit={() => submit(draft)}
        />
        {live && (
          <Text style={s.secondary}>
            Search sends your PIN and grocery query to the thriftto API and
            searches connected stores. Don’t enter personal details.
          </Text>
        )}
      </View>
      <FlatList
        key={columns}
        data={filtered}
        numColumns={columns}
        columnWrapperStyle={s.gridRow}
        keyExtractor={(product) => product.key}
        initialNumToRender={9}
        maxToRenderPerBatch={9}
        windowSize={5}
        renderItem={({ item: product }) => (
          <ProductTile
            marked={isMarked(product)}
            product={product}
            cart={cart}
            connected={connected}
            unconfirmed={unshown}
            missing={missing}
            now={now}
            width={tileWidth}
            open={() => {
              Keyboard.dismiss();
              if (isMarked(product)) sayChecking();
              else setAddFor(product);
            }}
            details={() =>
              isMarked(product) ? sayChecking() : setDetails(product)
            }
            refresh={() => submit(query)}
            step={stepLine}
          />
        )}
        ref={scroll}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={s.content}
        ListHeaderComponent={
          <>
            {(unread || storesUnread) && (
              <>
                <Text accessibilityRole="alert" style={s.notice}>
                  Couldn’t read what’s saved on this phone, so not every change
                  can be saved.
                </Text>
                <Button
                  accessibilityLabel="Try again to read saved data"
                  onPress={readAll}
                  style={s.ghost}
                >
                  <Text style={s.action}>Try again</Text>
                </Button>
                {unread === "cart" && cartStuck && (
                  <Button
                    accessibilityLabel="Start a new cart"
                    onPress={() =>
                      Alert.alert(
                        "Start a new cart?",
                        "Your old cart can’t be read, so there is no copy to keep: its items, and its notes on what may already be in a store’s cart, will be lost.",
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Start a new cart",
                            style: "destructive",
                            onPress: () => void startNewCart(),
                          },
                        ],
                      )
                    }
                    style={s.ghost}
                  >
                    <Text style={s.action}>Start a new cart</Text>
                  </Button>
                )}
              </>
            )}
            {cartBroken && (
              <Text accessibilityRole="alert" style={s.notice}>
                Some items in your saved cart couldn’t be read, so they’re not
                shown.
              </Text>
            )}
            {browsing && (
              <Suggestions items={hints} choose={(text) => submit(text)} />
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
                pending={queue}
                unshown={unplaced}
                elsewhere={elsewhere}
                checking={rereading}
                states={states}
                reduced={reduced}
                connected={connected}
                results={{
                  // A store that stopped in its setup has no answer here, but a reason.
                  ...stops,
                  ...(refusal && { instamart: refusal }),
                  ...answers,
                }}
                setUps={lateStores}
                late={lateStore}
                hasProducts={products.length > 0}
                ask={(provider) => {
                  Keyboard.dismiss();
                  setStoresOpen(provider);
                }}
                fix={(provider, uri, mode) => {
                  visitStore(provider);
                  const answer = answers[provider] ?? stops[provider];
                  // Without a place that comes first, unless the store asks for something on that very page.
                  const place =
                    mode === "address" ||
                    (typeof answer === "object" &&
                      !walled(answer) &&
                      (unplaced.includes(provider) ||
                        !connected.includes(provider)));
                  const next = place
                    ? setupPage(provider, "address")
                    : { provider, uri, mode };
                  if (!askPlace(next)) {
                    if (place && pointStores.includes(provider))
                      lookUp("retry");
                    setPage(next);
                  }
                }}
              />
            )}
            {showing && searched && products.length > 0 && (
              <FilterBar
                sort={sort.by}
                setSort={(by) => setSort({ by })}
                brand={brand}
                openBrands={
                  brandList.length > 1 ? () => setBrandsOpen(true) : undefined
                }
              />
            )}
            {showing && loading && !products.length && (
              <GridSkeleton width={tileWidth} count={columns * 2} />
            )}
            {showing && searched && matches.canAsk && (
              <>
                <Button
                  accessibilityLabel="Ask thriftto to check possible matches"
                  disabled={matches.busy}
                  onPress={matches.start}
                  style={s.ghost}
                >
                  <Text style={s.action}>
                    {matches.busy
                      ? "Checking matches…"
                      : "Ask thriftto to check possible matches"}
                  </Text>
                </Button>
                {matches.value && (
                  <Text style={s.city}>
                    Only matches you confirm are combined.
                  </Text>
                )}
              </>
            )}
          </>
        }
        ListFooterComponent={
          <>
            {showing && data && group ? (
              <>
                <Text accessibilityRole="header" style={[s.city, s.section]}>
                  Prices from thriftto
                </Text>
                {data.truncated && (
                  <Text style={s.secondary}>
                    First {data.groups.length} matches. Refine your search for
                    more.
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
                  refresh={() => submit(query)}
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
                {atHome && (
                  <Home
                    width={Math.min(width, 680) - 2 * space.m}
                    states={states}
                    connected={connected}
                    count={connectedCount}
                    unconfirmed={unshown}
                    recent={recentItems.items}
                    search={(name) => submit(name)}
                    focus={() => input.current?.focus()}
                    manage={() => {
                      Keyboard.dismiss();
                      setStoresOpen(true);
                    }}
                  />
                )}
              </>
            )}
            <Assistant
              consent={consent?.task === "basket" && consentSheet}
              pin={ready ? area?.pin : undefined}
              ask={ask}
              cart={cart}
              connected={counting}
              elsewhere={connected.filter((p) => elsewhere.includes(p))}
              unconfirmed={unshown}
              rechecking={[...doubted, ...waking]}
              waking={waking}
              reading={reading}
              stops={stops}
              wake={() => void wake()}
              reduced={reduced}
              searching={working}
              working={(on) => {
                if (on) closeLatePage();
                setListSearching(on);
              }}
              answered={readElsewhere}
              asked={clearStops}
              drops={drops}
              moved={doubt}
              add={(lines) => {
                const next = selection(lines, cart, area?.pin, new Date());
                if (!next) {
                  Alert.alert(
                    "Couldn’t add list",
                    "Check your delivery PIN, quantities and price freshness.",
                  );
                  return false;
                }
                setBasketOffers((previous) => [
                  ...previous,
                  ...lines.flatMap((line) => line.items ?? []),
                ]);
                for (const { chosen, answered } of lines)
                  if (chosen) hear(chosen, answered ?? []);
                updateCart(() => next);
                setCartOpen(true);
                return true;
              }}
            />
            {showing && data && (
              <View style={s.coverage}>
                <Text accessibilityRole="header" style={s.city}>
                  Stores in thriftto
                </Text>
                {data.coverage.map((entry) => {
                  const { provider } = entry;
                  const summary = storeCoverage(
                    storeResults[provider],
                    entry,
                    data.groups,
                    now,
                  );
                  return (
                    <View
                      key={provider}
                      accessible
                      accessibilityLabel={`${stores[provider]}: ${summary}`}
                      style={s.status}
                    >
                      <Text style={s.city}>{stores[provider]}</Text>
                      <Text style={s.secondary}>{summary}</Text>
                    </View>
                  );
                })}
              </View>
            )}
            {!cart.length && <SafeAreaView edges={["bottom"]} />}
          </>
        }
      />
      {cart.length > 0 && (
        <SafeAreaView edges={["bottom"]} style={s.cartBar}>
          <Button
            accessibilityLabel={`View cart, ${cartCount} items`}
            onPress={() => {
              Keyboard.dismiss();
              cancelSearch();
              setCartOpen(true);
            }}
            style={s.cart}
          >
            <Icon name="bag" color={c.onGreen} />
            <Text style={s.cartText}>
              View cart · {cartCount} {cartCount === 1 ? "item" : "items"}
            </Text>
            <Icon name="arrow" color={c.onGreen} />
          </Button>
        </SafeAreaView>
      )}
      <HiddenPages
        jobs={[...jobs, ...extraJobs]}
        report={(id, event) => {
          run.current?.event(id, event);
          extraRun.current?.event(id, event);
        }}
        listingAdd={listingAdd}
        retainListing={
          !page &&
          !lateStore &&
          !activeSync.includes("instamart") &&
          found.some((item) => item.provider === "instamart" && item.searchOnly)
        }
      />
      {addFor && (
        <AddSheet
          product={latest(addFor)}
          unconfirmed={unsureOn(latest(addFor))}
          missing={missing}
          results={answers}
          counts={(item) =>
            counted.includes(item) && answers[item.provider] !== "loading"
          }
          cart={cart}
          connected={connected}
          elsewhere={elsewhere}
          now={now}
          reduced={reduced}
          close={() => setAddFor(undefined)}
          add={addFound}
        />
      )}
      {brandsOpen && (
        <BrandSheet
          brands={brandList}
          brand={brand}
          choose={setBrand}
          close={() => setBrandsOpen(false)}
          reduced={reduced}
        />
      )}
      {details && (
        <ProductSheet
          product={latestOffers(details)}
          unconfirmed={unsureOn(latestOffers(details))}
          results={answers}
          connected={connected}
          elsewhere={elsewhere}
          missing={missing}
          now={now}
          cart={cart}
          reduced={reduced}
          refresh={() => submit(query)}
          close={() => setDetails(undefined)}
          buy={(item) =>
            setPage({
              provider: item.provider,
              uri: item.productUrl,
              mode: "buy",
            })
          }
          add={(item, quantity) => addFound(item, quantity, true)}
          step={stepLine}
        />
      )}
      {area?.locality &&
        activeSync.map((provider) => {
          const runId = syncRun.current;
          const recheck = !queue.includes(provider);
          const retry = retried.includes(provider);
          const complete = (again = false) => {
            if (syncRun.current !== runId) return;
            setRetried((current) => [
              ...current.filter((store) => store !== provider),
              ...(again ? [provider] : []),
            ]);
            if (!again) {
              asked.current.delete(provider);
              setDoubted((stores) =>
                stores.filter((store) => store !== provider),
              );
            }
            if (recheck) return;
            const passed =
              provider === "instamart" &&
              located.current.has(`${runId}:${provider}`);
            if (again && !passed && pointStores.includes(provider))
              lookUp("retry");
            setQueue((current) => {
              const rest = current.filter((store) => store !== provider);
              return again ? [...rest, provider] : rest;
            });
            // Each set-up proves its place itself. Only Instamart's second round goes on from the first.
            if (!again || provider !== "instamart")
              located.current.delete(`${runId}:${provider}`);
          };
          /** The look is over, without proof of the place. */
          const looked = async (answered: boolean) => {
            const lost =
              answered && waking.includes(provider) && (await isLost(provider));
            if (syncRun.current !== runId) return;
            complete();
            if (!(lost && placeAgain([provider]))) unproven?.(provider);
          };
          return (
            <StorePage
              observe={observe}
              synced={(proven) => {
                if (syncRun.current === runId) setProven(provider, proven);
              }}
              key={`${runId}:${area.scope ?? area.pin}:${provider}:${retry}:${recheck}:${cut.includes(provider)}:${recheck || placing.includes(provider) ? returns : ""}`}
              checkOnly={recheck}
              keepsOwn={placing.includes(provider)}
              movedAway={() => {
                // It proved the place before this move, so that proof is over.
                located.current.set(`${runId}:${provider}`, true);
                doubt(provider);
              }}
              read={(header, mapped) =>
                void readPlace(provider, header, mapped)
              }
              background
              // Only where giving up lets a waiting store start. Android's page says it is there only once loaded.
              hurry={
                Platform.OS === "ios" &&
                !retry &&
                !recheck &&
                wanted.length > activeSync.length
              }
              displayArea={area}
              page={{
                ...setupPage(provider, "address"),
                ...(placedRun.current.run === runId &&
                  !recheck &&
                  // A lost place is set again by the app, not by the user.
                  !placing.includes(provider) &&
                  !shared.current.has(`${runId}:${provider}`) && {
                    placed: placedRun.current.at,
                  }),
              }}
              pin={area.pin}
              locality={area.locality}
              reduced
              reconcile={undefined}
              close={() => complete()}
              done={(missing, moved, late) => {
                if (syncRun.current !== runId) return;
                if (recheck) {
                  if (!missing) setProven(provider, true);
                  if (!missing && asked.current.has(provider))
                    connectStore(provider);
                  else if (!missing) {
                    // Reading changed nothing, so prices read since are for this place too.
                    readInDoubt.current.delete(provider);
                    connect(provider);
                  } else return void looked(true);
                  return complete();
                }
                answered(provider);
                if (provider === "instamart") turnedAway.current = false;
                connectStore(provider, missing);
                noteLate(provider, late);
                if (placing.includes(provider))
                  setUnanswered((now) => ({
                    text: query,
                    asked: false,
                    stores: [...(now?.stores ?? []), provider],
                  }));
                complete();
                if (moved) setDoubted((stores) => [...stores, provider]);
              }}
              answering={() => shared.current.add(`${runId}:${provider}`)}
              accepted={(missing) =>
                located.current.set(`${runId}:${provider}`, missing)
              }
              located={
                provider === "instamart"
                  ? located.current.get(`${runId}:${provider}`)
                  : undefined
              }
              unverified={(state, outcome, answer) => {
                // Only a store that never answered gets a second round: the same answer isn't loaded twice.
                const silent =
                  outcome?.status === "timed_out" ||
                  (outcome?.status === "attention" &&
                    outcome.reason === "error" &&
                    !outcome.busy);
                /** Silent, or a page without a readable price: neither says anything of the place. */
                const noPrices =
                  silent ||
                  (outcome?.status === "attention" &&
                    outcome.reason === "unreadable");
                /** What the set-up read of its place, before it looked for prices: false if that proved it. */
                const missing = located.current.get(`${runId}:${provider}`);
                const stays = (byYes: boolean) => {
                  answered(provider);
                  connectStore(provider, byYes);
                  // Only its prices are missing. The next search asks for them.
                  if (noPrices && outcome) {
                    noteLate(provider, outcome);
                    setStoreResults((all) => ({ ...all, [provider]: outcome }));
                  }
                  complete();
                };
                const ended = (byYes = false) => {
                  if (syncRun.current !== runId) return;
                  // The phone may have stopped the page, so its silence says nothing: it gets its new try on return.
                  const again = placing.includes(provider);
                  if (silent && gone()) return;
                  // Instamart's price check has waited two minutes already.
                  const waited =
                    outcome?.status === "timed_out" &&
                    provider === "instamart" &&
                    located.current.has(`${runId}:${provider}`);
                  if (silent && !retry && !waited) return complete(true);
                  if (recheck) {
                    noteStop(provider, outcome);
                    if (!answer && typeof state !== "object")
                      void readPlace(provider, null);
                    // Whatever the reason, the store stays, as "Location not confirmed".
                    if (typeof state === "object") record(provider, state);
                    else if (instamartRefused(provider, outcome))
                      answered(provider, outcome);
                    return void looked(
                      state === "address" &&
                        outcome?.status === "attention" &&
                        outcome.reason === "location" &&
                        !outcome.share,
                    );
                  }
                  if (noPrices && (byYes || missing === false))
                    return stays(byYes);
                  // A renamed area cannot prove itself twice: its header no longer changes.
                  const keep =
                    !again &&
                    answer &&
                    state === "address" &&
                    provider === "instamart" &&
                    states.instamart === "connected" &&
                    unshown.includes(provider) &&
                    !turnedAway.current;
                  answered(provider, keep ? undefined : outcome);
                  noteUnset(provider);
                  // Its place is lost for good, so a price from before the app was opened doesn't come back.
                  if (again) dropPrices(provider);
                  if (!keep && !instamartRefused(provider, outcome))
                    failStore(
                      provider,
                      again && state === "retry" && !synced.includes(provider)
                        ? "address"
                        : state,
                      outcome,
                    );
                  complete();
                };
                // It read a header at its end: is that exactly the one of the user's yes? Then nothing else is wrong.
                const same =
                  !recheck &&
                  // Its map may have said yes in this very set-up, which `saidYes` doesn't know yet.
                  (noPrices
                    ? missing
                    : answer &&
                      state === "address" &&
                      saidYes.includes(provider)) &&
                  latestPlaces.current[provider] &&
                  sameAsYes.current[provider];
                if (!same) return ended();
                void same.then((it) => {
                  if (noPrices || !it || syncRun.current !== runId)
                    return ended(it);
                  stays(true);
                });
              }}
            />
          );
        })}
      {storesOpen && !page && !picker && !switchTo && !cartOpen && (
        <ConnectStores
          sessions={sessions}
          pending={queue}
          syncAll={() => syncStores()}
          count={connectedCount}
          unshown={unshown}
          waking={notYetRead}
          byYou={byYou}
          byMap={byMap}
          differs={differs}
          elsewhere={elsewhere}
          looking={doubted}
          places={places}
          look={look}
          ask={typeof storesOpen === "string" ? storesOpen : undefined}
          confirmArea={(provider) => void confirmArea(provider)}
          takeBack={takeBack}
          synced={synced}
          area={area}
          editLocation={() => {
            setStoresOpen(true);
            setPicker(true);
          }}
          after={lastStore}
          states={states}
          connected={connected}
          ends={ends}
          results={{
            ...lateStores,
            ...storeResults,
            ...stops,
            ...(refusal && { instamart: refusal }),
          }}
          open={(next) => {
            setStoresOpen(true);
            visitStore(next.provider);
            // A store's own page needs no location, and asking for one here would sync, so reconnect, the store.
            if (next.mode !== "session" && askPlace(next)) return;
            setLastStore(next.provider);
            if (next.mode === "address" && pointStores.includes(next.provider))
              lookUp("retry");
            setPage(next);
          }}
          disconnect={(provider) => {
            cancel();
            removeStore(provider);
          }}
          debug={debug}
          setDebug={setDebug}
          close={() => {
            setLastStore(undefined);
            setStoresOpen(false);
          }}
          reduced={reduced}
        />
      )}
      {cartOpen && (
        <CartSheet
          listingAdd={listingAdd}
          testAdd={testAdd}
          handoff={handoff}
          choosePin={() => {
            setCartOpen(false);
            setOrders(undefined);
            setPicker(true);
          }}
          setOffers={setBasketOffers}
          offers={basketOffers}
          heard={basketHeard}
          hear={hear}
          asks={asks}
          setAsks={(item, result) =>
            setAsks(({ [item.key]: _, ...rest }) =>
              result ? { ...rest, [item.key]: { item, result } } : rest,
            )
          }
          orders={orders}
          setOrders={setOrders}
          cart={cart}
          update={updateCart}
          answered={readElsewhere}
          asked={clearStops}
          moved={doubt}
          connected={counting}
          elsewhere={elsewhere}
          unconfirmed={unshown}
          amazonGuest={amazonGuest}
          rechecking={[...doubted, ...waking]}
          waking={waking}
          reading={reading}
          stops={stops}
          wake={() => void wake()}
          waits={setCartWaits}
          working={setCartWorking}
          open={(next) => {
            setCartOpen(false);
            // Buying, checkout and a store's own check go on without a place.
            if (next.mode === "address" && askPlace(next)) return;
            setPage(next);
          }}
          close={() => {
            testAdd?.reply("Quantity not confirmed.", "cancelled");
            setCartOpen(false);
            setHandoff(undefined);
            setOrders(undefined);
          }}
          reduced={reduced}
        />
      )}
      {page && (
        <StorePage
          observe={observe}
          session={sessions?.[page.provider]}
          openPage={setPage}
          displayArea={area}
          synced={(proven) => setProven(page.provider, proven)}
          read={(header, mapped) =>
            void readPlace(page.provider, header, mapped)
          }
          saidYes={saidYes.includes(page.provider)}
          isYes={(header) => isYes(page.provider, header)}
          hasPrices={() =>
            connected.includes(page.provider) &&
            pricesRead.current.has(page.provider)
          }
          pin={area?.pin}
          locality={area?.locality}
          reconcile={
            page.mode === "checkout" &&
            cart.some(
              (entry) =>
                entry.provider === page.provider && maybeOrdered(entry),
            )
              ? () => {
                  askLocked(page.provider, (decision) => {
                    updateCart(
                      (current) =>
                        reconcileStore(current, page.provider, decision),
                      decision === "unsure" ? [] : [page.provider],
                    );
                    if (orders && decision === "finished")
                      setOrders(nextOrder(orders, cart));
                    setPage(undefined);
                    setCartOpen(true);
                  });
                }
              : undefined
          }
          key={`${page.provider}:${page.mode}:${page.uri}`}
          page={page}
          done={finishPage}
          dropRefusal={
            page.provider === "instamart" && refused
              ? () => answered(page.provider)
              : undefined
          }
          tried={() => clearStops([page.provider])}
          limited={(reason) =>
            noteStop(page.provider, {
              status: "attention",
              reason,
              url: page.uri,
            })
          }
          unverified={(state, outcome) => {
            noteStop(page.provider, outcome);
            // A sign-in too takes it out of a waiting set-up, also from a page the cart opened.
            if (state === "login")
              setQueue((stores) =>
                stores.filter((store) => store !== page.provider),
              );
            if (instamartRefused(page.provider, outcome)) {
              if (page.mode !== "session") noteUnset(page.provider);
              return setRefusal(outcome);
            }
            if (page.provider === "instamart") setRefusal(undefined);
            if (state === "address") setProven(page.provider, false);
            // A store's own page is no set-up: what ends there leaves only a stop.
            if (page.mode === "session" && !connected.includes(page.provider))
              return;
            // A failed check says nothing about prices read before it, unless the store asks for its place.
            if (
              connected.includes(page.provider) &&
              pricesRead.current.has(page.provider) &&
              outcome.status !== "closed" &&
              !(outcome.status === "attention" && outcome.reason === "location")
            ) {
              // Kept, but not read again by the app: the store wants a sign-in first.
              if (state === "login")
                setStops((all) => ({ ...all, [page.provider]: outcome }));
              return;
            }
            failStore(page.provider, state, outcome);
          }}
          close={() => {
            // Since its place was read here, the user may have changed it.
            setProven(page.provider, false);
            setPage(undefined);
            if (page.mode === "checkout") {
              setHandoff(page.provider);
              setCartOpen(true);
            }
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
      {switchTo && (
        <SwitchPin
          pin={switchTo.pin}
          cart={cart}
          unlock={(provider) =>
            askLocked(provider, (decision) => {
              let empty = false;
              updateCart(
                (current) => {
                  const next = reconcileStore(current, provider, decision);
                  empty = !next.length;
                  return next;
                },
                decision === "unsure" ? [] : [provider],
              );
              // Nothing is left to ask about: as with an empty cart.
              if (!empty) return;
              setSwitchTo(undefined);
              whenSaved(switchTo, () => applyArea(switchTo));
            })
          }
          close={() => {
            setPendingStore(undefined);
            setSwitchTo(undefined);
          }}
          reduced={reduced}
          confirm={() => {
            whenSaved(switchTo, () => {
              changeArea(switchTo);
              if (switchTo.locality) syncStores(pendingStore, switchTo, true);
            });
            setPendingStore(undefined);
            setSwitchTo(undefined);
          }}
        />
      )}
      {picker && !manual && (
        <MapPicker
          area={area}
          reduced={reduced}
          select={selectArea}
          manual={() => setManual(true)}
          close={() => {
            setPendingQuery(undefined);
            setPendingStore(undefined);
            setPicker(false);
          }}
        />
      )}
      {picker && manual && (
        <Locations
          area={area}
          unread={unread === "area"}
          forget={() => {
            const forgetSaved = (showStores: boolean) =>
              void savePin(undefined).then((removed) => {
                if (!removed)
                  return Alert.alert(
                    "Couldn’t delete saved location",
                    "Try again after unlocking your device.",
                  );
                resetArea();
                setPendingQuery(undefined);
                setPendingStore(undefined);
                setManual(false);
                setPicker(false);
                setArea(cartPin ? { pin: cartPin } : undefined);
                if (showStores) setStoresOpen(true);
              });
            Alert.alert(
              "Forget saved location?",
              "This removes your delivery details from thriftto and disconnects your stores. You may still be signed in to them on this phone, and they may remember your address. The PIN on items in your cart stays.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Forget",
                  style: "destructive",
                  onPress: () => forgetSaved(false),
                },
                {
                  text: "Forget and show stores",
                  style: "destructive",
                  onPress: () => forgetSaved(true),
                },
              ],
            );
          }}
          close={() => {
            setManual(false);
            setPendingQuery(undefined);
            setPendingStore(undefined);
            setPicker(false);
          }}
          reduced={reduced}
          select={selectArea}
        />
      )}
    </SafeAreaView>
  );
}

export default function App() {
  const watch = useRef<PlaceWatch>(undefined);
  return (
    <SafeAreaProvider>
      <PlaceWatchContext value={watch}>
        {tabbed ? (
          <Tabs grocery={(tab) => <Compare watch={watch} tab={tab} />} />
        ) : (
          <Compare watch={watch} />
        )}
      </PlaceWatchContext>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  disclosure: { ...type.body, color: c.ivory },
  gridRow: { gap: space.m, marginBottom: space.xl },
  root: { flex: 1, backgroundColor: c.ink },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  content: {
    paddingHorizontal: space.m,
    paddingTop: space.s,
    paddingBottom: space.xl,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
  },
  top: {
    paddingHorizontal: space.m,
    paddingTop: space.xs,
    paddingBottom: space.m,
    gap: space.m,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
    backgroundColor: c.ink,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s,
  },
  picker: {
    flexShrink: 1,
    minWidth: 0,
    alignItems: "flex-start",
    flexDirection: "column",
    gap: 0,
  },
  pinRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  round: {
    width: 44,
    height: 44,
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  city: { ...type.caption, color: c.muted },
  pin: { ...type.title, color: c.ivory, ...numerals },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    minHeight: 44,
    paddingLeft: space.m,
    paddingRight: space.xs,
    borderRadius: radius.m,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  focus: { borderColor: c.outline },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    fontSize: type.body.fontSize,
    color: c.ivory,
    textAlignVertical: "center",
    paddingVertical: 0,
  },
  clear: { minWidth: 32, minHeight: 32, borderRadius: 16 },
  submit: {
    minWidth: 32,
    minHeight: 32,
    borderRadius: 16,
    backgroundColor: c.ivory,
  },
  label: { fontSize: 13, marginTop: 10, color: c.muted, alignSelf: "center" },
  ghost: { alignSelf: "center", marginTop: 4 },
  cartBar: {
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  cart: {
    gap: space.m,
    minHeight: 52,
    borderRadius: radius.m,
    backgroundColor: c.green,
  },
  notice: {
    color: c.warning,
    fontSize: 16,
    fontWeight: "600",
    padding: 16,
    marginTop: 16,
    backgroundColor: c.surface,
    borderRadius: design.action,
  },
  locate: {
    gap: 8,
    marginVertical: 8,
    backgroundColor: c.ink,
    paddingHorizontal: 12,
    minHeight: 52,
  },
  action: { color: c.mint, fontWeight: "600", fontSize: 16, flexShrink: 1 },
  usePin: {
    backgroundColor: c.mint,
    borderRadius: design.action,
    paddingHorizontal: 14,
    minHeight: 52,
  },
  pinLabel: { ...design.buttonText, color: c.ink },
  cartText: { ...type.title, color: c.onGreen, ...numerals },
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
  secondary: {
    color: c.muted,
    fontSize: 15,
    lineHeight: 22,
    marginTop: 4,
    flexShrink: 1,
  },
});
