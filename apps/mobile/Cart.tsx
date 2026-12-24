import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Alert,
  type AlertButton,
  Linking,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { feeNote, startRecheck } from "./basket";
import {
  PROVIDERS,
  type Provider,
  type ReviewItem,
  STORES,
  TOKEN_KEY,
} from "./capture";
import {
  type AddResult,
  byHand,
  CART_KEY,
  type CartItem,
  CHECKOUT_PAGES,
  cleanCartImage,
  clearStore,
  type Decision,
  keepMarks,
  MARKS_KEY,
  type Marks,
  maybeOrdered,
  needsReview,
  type Outcome,
  openStore,
  PIN_KEY,
  paise,
  parseCart,
  parseMarks,
  readWhole,
  reconcileStore,
  restoredPin,
  savedCart,
  setPinned,
  setQuantity,
  startCheckout,
  UNREADABLE_CART_KEY,
  untouched,
  updatePrice,
} from "./cart";
import type { TestAdd } from "./dev-e2e";
import { type Area, restoreArea } from "./location";
import { ProductImage } from "./ProductImage";
import { price } from "./products";
import { quoteAge, support } from "./quotes";
import {
  HiddenPages,
  instamartBusy,
  type ListingAdd,
  type Visible,
} from "./Stores";
import { PinConfirmation } from "./SwitchPin";
import {
  ATTENTION_TEXT,
  fitting,
  INSTAMART_BUSY,
  type Job,
  onFirstPage,
  PRODUCTION_PARALLEL,
  replied,
  type Stops,
  type StoreResult,
  setupPage,
  stoppedSince,
  walled,
} from "./search";
import { accountPages } from "./session";
import {
  anotherPlace,
  answeredAll,
  basketAdvice,
  cartSummary,
  currentPrice,
  feesKnown,
  type Hear,
  leftOut,
  NO_PRICE,
  nextOrder,
  notInTotal,
  type OrderSession,
  RECHECK_LIMIT,
  type RecheckJob,
  recheckQueue,
  refreshPrices,
  relevance,
  totalNote,
} from "./shopping";
import { numerals, radius, space, type } from "./tokens";
import {
  Button,
  palette as c,
  Icon,
  Sheet,
  Skeleton,
  StoreMark,
  useQuoteTime,
} from "./ui";
import { type Ask, useExplanation } from "./useAssistant";

const TOTAL = {
  short: "Subtotal",
  read: "Total with store fees",
  estimated: "Estimated total",
  unknown: "Incomplete total",
};
/** "From" only where it is a floor: an estimate may be too high as well as too low. */
const fromPrice = (paise: number, state: keyof typeof TOTAL) =>
  `${state === "unknown" ? "From " : ""}${price(paise)}`;

function persistCart(items: CartItem[]) {
  return AsyncStorage.setItem(CART_KEY, savedCart(items)).then(
    () => true,
    () => false,
  );
}

const protectedArea = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const INSTALLED_KEY = "thriftto.installed";
const ERASE_KEY = "thriftto.eraseEarlierInstall";

// iOS keeps the Keychain when the app is deleted, but not AsyncStorage: with no
// mark and no key of ours there, what the Keychain holds is from before.
async function forgetEarlierInstall() {
  const keys = await AsyncStorage.getAllKeys();
  if (keys.includes(INSTALLED_KEY)) return;
  if (
    keys.includes(ERASE_KEY) ||
    !keys.some((k) => k.startsWith("thriftto.") || k === "swiftto:saved")
  ) {
    // Keys written after a failed delete must not pass for an update.
    await AsyncStorage.setItem(ERASE_KEY, "1").catch(() => {});
    await SecureStore.deleteItemAsync(PIN_KEY);
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  }
  await AsyncStorage.setItem(INSTALLED_KEY, "1").catch(() => {});
}

// A newly saved address has replaced the old one: a pending erase would take it.
async function keepSavedArea() {
  await AsyncStorage.setItem(INSTALLED_KEY, "1").catch(() => {});
  await AsyncStorage.removeItem(ERASE_KEY).catch(() => {});
  await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
  // An old address outside the secure storage that was broken.
  await AsyncStorage.removeItem(PIN_KEY).catch(() => {});
}

async function readArea() {
  await forgetEarlierInstall();
  const secure = await SecureStore.getItemAsync(PIN_KEY);
  const legacy = await AsyncStorage.getItem(PIN_KEY).catch((error) => {
    if (secure === null) throw error;
    return null;
  });
  const saved = secure ?? legacy;
  const area = restoreArea(saved);
  if (saved && !area) throw new Error("The saved address is broken");
  if (legacy !== null) {
    if (!secure && area)
      await SecureStore.setItemAsync(PIN_KEY, legacy, protectedArea);
    await AsyncStorage.removeItem(PIN_KEY).catch(() => {});
  }
  return area ?? null;
}

/** Tries once more. Undefined means it couldn't be read, null that nothing is saved. */
function readTwice<T>(read: () => Promise<T>) {
  return read()
    .catch(read)
    .catch(() => undefined);
}

export function useCart() {
  const [ready, setReady] = useState(false);
  const [savedArea, setSavedArea] = useState<Area>();
  const [cart, setCart] = useState<CartItem[]>([]);
  const latest = useRef(cart);
  const marks = useRef<Marks>({});
  /** The marks as they were last saved. */
  const marksKept = useRef("{}");
  const writes = useRef(Promise.resolve(true));
  /** What still can't be read. Without the cart, its PIN isn't known, so the address waits too. */
  const [unread, setUnread] = useState<"cart" | "area">();
  const [cartBroken, setCartBroken] = useState(false);
  /** Reading the cart again, on request, failed too. */
  const [cartStuck, setCartStuck] = useState(false);
  /** Changes made before the saved cart was read. */
  const held = useRef<Parameters<typeof update>[] | undefined>([]);
  /** False when the saved cart couldn't be read, or not kept where a write would lose it. */
  async function openCart(
    raw: string | null | undefined,
    savedMarks: string | null | undefined,
  ) {
    if (!held.current) return true;
    if (raw === undefined || savedMarks === undefined) return false;
    const items = parseCart(raw, (clean) => {
      writes.current = writes.current.then(() => persistCart(clean));
    });
    if (raw !== null && !readWhole(raw, items)) {
      try {
        const kept = await AsyncStorage.getItem(UNREADABLE_CART_KEY);
        if (!kept?.includes(raw))
          await AsyncStorage.setItem(
            UNREADABLE_CART_KEY,
            kept ? `${kept}\n${raw}` : raw,
          );
      } catch {
        return false;
      }
      setCartBroken(true);
    }
    // A second tap on "Try again" may have been faster.
    if (!held.current) return true;
    const waiting = held.current;
    held.current = undefined;
    latest.current = items;
    marks.current = parseMarks(savedMarks);
    marksKept.current = JSON.stringify(marks.current);
    setCart(items);
    for (const change of waiting) void update(...change);
    return true;
  }
  async function readSaved() {
    const [raw, savedMarks, area] = await Promise.all([
      held.current ? readTwice(() => AsyncStorage.getItem(CART_KEY)) : null,
      held.current ? readTwice(() => AsyncStorage.getItem(MARKS_KEY)) : null,
      readTwice(readArea),
    ]);
    if (!(await openCart(raw, savedMarks))) {
      setUnread("cart");
      setCartStuck(ready);
    } else if (area === undefined) setUnread("area");
    else {
      const pin = restoredPin(latest.current, area?.pin ?? null);
      if (pin) setSavedArea(area?.pin === pin ? area : { pin });
      setUnread(undefined);
    }
    setReady(true);
  }
  async function startNewCart() {
    // It may have been read while the question was open.
    if (!held.current) return;
    await persistCart([]);
    await readSaved();
  }
  const start = useEffectEvent(readSaved);
  useEffect(() => {
    void start();
  }, []);
  /** `answered`: the stores of which the user has just said what became of their items. */
  function update(
    change: (current: CartItem[]) => CartItem[],
    answered: readonly Provider[] = [],
  ) {
    if (held.current) {
      held.current.push([change, answered]);
      return Promise.resolve(false);
    }
    const changed = change(latest.current);
    if (changed === latest.current) return writes.current;
    const kept = keepMarks(latest.current, changed, marks.current, answered);
    const next = kept.cart.map(cleanCartImage);
    const emptied = latest.current.length > 0 && !next.length;
    latest.current = next;
    marks.current = kept.marks;
    setCart(next);
    writes.current = writes.current.then(async () => {
      const text = JSON.stringify(kept.marks);
      try {
        // Before the cart: should only one be saved, a deleted line comes back with its own.
        if (text !== marksKept.current)
          await AsyncStorage.setItem(MARKS_KEY, text);
        marksKept.current = text;
      } catch {
        return false;
      }
      return persistCart(next);
    });
    if (emptied) {
      // Who empties the cart also means the part of it that couldn't be shown.
      setCartBroken(false);
      writes.current = writes.current.then(
        (saved) =>
          saved &&
          AsyncStorage.removeItem(UNREADABLE_CART_KEY).then(
            () => true,
            () => false,
          ),
      );
    }
    return writes.current;
  }
  function savePin(area: Area | undefined) {
    if (area && !unread) setSavedArea(area);
    writes.current = writes.current.then(() =>
      (area
        ? SecureStore.setItemAsync(
            PIN_KEY,
            JSON.stringify(area),
            protectedArea,
          ).then(keepSavedArea)
        : AsyncStorage.removeItem(PIN_KEY)
            .then(() => SecureStore.deleteItemAsync(PIN_KEY))
            .then(() => setSavedArea(undefined))
      ).then(
        () => {
          // Nothing is left of the address that couldn't be read.
          if (area && unread) setSavedArea(area);
          setUnread((now) => (now === "area" ? undefined : now));
          return true;
        },
        () => false,
      ),
    );
    return writes.current;
  }
  return {
    cart,
    update,
    ready,
    savedArea,
    savePin,
    unread,
    cartBroken,
    cartStuck,
    readSaved,
    startNewCart,
  };
}

function outcomeText(item: CartItem, result: AddResult | undefined) {
  if (!result)
    return byHand(item)
      ? `thriftto can add only 1 of each item at ${STORES[item.provider].name}. Please add your ${item.quantity - item.added} on its page.`
      : `Add this item on ${STORES[item.provider].name}.`;
  switch (result.status) {
    case "progress":
    case "added":
      return result.status === "added" && result.readback
        ? `${result.added} added on ${STORES[item.provider].name}.`
        : "Quantity not confirmed.";
    case "price_changed":
      return `Price changed from ${price(paise(item.priceInr))} to ${price(paise(result.priceInr))}.`;
    case "attention":
      if (item.provider === "instamart" && result.reason === "blocked")
        return `${INSTAMART_BUSY}. Check your cart there before adding again.`;
      if (result.reason === "login")
        return `You'll sign in on ${STORES[item.provider].name} to check out.`;
      if (result.reason === "location")
        return `Set your delivery location on ${STORES[item.provider].name}.`;
      return `Stopped: ${ATTENTION_TEXT[result.reason]}.`;
    case "failed":
      return {
        not_deliverable: `${STORES[item.provider].name}: not deliverable to this location.`,
        another_place: `Not added: ${anotherPlace(item.provider)}.`,
        quantity_limit: `${STORES[item.provider].name}: quantity limit reached.`,
        no_button: "Not added: couldn’t find the Add button.",
        not_confirmed:
          result.observed === undefined
            ? "Quantity not confirmed."
            : result.observed === item.quantity
              ? `Already in your ${STORES[item.provider].name} cart.`
              : `${STORES[item.provider].name} shows ${result.observed}. You chose ${item.quantity}.`,
        price_unreadable:
          "Not added: couldn’t read the price in time. Try again.",
        not_quick: `Not added: ${STORES[item.provider].name} doesn’t show quick delivery for this item now.`,
        two_alike: `Not added by thriftto: ${STORES[item.provider].name} shows more than one of these at ${price(paise(item.priceInr))}, and thriftto can’t tell them apart. Add yours on ${STORES[item.provider].name}.`,
        pick_size: `Not added by thriftto: ${STORES[item.provider].name} asks you to choose the size. Add ${item.pack} on its page.`,
        too_slow: `Not added: ${STORES[item.provider].name} was too slow. Try again.`,
        timed_out: "Quantity not confirmed.",
      }[result.reason];
  }
}

export function checkoutPage(provider: Provider): Visible {
  return { provider, uri: CHECKOUT_PAGES[provider].url, mode: "checkout" };
}

function askUser(
  title: string,
  note: string,
  stay: string,
  answers: [main: AlertButton, other: AlertButton],
) {
  // Android gives the last button the main place, iOS the first.
  if (Platform.OS === "android") answers.reverse();
  Alert.alert(title, note, [{ text: stay, style: "cancel" }, ...answers]);
}

function askOrdered(
  provider: Provider,
  note: string,
  stay: string,
  finished: () => void,
  other: AlertButton,
) {
  askUser(`Did you order on ${STORES[provider].name}?`, note, stay, [
    { text: "Order completed", onPress: finished },
    other,
  ]);
}

let lastAsked = 0;
/** A tap twice brings one question. */
function askedTwice() {
  if (Math.abs(Date.now() - lastAsked) < 1000) return true;
  lastAsked = Date.now();
  return false;
}
/** The way out of a store's lock. It needs no page of the store, only what the user knows. */
export function askLocked(
  provider: Provider,
  resolve: (decision: Decision) => void,
) {
  if (askedTwice()) return;
  const { name } = STORES[provider];
  askOrdered(
    provider,
    `Your cart there is also empty after you pay. If you may have paid, first check your orders on ${name}, or your bank. If you're not sure, keep your items locked, so you don't pay twice.`,
    "Keep locked",
    () => resolve("finished"),
    // Asked apart: an empty cart alone would be true for whoever paid too.
    {
      text: "Not ordered",
      onPress: () =>
        askUser(
          `Are your items still in your ${name} cart?`,
          "If they may be, thriftto won't add them again, so you don't buy them twice.",
          "Keep locked",
          [
            // Where "Not ordered" stood, a second quick tap must hit the careful answer.
            { text: "Not in cart", onPress: () => resolve("empty") },
            { text: "Yes, or not sure", onPress: () => resolve("unsure") },
          ],
        ),
    },
  );
}

export function CartSheet({
  consent,
  listingAdd,
  testAdd,
  ask,
  handoff,
  choosePin,
  offers,
  setOffers,
  orders,
  setOrders,
  cart,
  answered,
  asked,
  moved,
  heard,
  hear,
  asks = {},
  setAsks,
  update,
  connected,
  elsewhere = [],
  unconfirmed,
  amazonGuest = false,
  rechecking = [],
  waking = [],
  reading = [],
  stops = {},
  wake,
  waits,
  working,
  open,
  close,
  reduced,
}: {
  testAdd?: TestAdd | undefined;
  consent?: React.ReactNode;
  listingAdd?: React.RefObject<ListingAdd | undefined>;
  ask: Ask | undefined;
  choosePin: () => void;
  handoff: Provider | undefined;
  orders: OrderSession | undefined;
  offers: readonly ReviewItem[];
  setOffers: (next: ReviewItem[]) => void;
  setOrders: (next: OrderSession | undefined) => void;
  cart: CartItem[];
  answered?: (provider: Provider, outcome?: StoreResult) => void;
  /** Amazon's page said nobody is signed in there. Not known is no guest. */
  amazonGuest?: boolean;
  /** The user's tap is about to load these stores again. */
  asked?: (providers: readonly Provider[]) => void;
  moved?: (provider: Provider) => void;
  /** Which store answered the last search for which item. */
  heard: readonly string[];
  hear: Hear;
  /** By line, as it was then: thriftto pressed nothing there, because only the user can say which one is meant. */
  asks?: Readonly<Record<string, Outcome>>;
  /** Puts the line last, or forgets it. */
  setAsks?: (item: CartItem, result: AddResult | undefined) => void;
  update: ReturnType<typeof useCart>["update"];
  /** Without the stores of `elsewhere`: nothing is searched, planned or bought there. */
  connected: readonly Provider[];
  /** Their page showed another place, so their lines stay but count nowhere. */
  elsewhere?: readonly Provider[];
  unconfirmed: readonly Provider[];
  /** Unconfirmed only until their place is read again, so nothing found there is dropped yet. */
  rechecking?: readonly Provider[];
  /** Not read yet since the app was opened. Nothing is said against them before that failed. */
  waking?: readonly Provider[];
  /** Those of `waking` whose place is being read or set now. A refresh waits for them. */
  reading?: readonly Provider[];
  /** What the stores said that stopped the app. */
  stops?: Stops;
  /** Has the places of all of `waking` read. */
  wake?: () => void;
  /** Whether a refresh waits for those places. */
  waits?: (on: boolean) => void;
  /** Whether the cart has store pages of its own at work. */
  working?: (on: boolean) => void;
  open: (page: Visible) => void;
  close: () => void;
  reduced: boolean;
}) {
  const pin = cart[0]?.pin;
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  const run = useRef<ReturnType<typeof startCheckout>>(undefined);
  const [running, setRunning] = useState<{
    provider: Provider;
    done: number;
    total: number;
  }>();
  const [review, setReview] = useState<{
    provider: Provider;
    outcomes: Outcome[];
  }>();
  const [message, setMessage] = useState("");
  const [changes, setChanges] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const refreshing = !!progress;
  const stopRefresh = useRef<() => void>(undefined);
  const [continuation, setContinuation] = useState<{
    scope: string;
    jobs: RecheckJob[];
  }>();
  const scope = JSON.stringify([pin, connected, cart.map((item) => item.key)]);
  const remaining =
    continuation?.scope === scope ? continuation.jobs : undefined;
  const [opened, setApproval] = useState<
    { refresh: RecheckJob[] } | { provider: Provider }
  >();
  const busy = !!running || refreshing;
  const now = useQuoteTime();
  /** A price read before the app was opened counts once the store's place was read again. */
  const isCurrent = (item: CartItem, at = now) =>
    !waking.includes(item.provider) && currentPrice(item, pin, at);
  /** A refresh that waits for the stores' places. */
  const [waiting, setWaiting] = useState<{
    jobs: RecheckJob[];
    before: Stops;
  }>();
  useEffect(() => {
    waits?.(!!waiting);
    return () => waits?.(false);
  }, [waiting, waits]);
  const counted = cart.filter((item) => !elsewhere.includes(item.provider));
  // A store may turn out to be elsewhere while the question is open: nothing is loaded there, or for its lines.
  const refreshable =
    opened && "refresh" in opened
      ? opened.refresh.filter(
          (job) =>
            !elsewhere.includes(job.provider) &&
            counted.some((item) => job.keys.includes(item.key)),
        )
      : undefined;
  const approval = !refreshable
    ? opened
    : refreshable.length
      ? { refresh: refreshable }
      : undefined;
  const expired = counted.some((item) => !isCurrent(item));
  const unset = PROVIDERS.filter(
    (provider) =>
      !connected.includes(provider) &&
      !elsewhere.includes(provider) &&
      cart.some((item) => item.provider === provider && !isCurrent(item)),
  );
  const oldest = counted
    .map((item) => item.observedAt)
    .sort((a, b) => Date.parse(a ?? "") - Date.parse(b ?? ""))[0];
  const summary = cartSummary(counted);
  const { stores, state, from } = summary;
  const doubtful = unconfirmed.filter((store) => !waking.includes(store));
  const note = totalNote(counted, doubtful);
  const without = notInTotal(cart, elsewhere);
  const { suggestion, stale, plan } =
    busy ||
    orders ||
    review ||
    expired ||
    counted.length < cart.length ||
    // Moved to another store, it could be bought twice.
    cart.some((item) => item.opened)
      ? { suggestion: undefined, stale: [] as string[], plan: undefined }
      : basketAdvice(
          cart,
          offers,
          connected.filter((store) => !waking.includes(store)),
          unconfirmed,
          now,
        );
  const explanation = useExplanation(ask, plan);
  const active = orders?.providers[orders.index];
  const following = orders && nextOrder(orders, cart);
  const orderTitle =
    orders && active
      ? `Order ${orders.index + 1} of ${orders.providers.length}: ${STORES[active].name}`
      : undefined;
  useEffect(() => () => run.current?.cancel(), []);
  /** The cart is shut, perhaps for the store's page: a question it left open unlocks nothing there. */
  const shut = useRef(false);
  useEffect(() => {
    shut.current = false;
    return () => {
      shut.current = true;
    };
  }, []);
  useEffect(() => working?.(busy), [busy, working]);
  useEffect(() => () => working?.(false), [working]);
  // A store was connected or its area confirmed meanwhile, so what this refresh has read may be for another area.
  // Not for a store that shows another place: its own jobs are dropped, and the others go on.
  const areas = PROVIDERS.map((provider) =>
    JSON.stringify([
      connected.includes(provider),
      unconfirmed.includes(provider) && !rechecking.includes(provider),
      cart
        .filter((item) => item.provider === provider)
        .map((item) => item.observedAt),
    ]),
  );
  const areaKey = areas.join();
  const lastAreas = useRef(areas);
  const dropRefresh = useEffectEvent(() => {
    if (!stopRefresh.current) return;
    run.current?.cancel();
    run.current = undefined;
    stopRefresh.current = undefined;
    setProgress(undefined);
    setMessage("A store was just set up. Refresh again.");
  });
  const compareAreas = useEffectEvent(() => {
    const before = lastAreas.current;
    lastAreas.current = areas;
    if (
      PROVIDERS.some(
        (provider, i) =>
          before[i] !== areas[i] && !elsewhere.includes(provider),
      )
    )
      dropRefresh();
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: It runs when one of the stores changes.
  useEffect(() => compareAreas(), [areaKey]);

  /** Its place first: what a store without it shows may be from anywhere. */
  function askRefresh(queue: RecheckJob[]) {
    if (!queue.some((job) => waking.includes(job.provider)))
      return refresh(queue);
    setMessage("");
    wake?.();
    setWaiting({ jobs: queue, before: stops });
  }
  const placesRead = useEffectEvent(() => {
    if (!waiting) return;
    setWaiting(undefined);
    const { jobs, before } = waiting;
    // A store that stopped the app meanwhile isn't loaded for this tap any more.
    const { left, why } = stoppedSince(
      before,
      stops,
      jobs.map((job) => job.provider),
    );
    refresh(
      jobs.filter(
        ({ provider }) =>
          connected.includes(provider) && !left.includes(provider),
      ),
      why,
    );
  });
  const held = !!waiting?.jobs.some((job) => reading.includes(job.provider));
  useEffect(() => {
    if (waiting && !held) placesRead();
  }, [waiting, held]);
  function refresh(queue: RecheckJob[], why = "") {
    if (run.current || !pin) return;
    setMessage(why);
    if (!queue.length) return;
    const batch = queue.slice(0, RECHECK_LIMIT);
    const completed = new Set<string>();
    const partial: ReviewItem[] = [];
    setProgress({ done: 0, total: batch.length });
    working?.(true);
    const starting = onFirstPage(
      batch.map((job) => job.provider),
      (stores) => asked?.(stores),
    );
    const refused = new Set<Provider>();
    const away = new Set<Provider>();
    function finish(read: ReviewItem[], rest: RecheckJob[]) {
      const items = read.filter((item) => !away.has(item.provider));
      const pending = rest.filter((job) => !away.has(job.provider));
      run.current = undefined;
      stopRefresh.current = undefined;
      setProgress(undefined);
      setContinuation(pending.length ? { scope, jobs: pending } : undefined);
      const result = refreshPrices(cart, offers, items, new Date());
      const checked = new Set(
        batch
          .filter((job) => !pending.includes(job))
          .flatMap((job) =>
            job.keys.filter((key) => key.startsWith(`${job.provider}:`)),
          ),
      );
      const missed = cart.filter(
        (item, i) => checked.has(item.key) && result.next[i] === item,
      );
      setMessage(
        [
          why,
          result.unavailable.length
            ? `Out of stock: ${result.unavailable.join(", ")}.`
            : "",
          missed.length
            ? `Couldn’t confirm at ${pin}: ${missed.map((item) => `${item.label} on ${STORES[item.provider].name}`).join(", ")}.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      if (items.length) setOffers(result.offers);
      if (result.next.some((item, i) => item !== cart[i]))
        // A line that changed meanwhile, as those of a store at another place do, stays as it is now.
        update((current) =>
          current.map((line) => result.next[cart.indexOf(line)] ?? line),
        );
    }
    stopRefresh.current = () => {
      run.current?.cancel();
      finish(
        partial,
        queue.filter(
          (job) => !completed.has(job.id) && !refused.has(job.provider),
        ),
      );
    };
    run.current = startRecheck({
      parallel: PRODUCTION_PARALLEL,
      pin,
      cart,
      connected,
      jobs: batch,
      mount: (active) => {
        starting(active);
        setJobs(active);
      },
      moved: (job) => moved?.(job.provider),
      away: (job) => away.add(job.provider),
      update: (job, result) => {
        completed.add(job.id);
        if (walled(result)) refused.add(job.provider);
        answered?.(job.provider, result);
        const keys = batch.find(({ id }) => id === job.id)?.keys;
        for (const item of cart)
          if (keys?.includes(item.key))
            hear(
              item,
              replied(fitting(result, relevance(item.label)))
                ? [job.provider]
                : [],
              [job.provider],
            );
        if (result.status === "found") partial.push(...result.items);
        setProgress({ done: completed.size, total: batch.length });
      },
      done: (items) =>
        finish(
          items,
          queue.slice(batch.length).filter((job) => !refused.has(job.provider)),
        ),
    });
  }

  const runTest = useEffectEvent((step: TestAdd) => {
    checkout(step.provider, step);
  });
  useEffect(() => {
    if (typeof __DEV__ !== "undefined" && __DEV__ && testAdd) runTest(testAdd);
  }, [testAdd]);

  function checkout(provider: Provider, step?: TestAdd) {
    if (!pin || cart.some((item) => item.pin !== pin)) {
      if (step)
        return step.reply(
          "Confirm one PIN for all items before checkout.",
          "blocked",
        );
      setMessage("Confirm one PIN for all items before checkout.");
      return;
    }
    if (run.current) return;
    setMessage("");
    if (!connected.includes(provider)) {
      const why = elsewhere.includes(provider)
        ? `${anotherPlace(provider)}.`
        : `Connect ${STORES[provider].name} first.`;
      if (step) return step.reply(why, "blocked");
      setMessage(why);
      return;
    }
    const pending = cart.filter(
      (entry) =>
        entry.provider === provider &&
        !maybeOrdered(entry) &&
        (!step || (step.key === entry.key && entry.quantity === 1)),
    );
    if (!pending.length)
      return step
        ? step.reply("Quantity not confirmed.", "blocked")
        : proceed(provider);
    if (provider === "instamart" && instamartBusy()) {
      setMessage(INSTAMART_BUSY);
      step?.reply(INSTAMART_BUSY, "blocked");
      return;
    }
    const fresh = pending.filter((item) => isCurrent(item, new Date()));
    // With only such lines left, the one looked at longest ago.
    const first =
      fresh.find((item) => !byHand(item) && !asks[item.key]) ??
      Object.keys(asks)
        .map((key) => fresh.find((item) => item.key === key))
        .find(Boolean) ??
      fresh[0];
    if (!first) {
      step?.reply("Refresh a price before adding this item.", "blocked");
      setMessage("Refresh a price before adding this item.");
      return;
    }
    // It would hide what the row says, should this add be stopped.
    setReview(undefined);
    setRunning({ provider, done: 0, total: 1 });
    working?.(true);
    let mounting: Job | undefined;
    let release: (() => void) | undefined;
    let reservation: CartItem | undefined;
    run.current = startCheckout({
      provider,
      offers,
      cart: [first],
      connected,
      mount: (active) => {
        release?.();
        release = undefined;
        const job = active[0];
        mounting = job;
        setJobs([]);
        if (!job) return;
        let reserved = false;
        void update((current) =>
          current.map((entry) => {
            if (entry !== first) return entry;
            reserved = true;
            reservation = { ...entry, uncertain: true };
            return reservation;
          }),
        ).then((saved) => {
          if (mounting !== job) return;
          if (reserved && saved) {
            const report = run.current?.event;
            if (report) release = listingAdd?.current?.(job, report);
            if (!release) {
              asked?.([provider]);
              setJobs(active);
            }
          } else {
            run.current?.cancel();
            run.current = undefined;
            setRunning(undefined);
            const error =
              "Stopped before adding: couldn’t save cart progress. Check the store.";
            setMessage(error);
            step?.reply(error, "blocked");
          }
        });
      },
      update: (_, result) => {
        // A timeout or a page that didn't load is no answer, so it leaves an old refusal alone.
        if (result.status === "attention") {
          if (result.reason !== "error") answered?.(provider, result);
        } else if (result.status !== "failed" || result.observed !== undefined)
          answered?.(provider);
        if (result.status !== "progress")
          setRunning((state) => state && { ...state, done: state.done + 1 });
      },
      done: (outcomes) => {
        const result = outcomes[0]?.result;
        const free = untouched(result);
        if (
          reservation &&
          (free ||
            (result?.status === "added" &&
              result.readback &&
              result.added === first.quantity - first.added))
        ) {
          void update((current) =>
            current.map((entry) => {
              // By key: a late area confirmation replaces the line while the store takes the add.
              if (entry.key !== first.key || !entry.uncertain) return entry;
              const { uncertain: _, ...line } = entry;
              return free ? line : { ...line, added: entry.quantity };
            }),
          );
        }
        const asking =
          result?.status === "failed" &&
          ["pick_size", "two_alike"].includes(result.reason);
        setAsks?.(
          first,
          asking ? result : free ? asks[first.key]?.result : undefined,
        );
        run.current = undefined;
        setRunning(undefined);
        // It may end at once, and then `busy` never changed.
        working?.(false);
        step?.reply(
          outcomeText(first, result),
          result?.status === "added" && !result.readback
            ? "uncertain"
            : (result?.status ?? "uncertain"),
          result && "reason" in result ? result.reason : undefined,
        );
        setReview({
          provider,
          outcomes: [
            ...outcomes,
            ...pending
              .filter((item) => item !== first)
              .map((item) => ({ item, result: asks[item.key]?.result })),
          ],
        });
      },
    });
  }

  function proceed(provider: Provider) {
    // Saved first: the phone may end the app while the user pays.
    void update((current) => openStore(current, provider)).then((saved) => {
      if (!saved)
        return setMessage(
          "Couldn’t save your cart, so checkout wasn’t opened. Try again.",
        );
      setReview(undefined);
      open({
        ...checkoutPage(provider),
        ...(orderTitle ? { orderTitle } : {}),
      });
    });
  }

  function finish(provider: Provider) {
    update(
      (current) => reconcileStore(current, provider, "finished"),
      [provider],
    );
    if (orders) {
      setMessage("");
      setOrders(following);
    }
  }

  function unlock(provider: Provider) {
    askLocked(provider, (decision) => {
      if (shut.current) return;
      setReview(undefined);
      if (decision === "finished") return finish(provider);
      void update(
        (current) => reconcileStore(current, provider, decision),
        decision === "unsure" ? [] : [provider],
      );
    });
  }

  function askCheckout(provider: Provider) {
    const items = cart.filter((item) => item.provider === provider);
    const next = () => {
      if (items.every(maybeOrdered)) return proceed(provider);
      if (provider !== "amazon-now" || !amazonGuest)
        return setApproval({ provider });
      if (askedTwice()) return;
      Alert.alert(
        "Sign in at Amazon first",
        "Amazon opens your cart only after you sign in, so thriftto hasn’t added anything yet. Sign in on Amazon’s page, close it, then check out from your cart here.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Open Amazon",
            onPress: () =>
              open({
                provider,
                uri: accountPages[provider] ?? STORES[provider].start,
                mode: "session",
              }),
          },
        ],
      );
    };
    if (!items.some((item) => item.opened)) return next();
    const { name } = STORES[provider];
    askOrdered(
      provider,
      `If you may have paid, first check your orders on ${name}, or your bank. What you added there may still be in its cart, so thriftto won't add it again.`,
      "Cancel",
      () => finish(provider),
      { text: "Not ordered", onPress: next },
    );
  }

  const blocked = review?.outcomes.find(
    ({ result }) => result?.status === "attention",
  )?.result;

  if (consent) return consent;
  if (approval && pin)
    return (
      <Sheet
        title={"refresh" in approval ? "Refresh cart prices" : "Review cart"}
        closeLabel="Back to cart"
        close={() => setApproval(undefined)}
        reduced={reduced}
      >
        <PinConfirmation
          pin={pin}
          connected={"refresh" in approval ? connected : [approval.provider]}
          action={
            "refresh" in approval
              ? `Refresh prices (${Math.min(approval.refresh.length, RECHECK_LIMIT)} of ${approval.refresh.length} searches)`
              : `Review on ${STORES[approval.provider].name}`
          }
          onConfirm={() => {
            setApproval(undefined);
            if ("refresh" in approval) askRefresh(approval.refresh);
            else checkout(approval.provider);
          }}
        />
      </Sheet>
    );

  return (
    <Sheet
      title={
        review
          ? `Before ${STORES[review.provider].name}`
          : (orderTitle ?? "Your cart")
      }
      closeLabel="Close cart"
      close={() => {
        if (stopRefresh.current) stopRefresh.current();
        else run.current?.cancel();
        close();
      }}
      reduced={reduced}
      background={<HiddenPages jobs={jobs} report={run.current?.event} />}
    >
      {cart.length > 0 && (
        <View style={s.location}>
          <Icon name="pin" color={c.ivory} />
          <View style={s.grow}>
            <Text style={s.name}>
              {pin ? `Delivery PIN ${pin}` : "Confirm your delivery PIN"}
            </Text>
            <Text style={s.note}>Use this PIN on every store</Text>
          </View>
          {!busy && !review && (
            <Button
              accessibilityLabel="Choose delivery PIN"
              onPress={choosePin}
            >
              <Text style={s.action}>{pin ? "Change" : "Set PIN"}</Text>
            </Button>
          )}
        </View>
      )}
      {handoff &&
        cart.some((item) => item.provider === handoff) &&
        !review &&
        !running && (
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.name}>
              If you ordered on {STORES[handoff].name}, on delivery
            </Text>
            <Text style={s.note}>
              • Check item count, variants and seals.{"\n"}• Read expiry and
              best-before dates.{"\n"}• Compare printed MRP with what you paid.
              {"\n"}• Report missing or damaged items to the store.
            </Text>
            <Button
              accessibilityLabel={`Open ${STORES[handoff].name} help`}
              style={s.apply}
              onPress={() =>
                void Linking.openURL(support[handoff]).catch(() =>
                  setMessage(
                    "Couldn’t open help. Use the store’s Help section.",
                  ),
                )
              }
            >
              <Text style={s.action}>Open {STORES[handoff].name} help</Text>
              <Icon name="arrow" color={c.green} />
            </Button>
          </View>
        )}
      {message ? (
        <Text accessibilityRole="alert" style={s.warn}>
          {message}
        </Text>
      ) : null}
      {running && (
        <View accessibilityLiveRegion="polite" style={s.card}>
          <Text style={s.name}>
            Adding to your {STORES[running.provider].name} cart…{" "}
            {Math.min(running.done + 1, running.total)} of {running.total}
          </Text>
          {running.provider === "instamart" && (
            <Text style={s.note}>
              Its page can take up to two minutes to load.
            </Text>
          )}
          <Skeleton />
          <Button
            accessibilityLabel="Stop adding items"
            onPress={() => {
              run.current?.cancel();
              run.current = undefined;
              setRunning(undefined);
            }}
            style={s.left}
          >
            <Text style={s.action}>Stop</Text>
          </Button>
        </View>
      )}
      {review && (
        <View style={s.card}>
          {review.outcomes.map(({ item, result }) => (
            <View key={item.key} style={s.outcome}>
              <Text style={s.name}>
                {item.label} · {item.pack} × {item.quantity}
              </Text>
              <Text style={[s.note, result?.status !== "added" && s.warn]}>
                {outcomeText(item, result)}
              </Text>
              {result?.status === "price_changed" && (
                <Button
                  accessibilityLabel={`Use the new price for ${item.label}`}
                  onPress={() =>
                    update((current) =>
                      updatePrice(current, item.key, result.priceInr),
                    )
                  }
                  style={s.left}
                >
                  <Text style={s.action}>Use the new price</Text>
                </Button>
              )}
            </View>
          ))}
          {blocked?.status === "attention" && (
            <Button
              accessibilityLabel={`Open ${STORES[review.provider].name} to fix`}
              onPress={() => {
                const target = review.provider;
                setReview(undefined);
                open({ provider: target, uri: blocked.url, mode: "fix" });
              }}
              style={s.left}
            >
              <Text style={s.action}>
                Open {STORES[review.provider].name} to fix
              </Text>
            </Button>
          )}
          {!elsewhere.includes(review.provider) && (
            <Button
              accessibilityLabel={`Continue to ${STORES[review.provider].name}`}
              onPress={() => proceed(review.provider)}
              style={s.primary}
            >
              <Text style={s.primaryLabel}>
                Continue to {STORES[review.provider].name}
              </Text>
            </Button>
          )}
          <Button
            accessibilityLabel="Edit cart"
            onPress={() => setReview(undefined)}
            style={s.left}
          >
            <Text style={s.action}>Edit cart</Text>
          </Button>
        </View>
      )}
      {pin && counted.length > 0 && !running && (
        <View style={s.fresh}>
          <Text
            accessibilityLiveRegion="polite"
            style={[
              s.note,
              s.beside,
              (expired || stale.length > 0) && s.warnText,
            ]}
          >
            {progress
              ? `Checked ${progress.done} of ${progress.total} searches`
              : waiting
                ? "Checking your area…"
                : remaining
                  ? `${new Set(remaining.flatMap((job) => job.keys)).size} more not refreshed`
                  : expired
                    ? "Some prices need refreshing"
                    : stale.length
                      ? "Some store prices expired"
                      : oldest
                        ? quoteAge(oldest, now).label.replace(
                            /^Seen/,
                            "Prices seen",
                          )
                        : ""}
          </Text>
          {refreshing || waiting ? (
            <Button
              accessibilityLabel="Stop refreshing prices"
              onPress={() =>
                waiting ? setWaiting(undefined) : stopRefresh.current?.()
              }
              style={s.left}
            >
              <Text style={s.action}>Stop</Text>
            </Button>
          ) : (
            connected.length > 0 &&
            (!orders || expired || remaining) &&
            (!review || expired || remaining) && (
              <Button
                accessibilityLabel={
                  remaining
                    ? "Continue refreshing cart prices"
                    : "Refresh cart prices"
                }
                disabled={busy}
                onPress={() => {
                  setReview(undefined);
                  setApproval({
                    refresh:
                      remaining ?? recheckQueue(counted, connected, new Date()),
                  });
                }}
                style={s.left}
              >
                <Text style={s.action}>
                  {remaining ? "Continue" : "Refresh"}
                </Text>
              </Button>
            )
          )}
        </View>
      )}
      {!busy &&
        !review &&
        unset.map((provider) => (
          <Button
            key={provider}
            accessibilityLabel={`Connect ${STORES[provider].name} to refresh its prices.`}
            onPress={() => open(setupPage(provider, "address"))}
            style={s.left}
          >
            <Text style={s.action}>
              Connect {STORES[provider].name} to refresh its prices.
            </Text>
          </Button>
        ))}
      {!cart.length && (
        <View style={s.card}>
          <Icon name="bag" size={32} color={c.green} />
          <Text accessibilityRole="header" style={s.store}>
            Your cart is empty
          </Text>
          <Text style={s.note}>Add items from your search results.</Text>
        </View>
      )}
      {pin && !review && !running && !orders && counted.length > 0 && (
        <View style={s.panel}>
          <View accessible={!!without} style={s.sum}>
            <View style={s.summary}>
              <Text style={s.name}>
                {expired
                  ? "Refresh stale prices"
                  : TOTAL[summary.short ? "short" : state]}
              </Text>
              <Text style={s.amount}>
                {expired ? "—" : fromPrice(from, state)}
              </Text>
            </View>
            {without && <Text style={s.note}>{without}</Text>}
          </View>
          {!expired && <Text style={s.note}>{feesKnown(summary)}</Text>}
          {!expired && note && <Text style={s.note}>{note}</Text>}
          <Text style={s.fine}>
            {feeNote(stores.flatMap(({ lines }) => Object.values(lines)))}
          </Text>
        </View>
      )}
      {pin &&
        !review &&
        !running &&
        !orders &&
        cart.length > 0 &&
        !counted.length && (
          <View style={s.panel}>
            <Text style={s.name}>No total yet</Text>
            <Text style={s.note}>None of these prices are for your area.</Text>
          </View>
        )}
      {pin && plan?.split && (
        <View style={s.auto}>
          <Text accessibilityRole="header" style={s.save}>
            {(suggestion && !busy
              ? suggestion.difference
              : (plan.pinned ?? plan.lowest)) ?? "Your plan"}
          </Text>
          {!!plan.left.length && (
            <Text style={s.note}>
              {leftOut(plan.left, answeredAll(heard, cart))}
            </Text>
          )}
          <Text style={s.note}>
            {plan.single
              ? `All from ${STORES[plan.single.provider].name}: ${price(plan.single.totalPaise)}${plan.single.feeState === "read" ? "" : " · estimated"}`
              : "No single store to compare with"}
          </Text>
          <View style={s.summary}>
            <Text style={s.splitName}>
              {plan.split.orders.length}{" "}
              {plan.split.orders.length === 1 ? "order" : "orders"}
              {plan.split.orders.some((o) => o.feeState !== "read") &&
                " · estimated"}
            </Text>
            <Text style={s.splitTotal}>{price(plan.split.totalPaise)}</Text>
          </View>
          <View style={s.split}>
            {plan.split.orders.map((order) => (
              <View
                key={order.provider}
                accessible
                accessibilityLabel={`${STORES[order.provider].name}: items ${price(order.itemsPaise)}, ${order.feesPaise === null ? "fees unknown" : `${order.feeState === "read" ? "" : "estimated "}fees ${price(order.feesPaise)}`}`}
                style={[s.summary, s.middle]}
              >
                <StoreMark small provider={order.provider} />
                <Text style={[s.splitName, s.beside]}>
                  {STORES[order.provider].name}
                </Text>
                <Text style={[s.note, s.figures]}>
                  {price(order.itemsPaise)} +{" "}
                  {order.feesPaise === null
                    ? "fees unknown"
                    : `${price(order.feesPaise)} fees`}
                </Text>
              </View>
            ))}
          </View>
          {plan.split.orders.map(
            ({ provider, minimumNote }) =>
              minimumNote && (
                <Text key={provider} style={s.note}>
                  {minimumNote}
                </Text>
              ),
          )}
          {explanation.value ? (
            <Text style={s.explanation}>{explanation.value}</Text>
          ) : (
            explanation.enabled && (
              <Button
                accessibilityLabel="Ask thriftto to explain this plan"
                disabled={explanation.busy}
                onPress={explanation.start}
                style={s.left}
              >
                <Text style={s.action}>
                  {explanation.busy
                    ? "Explaining…"
                    : "Ask thriftto to explain this plan"}
                </Text>
              </Button>
            )
          )}
          {plan.nudges.map((nudge) => (
            <Text key={nudge} style={s.nudge}>
              {nudge}
            </Text>
          ))}
          {suggestion && !busy && (
            <>
              <Button
                accessibilityLabel={`See changes, ${suggestion.moves.length}`}
                accessibilityState={{ expanded: changes }}
                onPress={() => setChanges(!changes)}
                style={[s.left, s.toggle]}
              >
                <Text style={s.action}>
                  See changes ({suggestion.moves.length})
                </Text>
                <Icon
                  name={changes ? "up" : "down"}
                  size={16}
                  color={c.green}
                />
              </Button>
              {changes && (
                <View style={s.split}>
                  {suggestion.moves.map((move) => (
                    <Text key={move.key} style={s.note}>
                      {move.label} {move.pack} ×{move.quantity}:{" "}
                      {STORES[move.from].name} → {STORES[move.to].name}
                    </Text>
                  ))}
                </View>
              )}
              <Button
                accessibilityLabel={`Apply suggestion. ${suggestion.description}`}
                style={s.primary}
                onPress={() => {
                  const { suggestion: fresh } = basketAdvice(
                    cart,
                    offers,
                    connected,
                    unconfirmed,
                    new Date(),
                  );
                  if (!fresh || fresh.description !== suggestion.description) {
                    setMessage(
                      "Prices expired. Search again for current offers.",
                    );
                    return;
                  }
                  update((current) =>
                    current === cart ? fresh.next : current,
                  );
                  setChanges(false);
                  setMessage("");
                }}
              >
                <Text style={s.primaryLabel}>Apply changes</Text>
              </Button>
            </>
          )}
        </View>
      )}
      {pin && !review && !busy && stores.length > 1 && !orders && (
        <Button
          accessibilityLabel={`Review ${stores.length} orders one at a time`}
          style={[s.primary, !!suggestion && s.secondary]}
          onPress={() => {
            setMessage("");
            setOrders({
              providers: stores.map((store) => store.provider),
              index: 0,
            });
          }}
        >
          <Text style={[s.primaryLabel, !!suggestion && s.secondaryLabel]}>
            Review {stores.length} orders
          </Text>
          <Icon name="arrow" color={suggestion ? c.green : c.onGreen} />
        </Button>
      )}
      {orders && active && !review && (
        <View style={s.card}>
          <View style={s.storeRow}>
            {orders.providers.map((provider, index) => (
              <View
                key={provider}
                style={[s.progress, index <= orders.index && s.filled]}
              />
            ))}
          </View>
          <Text style={s.note}>
            You pay on each store. thriftto never pays.
          </Text>
          <Button
            disabled={!!running}
            accessibilityLabel="Return to all stores"
            style={s.left}
            onPress={() => {
              setOrders(undefined);
              setMessage("");
            }}
          >
            <Text style={s.action}>Back to all stores</Text>
          </Button>
        </View>
      )}
      {cartSummary(cart)
        .stores.filter((store) => !active || active === store.provider)
        .map((store) => {
          const { provider, items, subtotalPaise, lines, threshold } = store;
          const read = Object.values(lines).find((fee) => fee.state === "read");
          const name = STORES[provider].name;
          const out = elsewhere.includes(provider);
          const pending = items.filter((item) => !needsReview(item));
          const locked = !pending.length;
          const ready = pending.some((item) => isCurrent(item));
          const outdated = items.some((item) => !isCurrent(item));
          const solo = (stores.length === 1 || !!orders) && !suggestion;
          const progress = threshold
            ? Math.min(100, Math.floor((subtotalPaise * 100) / threshold))
            : 0;
          return (
            <View key={provider} style={s.card}>
              <View style={s.storeRow}>
                <StoreMark provider={provider} />
                <Text accessibilityRole="header" style={s.store}>
                  {name}
                </Text>
              </View>
              {out && (
                <>
                  <View
                    accessible
                    accessibilityLabel={`${name}, not in the total. ${anotherPlace(provider)}.`}
                  >
                    <Text style={[s.action, s.warnText]}>Not in the total</Text>
                    <Text style={s.note}>{anotherPlace(provider)}</Text>
                  </View>
                  <Button
                    accessibilityLabel={`Change it in ${name}`}
                    onPress={() => open(setupPage(provider, "address"))}
                    style={s.left}
                  >
                    <Text style={s.action}>Change it in {name}</Text>
                  </Button>
                </>
              )}
              {items.map((item) => (
                <View key={item.key} style={s.item}>
                  <ProductImage provider={item.provider} uri={item.imageUrl} />
                  <View style={s.grow}>
                    <Text numberOfLines={2} style={s.itemName}>
                      {item.label}
                    </Text>
                    <Text
                      style={[s.note, !out && !isCurrent(item) && s.warnText]}
                    >
                      {item.pack} ·{" "}
                      {out
                        ? NO_PRICE
                        : item.observedAt && !waking.includes(provider)
                          ? price(paise(item.priceInr))
                          : "Not confirmed"}
                    </Text>
                    <Button
                      accessibilityLabel={
                        item.pinned
                          ? `${item.label}, ${item.pack}, pinned to ${name}. Switch to auto-adjust`
                          : `${item.label}, ${item.pack}, auto-adjust. Pin to ${name}`
                      }
                      accessibilityRole="switch"
                      accessibilityState={{ checked: !!item.pinned }}
                      disabled={busy || needsReview(item)}
                      onPress={() =>
                        update((current) =>
                          setPinned(current, item.key, !item.pinned),
                        )
                      }
                      style={[s.chip, item.pinned && s.chipPinned]}
                    >
                      <Text style={s.chipLabel}>
                        {item.pinned ? `Pinned · ${name}` : "Auto"}
                      </Text>
                    </Button>
                  </View>
                  <View style={s.stepper}>
                    <Button
                      accessibilityLabel={`Remove one ${item.label}, ${item.pack}, ${name}`}
                      disabled={busy || needsReview(item)}
                      onPress={() => {
                        if (orders && item.quantity === 1 && items.length === 1)
                          setOrders(following);
                        update((current) =>
                          setQuantity(current, item.key, item.quantity - 1),
                        );
                      }}
                      style={s.step}
                    >
                      <Text style={s.stepLabel}>−</Text>
                    </Button>
                    <Text
                      accessibilityLiveRegion="polite"
                      accessibilityLabel={`${item.label}, ${item.pack}, ${name}, quantity ${item.quantity}`}
                      style={s.quantity}
                    >
                      {item.quantity}
                    </Text>
                    <Button
                      accessibilityLabel={`Add one ${item.label}, ${item.pack}, ${name}`}
                      disabled={
                        busy || needsReview(item) || item.quantity >= 10
                      }
                      onPress={() =>
                        update((current) =>
                          setQuantity(current, item.key, item.quantity + 1),
                        )
                      }
                      style={s.step}
                    >
                      <Text style={s.stepLabel}>+</Text>
                    </Button>
                  </View>
                  {((item.uncertain || asks[item.key]) && !busy) ||
                  item.added > 0 ? (
                    <View style={s.itemNotes}>
                      {(item.uncertain || (asks[item.key] && !item.added)) &&
                      !busy ? (
                        <>
                          {!review && (
                            <Text style={s.note}>
                              {item.uncertain
                                ? "Quantity not confirmed."
                                : outcomeText(item, asks[item.key]?.result)}
                            </Text>
                          )}
                          <Button
                            accessibilityLabel={`${item.uncertain ? "Fix" : "Add"} ${item.label} on ${name}`}
                            onPress={() =>
                              open({
                                provider: item.provider,
                                uri: item.productUrl,
                                mode: "buy",
                              })
                            }
                            style={s.left}
                          >
                            <Text style={s.action}>
                              {item.uncertain ? "Fix" : "Add"} on {name}
                            </Text>
                          </Button>
                          <Button
                            accessibilityLabel={`Mark ${item.label}, ${item.pack}, as added on ${name}`}
                            onPress={() => {
                              void update((current) =>
                                current.map((entry) => {
                                  if (entry !== item) return entry;
                                  const { uncertain: _, ...confirmed } = entry;
                                  return {
                                    ...confirmed,
                                    added: entry.quantity,
                                  };
                                }),
                              );
                              setAsks?.(item, undefined);
                              setReview(undefined);
                            }}
                            style={s.left}
                          >
                            <Text style={s.action}>Mark as added</Text>
                          </Button>
                        </>
                      ) : (
                        <Text style={s.note}>
                          {item.added} added on {name}
                          {item.quantity < item.added
                            ? ". Remove the extra on the store."
                            : ""}
                        </Text>
                      )}
                    </View>
                  ) : null}
                </View>
              ))}
              {!out && (
                <>
                  <View style={[s.summary, s.total]}>
                    <Text style={s.name}>Item subtotal</Text>
                    <Text style={s.subtotal}>
                      {outdated ? "—" : price(subtotalPaise)}
                    </Text>
                  </View>
                  {!outdated && (
                    <>
                      {doubtful.includes(provider) && (
                        <Text style={s.note}>{totalNote(items, doubtful)}</Text>
                      )}
                      {Object.entries({
                        Delivery: lines.delivery,
                        Handling: lines.handling,
                        "Small cart": lines.smallCart,
                        "Other fees": lines.other,
                      }).map(([label, fee]) => (
                        <View key={label} style={s.summary}>
                          <Text style={s.note}>{label}</Text>
                          <Text style={s.note}>
                            {fee.state === "unknown"
                              ? "Unknown, shown at store"
                              : `${price(fee.paise)} · ${fee.state === "read" ? `from your ${name} cart` : "estimated"}`}
                          </Text>
                        </View>
                      ))}
                      <View style={s.summary}>
                        <Text style={s.name}>
                          {store.short
                            ? "Subtotal"
                            : store.state === "estimated"
                              ? "Store estimate"
                              : "Store total"}
                        </Text>
                        <Text style={s.name}>
                          {fromPrice(store.from, store.state)}
                          {store.state === "unknown" ? " · fees not known" : ""}
                        </Text>
                      </View>
                      {read && (
                        <Text style={s.note}>
                          Fees: {quoteAge(read.observedAt, now).label}
                        </Text>
                      )}
                    </>
                  )}
                  {!outdated && store.minimumNote && (
                    <Text style={s.note}>{store.minimumNote}</Text>
                  )}
                  {!outdated && threshold !== null && threshold > 0 && (
                    <View style={s.delivery}>
                      <Text style={s.note}>
                        {subtotalPaise >= threshold
                          ? "Free delivery"
                          : `Add ${price(threshold - subtotalPaise)} for free delivery`}
                        {" · estimated"}
                      </Text>
                      <View
                        accessibilityRole="progressbar"
                        accessibilityLabel={`Free delivery on ${name}`}
                        accessibilityValue={{ min: 0, max: 100, now: progress }}
                        style={s.track}
                      >
                        <View
                          style={[
                            s.filled,
                            { height: 6, width: `${progress}%` },
                          ]}
                        />
                      </View>
                    </View>
                  )}
                  {!outdated && orders && (
                    <Text style={s.fine}>{feeNote(Object.values(lines))}</Text>
                  )}
                  <Button
                    accessibilityLabel={
                      locked ? `Check cart on ${name}` : `Checkout on ${name}`
                    }
                    disabled={busy || !pin || (!locked && !ready)}
                    onPress={() =>
                      locked ? proceed(provider) : askCheckout(provider)
                    }
                    style={[s.primary, !solo && s.secondary]}
                  >
                    <Text style={[s.primaryLabel, !solo && s.secondaryLabel]}>
                      {locked ? "Check cart" : "Checkout"} on {name}
                    </Text>
                  </Button>
                </>
              )}
              {(out || !locked) && items.some(needsReview) && (
                <Button
                  accessibilityLabel={`Check cart on ${name}`}
                  disabled={busy}
                  onPress={() => proceed(provider)}
                  style={s.left}
                >
                  <Text style={s.action}>Check cart on {name}</Text>
                </Button>
              )}
              {items.some(needsReview) && (
                <Button
                  accessibilityLabel={`Unlock items from ${name}`}
                  disabled={busy}
                  onPress={() => unlock(provider)}
                  style={s.left}
                >
                  <Text style={s.action}>Unlock items</Text>
                </Button>
              )}
              {!out && !items.some(needsReview) && (
                <Button
                  accessibilityLabel={`Mark ${name} order done and clear it`}
                  disabled={busy}
                  onPress={() => {
                    update(
                      (current) => clearStore(current, provider),
                      [provider],
                    );
                    if (orders) {
                      setMessage("");
                      setOrders(following);
                    }
                  }}
                  style={s.left}
                >
                  <Text style={s.action}>
                    {following
                      ? "Mark done · Next store"
                      : orders
                        ? "Mark done · Finish"
                        : "Mark done"}
                  </Text>
                </Button>
              )}
            </View>
          );
        })}
    </Sheet>
  );
}

const s = StyleSheet.create({
  location: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    marginBottom: space.s,
  },
  panel: {
    backgroundColor: c.surface,
    padding: space.l,
    borderRadius: radius.l,
    gap: space.xs,
  },
  // Every label with its amount: large text sends the amount below, whole, to the label's left edge.
  summary: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: space.s,
    rowGap: 2,
  },
  sum: { gap: space.xs },
  amount: { ...type.heading, color: c.ivory, ...numerals },
  suggestion: { gap: space.s },
  auto: {
    marginTop: space.m,
    padding: space.l,
    borderRadius: radius.m,
    gap: space.s,
    backgroundColor: c.greenSoft,
    borderWidth: 1,
    borderColor: c.green,
  },
  figures: { ...numerals },
  struck: { textDecorationLine: "line-through", ...numerals },
  best: { ...type.price, color: c.green, ...numerals },
  split: { gap: space.s },
  fresh: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.s,
    marginBottom: space.s,
  },
  splitName: { ...type.label, color: c.ivory },
  splitTotal: { ...type.bodyStrong, color: c.ivory, ...numerals },
  toggle: { gap: space.xs, minHeight: 36, minWidth: 0 },
  fine: { ...type.caption, color: c.muted, marginTop: space.s },
  middle: { alignItems: "center" },
  nudge: { ...type.label, color: c.green },
  pin: { gap: space.xs, minHeight: 36 },
  save: { ...type.bodyStrong, color: c.green, ...numerals },
  explanation: { ...type.body, color: c.ivory },
  apply: { backgroundColor: c.ink, gap: space.s },
  delivery: { gap: space.s },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: c.border,
    overflow: "hidden",
  },
  progress: { flex: 1, height: 4, borderRadius: 2, backgroundColor: c.border },
  filled: { backgroundColor: c.green },
  grow: { flex: 1, minWidth: 0 },
  beside: { flexGrow: 1, flexShrink: 1 }, // lets large text send the button below
  note: { ...type.meta, color: c.muted },
  warn: { ...type.meta, color: c.warning },
  action: { ...type.label, color: c.ivory, flexShrink: 1 },
  name: { ...type.bodyStrong, color: c.ivory },
  card: {
    gap: space.s,
    padding: space.l,
    borderRadius: radius.l,
    backgroundColor: c.surface,
  },
  outcome: {
    paddingVertical: space.s,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  storeRow: { flexDirection: "row", gap: space.m, alignItems: "center" },
  store: { ...type.title, color: c.ivory, flexShrink: 1 },
  item: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.m,
    paddingVertical: space.m,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  itemName: { ...type.label, color: c.ivory },
  itemNotes: { width: "100%", gap: space.xs },
  warnText: { color: c.warning },
  chip: {
    alignSelf: "flex-start",
    minHeight: 24,
    minWidth: 0,
    marginTop: space.xs,
    paddingHorizontal: space.s,
    borderRadius: space.xs,
    backgroundColor: c.raised,
  },
  chipPinned: { backgroundColor: c.ink },
  chipLabel: { ...type.caption, fontWeight: "600", color: c.muted },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    width: 88,
    minHeight: 36,
    borderRadius: radius.s,
    backgroundColor: c.raised,
  },
  step: { flex: 1, minWidth: 0, minHeight: 36, borderRadius: radius.s },
  stepLabel: { ...type.title, color: c.ivory },
  quantity: {
    ...type.label,
    fontWeight: "700",
    color: c.ivory,
    minWidth: 20,
    textAlign: "center",
    ...numerals,
  },
  total: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    paddingTop: space.m,
  },
  subtotal: { ...type.title, color: c.ivory, ...numerals },
  primary: {
    gap: space.s,
    minHeight: 48,
    backgroundColor: c.green,
    borderRadius: radius.m,
    paddingHorizontal: space.l,
    marginTop: space.s,
  },
  primaryLabel: { ...type.title, color: c.onGreen, ...numerals },
  left: { alignSelf: "flex-start", minWidth: 0 },
  secondary: {
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.green,
  },
  secondaryLabel: { color: c.green },
});
