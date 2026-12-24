import {
  belowMinimum,
  feeLines,
  feeState,
  freeAt,
  minimumNote,
  rupees,
} from "./basket/fees.ts";
import {
  claim,
  FEE_CONFIG,
  feesFor,
  type LeftOut,
  latestQuotes,
  optimizeBasket,
  quoteKey,
  type Rules,
} from "./basket/index.ts";

export {
  RECHECK_LIMIT,
  type RecheckJob,
  recheckQueue,
} from "./basket/recheck.ts";

import {
  confirmPin,
  PROVIDERS,
  type Provider,
  type ReviewItem,
  STORES,
} from "./capture.ts";
import {
  addToCart,
  type CartItem,
  MAX_QUANTITY,
  needsReview,
  paise,
  sections,
  setQuantity,
} from "./cart.ts";
import { packSize, quoteAge } from "./quotes.ts";
import { groupByPack, type PackGroup, QUERY_SIZE } from "./search.ts";

export type ProductPacks = { key: string; packs: PackGroup[] };

const words = (text: string): string[] =>
  (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\d]+/gu) ?? []
  ).map((word) => word.replace(/^([a-z]{2,}[^s])s$/, "$1"));

/** Whether a pack is the size named in the search; undefined if the search names none. */
export function searchedSize(query: string) {
  const wanted = packSize(QUERY_SIZE.exec(query)?.[0] ?? "");
  if (!wanted) return undefined;
  return (pack: string) => {
    const size = packSize(pack);
    return size?.basis === wanted.basis && size.quantity === wanted.quantity;
  };
}

export function relevance(query: string) {
  const size = QUERY_SIZE.exec(query)?.[0];
  const wanted = searchedSize(query);
  const terms = words(size ? query.replace(size, " ") : query);
  const core = terms.filter(
    (term) =>
      !["fresh", "pouch", "pack", "packet", "bottle", "carton"].includes(term),
  );
  const required = core.length ? core : terms;
  return (item: Pick<ReviewItem, "label" | "variant" | "pack">) => {
    if (/^\s*(?:sponsored\b|ad\s*[·:|])/i.test(item.label)) return 0;
    const title = words(item.label);
    const tokens = new Set([...title, ...words(item.variant)]);
    const pack = packSize(item.pack);
    if (
      required.includes("milk") &&
      tokens.has("amul") &&
      pack?.basis === "100 ml" &&
      ["gold", "taaza", "shakti", "toned", "cow", "buffalo"].some((term) =>
        tokens.has(term),
      )
    )
      tokens.add("milk");
    if (required.some((term) => !tokens.has(term))) return 0;
    const exact = wanted?.(item.pack);
    if (!terms.length && wanted && !exact) return 0;
    return (
      1 +
      (exact ? 4 : 0) +
      Number(terms.every((term) => title.includes(term))) +
      1 / (1 + title.length)
    );
  };
}

export function productsByName(
  items: readonly ReviewItem[],
  connected: readonly Provider[],
  unconfirmed: readonly Provider[],
  query = "",
) {
  const score = relevance(query);
  const byName = new Map<string, ReviewItem[]>();
  for (const item of items) {
    if (!connected.includes(item.provider) || !score(item)) continue;
    const key = JSON.stringify(
      [item.label, item.variant].map((text) =>
        text.trim().toLowerCase().replace(/\s+/g, " "),
      ),
    );
    const matches = byName.get(key) ?? [];
    matches.push(item);
    byName.set(key, matches);
  }
  const rank = (pack?: PackGroup) =>
    query && pack?.items[0] ? score(pack.items[0]) : 0;
  return [...byName]
    .map(([key, items]) => ({
      key,
      packs: groupByPack(items, unconfirmed).sort((a, b) => rank(b) - rank(a)),
    }))
    .sort((a, b) => rank(b.packs[0]) - rank(a.packs[0]));
}

export function availableQuantity(cart: readonly CartItem[], item: ReviewItem) {
  if (!item.available || cart.some((entry) => entry.pin !== item.pin)) return 0;
  if (
    cart.some(
      (entry) =>
        entry.provider === item.provider &&
        entry.storeId &&
        entry.storeId !== item.storeId,
    )
  )
    return 0;
  const current = cart.find(
    (entry) => entry.key === `${item.provider}:${item.productId}`,
  );
  if (
    current &&
    (needsReview(current) ||
      current.label !== item.label ||
      current.pack !== item.pack ||
      (current.variant !== undefined && current.variant !== item.variant))
  )
    return 0;
  return MAX_QUANTITY - (current?.quantity ?? 0);
}

export function currentPrice(
  item: { pin?: string; observedAt?: string },
  pin: string | undefined,
  now: Date,
) {
  if (!pin || confirmPin(pin) !== pin || item.pin !== pin || !item.observedAt)
    return false;
  return !quoteAge(item.observedAt, now).stale;
}

export function addError(
  cart: readonly CartItem[],
  item: ReviewItem,
  pin: string | undefined,
  now: Date,
) {
  if (
    cart.some(
      (entry) =>
        entry.key === `${item.provider}:${item.productId}` &&
        needsReview(entry),
    )
  )
    return "Check this product in the store cart before adding it again.";
  if (!pin || !item.pin || cart.some((entry) => !entry.pin))
    return "Choose a delivery PIN and re-check prices before adding items.";
  if (item.pin !== pin || cart.some((entry) => entry.pin !== pin))
    return `Your cart is for PIN ${cart[0]?.pin ?? pin}. Switch PIN and re-check prices first.`;
  if (!currentPrice(item, pin, now))
    return "That price has expired. Search again to add this item.";
  if (!availableQuantity(cart, item))
    return "This item is unavailable or already at the cart limit.";
}

export function refreshPrices(
  cart: readonly CartItem[],
  offers: readonly ReviewItem[],
  results: readonly ReviewItem[],
  now: Date,
) {
  // After an area change a store's first confirmed line picks its new branch; the others must match it.
  const branches = new Map(
    cart.flatMap((item) =>
      item.storeId ? [[item.provider, item.storeId] as const] : [],
    ),
  );
  const same = (offer: ReviewItem, item: CartItem) =>
    offer.pin === item.pin &&
    offer.label.toLowerCase() === item.label.toLowerCase() &&
    offer.pack.toLowerCase().replace(/\s/g, "") ===
      item.pack.toLowerCase().replace(/\s/g, "") &&
    (item.variant === undefined || offer.variant === item.variant) &&
    (offer.provider !== item.provider ||
      offer.storeId ===
        (item.storeId ?? branches.get(item.provider) ?? offer.storeId));
  const fresh = [...latestQuotes(results).values()].filter((offer) =>
    cart.some((item) => same(offer, item)),
  );
  const latest = latestQuotes([...offers, ...fresh]);
  const unavailable: string[] = [];
  const next = cart.map((item) => {
    const quote = fresh.find(
      (o) =>
        o.provider === item.provider &&
        o.productId === item.productId &&
        same(o, item),
    );
    if (
      !quote ||
      latest.get(quoteKey(quote)) !== quote ||
      Date.parse(quote.observedAt) < Date.parse(item.observedAt ?? "")
    )
      return item;
    if (!quote.available) {
      unavailable.push(item.label);
      const { observedAt: _, ...invalid } = item;
      return invalid;
    }
    if (!currentPrice(quote, item.pin, now)) return item;
    branches.set(quote.provider, quote.storeId);
    return {
      ...item,
      storeId: quote.storeId,
      variant: quote.variant,
      priceInr: quote.priceInr,
      observedAt: quote.observedAt,
    };
  });
  return { next, offers: [...latest.values()], unavailable };
}

export function addSelection(
  cart: readonly CartItem[],
  item: ReviewItem,
  count: number,
) {
  const limit = availableQuantity(cart, item);
  if (!Number.isInteger(count) || count < 1 || count > limit) return [...cart];
  return setQuantity(
    addToCart(cart, item),
    `${item.provider}:${item.productId}`,
    MAX_QUANTITY - limit + count,
  );
}

export type OrderSession = { providers: Provider[]; index: number };

export function nextOrder(session: OrderSession, cart: readonly CartItem[]) {
  const index = session.providers.findIndex(
    (provider, index) =>
      index > session.index && cart.some((item) => item.provider === provider),
  );
  return index < 0 ? undefined : { ...session, index };
}

export const UNCONFIRMED = "Location not confirmed";
export const BY_YOU = "You confirmed this area";
/** The same yes, given by the store's map: not the user's word. */
export const byMapText = (provider: Provider) =>
  `${STORES[provider].name}’s map confirmed this area`;
export const NONE_CONFIRMED = `${UNCONFIRMED} on any store. Prices may be for another area.`;

/** No connected store has a confirmed area, so say it once instead of on every price. */
export function noneConfirmed(
  connected: readonly Provider[],
  unconfirmed: readonly Provider[],
) {
  return !!connected.length && connected.every((p) => unconfirmed.includes(p));
}

/** For a store whose page showed another place, wherever its own text isn't shown. Past tense: only the last reading is known. */
export const anotherPlace = (provider: Provider) =>
  `${STORES[provider].name} showed another place, not your area`;
export const NO_PRICE = "No price for your area";

/** Stands under a total that leaves these stores out. */
export function notInTotal(
  cart: readonly CartItem[],
  elsewhere: readonly Provider[],
) {
  const items = cart.filter((item) => elsewhere.includes(item.provider));
  const names = [...new Set(items.map((item) => STORES[item.provider].name))];
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  return names.length
    ? `Without ${names.join(", ").replace(/, (?=[^,]*$)/, " and ")}: ${count} ${count === 1 ? "item" : "items"} not counted`
    : undefined;
}

/** Never leaves a store out silently: a sheet names them all, a tile names at most two and counts more. */
export function notCompared(missing: readonly Provider[], short = false) {
  if (!missing.length) return undefined;
  const names = missing.map((p) => STORES[p].name).join(", ");
  if (!short) return `Not compared: ${names}.`;
  return `Not compared: ${missing.length > 2 ? `${missing.length} stores` : names}`;
}

/** Records which of the asked stores (all by default) answered the last search for an item. */
export type Hear = (
  item: Pick<CartItem, "label" | "pack">,
  answered: readonly Provider[],
  asked?: readonly Provider[],
) => void;
export const heardKey = (provider: Provider, item: Parameters<Hear>[0]) =>
  `${provider}:${item.label} ${item.pack}`.toLowerCase().replace(/\s+/g, "");

/** Only a store that answered for every item can be said to lack one. */
export const answeredAll = (
  heard: readonly string[],
  cart: readonly CartItem[],
) =>
  PROVIDERS.filter((provider) =>
    cart.every((item) => heard.includes(heardKey(provider, item))),
  );

/** Names every store outside a basket's comparison: "Not compared" if it left a search unanswered, else the reason. */
export function leftOut(
  left: readonly LeftOut[],
  answered: readonly Provider[],
) {
  const silent = (store: LeftOut) =>
    !store.sure && !answered.includes(store.provider);
  const known = left
    .filter((store) => !silent(store))
    .map(({ provider, reason }) => `${STORES[provider].name} (${reason})`);
  return [
    known.length ? `Left out: ${known.join(", ")}.` : undefined,
    notCompared(left.filter(silent).map(({ provider }) => provider)),
  ]
    .filter(Boolean)
    .join(" ");
}

/** Shown beside a cart total that includes prices which may be for another area. */
export function totalNote(
  cart: readonly Pick<CartItem, "provider">[],
  unconfirmed: readonly Provider[],
) {
  const names = unconfirmed
    .filter((p) => cart.some((item) => item.provider === p))
    .map((p) => STORES[p].name);
  return names.length
    ? `${UNCONFIRMED} on ${names.join(", ")}. This total may change.`
    : undefined;
}

export function cartSummary(
  cart: readonly CartItem[],
  rules: Rules = FEE_CONFIG.stores,
) {
  const stores = sections(cart).map((store) => {
    const rule = rules[store.provider];
    const lines = feeLines(rule, store.subtotalPaise);
    const state = feeState(rule, store.subtotalPaise);
    // With an unknown fee this is the least to pay, so our estimates stay out of it.
    const from = Object.values(lines).reduce<number>(
      (sum, fee) =>
        state === "unknown" && fee.state !== "read"
          ? sum
          : sum + (fee.paise ?? 0),
      store.subtotalPaise,
    );
    return {
      ...store,
      lines,
      from,
      floor: state === "estimated" ? store.subtotalPaise : from,
      fee: feesFor(rule, store.subtotalPaise),
      state,
      threshold: freeAt(rule, store.subtotalPaise),
      /** The store takes no order this small, so there is no total yet. */
      short: belowMinimum(rule, store.subtotalPaise),
      minimumNote: minimumNote(
        STORES[store.provider].name,
        rule.bill?.minimum,
        store.subtotalPaise,
      ),
    };
  });
  const items = stores.reduce((sum, store) => sum + store.subtotalPaise, 0);
  const fees = stores.reduce<number | null>(
    (sum, store) =>
      sum === null || store.fee === null ? null : sum + store.fee,
    0,
  );
  const short = stores.some((store) => store.short);
  return {
    stores,
    items,
    fees,
    short,
    state:
      fees === null
        ? ("unknown" as const)
        : stores.every((store) => store.state === "read")
          ? ("read" as const)
          : ("estimated" as const),
    from:
      fees === null
        ? stores.reduce((sum, store) => sum + store.floor, 0)
        : items + fees,
    total: fees === null || short ? null : items + fees,
  };
}

/** Stands under the cart's total. Estimates are called that, and a store with only some fees read counts as not known. */
export function feesKnown({
  stores,
  items,
  fees,
  short,
}: ReturnType<typeof cartSummary>) {
  const start = `${rupees(items)} items`;
  if (fees !== null) return `${start} · ${rupees(fees)} delivery & fees`;
  const said = (["read", "estimated", "unknown"] as const).flatMap((state) => {
    const some = stores.filter((store) => store.state === state);
    if (!some[0]) return [];
    const sum = some.reduce((sum, store) => sum + (store.fee ?? 0), 0);
    const what = {
      read: `${rupees(sum)} fees`,
      estimated: `${sum ? "about " : ""}${rupees(sum)} estimated fees`,
      unknown: "fees not known",
    }[state];
    // One name at most per part, so it stays short on a small phone; the store cards show the rest.
    return `${what} at ${some.length > 1 ? `${some.length} stores` : STORES[some[0].provider].name}`;
  });
  return [
    start,
    ...(short || said.length < 2 ? ["fees not known"] : said),
  ].join(" · ");
}

export function basketAdvice(
  cart: readonly CartItem[],
  offers: readonly ReviewItem[],
  connected: readonly Provider[],
  unconfirmed: readonly Provider[],
  now: Date,
  rules: Rules = FEE_CONFIG.stores,
) {
  const expired = cart.filter(
    (item) => item.pin !== undefined && !currentPrice(item, cart[0]?.pin, now),
  );
  if (expired.length || cart.some(needsReview))
    return {
      stale: expired.map((item) => item.key),
      suggestion: undefined,
      plan: undefined,
    };
  const result = optimizeBasket({
    cart,
    offers,
    connected,
    unconfirmed,
    now,
    fees: rules,
  });
  const { best, current, savingsPaise, actions, stale, nudges, exact } = result;
  if (
    !exact ||
    !best ||
    !current ||
    savingsPaise === null ||
    savingsPaise < 0 ||
    (savingsPaise === 0 && best !== current) ||
    current.assignments.some(
      ({ item, offer }) => paise(item.priceInr) !== paise(offer.priceInr),
    )
  )
    return { stale, suggestion: undefined, plan: undefined };
  if (savingsPaise === 0)
    return {
      stale,
      suggestion: undefined,
      plan: autoAdjust(
        cart,
        offers,
        connected,
        unconfirmed,
        now,
        rules,
        result,
      ),
    };
  const next = moveOffers(cart, best.assignments);
  const suggestion =
    next && cartSummary(next, rules).total === best.totalPaise
      ? {
          next,
          savingsPaise,
          difference: result.difference,
          description: [...actions, ...nudges].join(" "),
          moves: best.assignments
            .filter(({ item, offer }) => item.provider !== offer.provider)
            .map(({ item, offer }) => ({
              key: item.key,
              label: item.label,
              pack: item.pack,
              quantity: item.quantity,
              from: item.provider,
              to: offer.provider,
            })),
        }
      : undefined;
  return {
    stale,
    suggestion,
    plan: suggestion
      ? autoAdjust(cart, offers, connected, unconfirmed, now, rules, result)
      : undefined,
  };
}

/** Cheapest single store for the whole cart (pins ignored) vs the best split of up to three orders (pins kept). */
export function autoAdjust(
  cart: readonly CartItem[],
  offers: readonly ReviewItem[],
  connected: readonly Provider[],
  unconfirmed: readonly Provider[],
  now: Date,
  rules: Rules = FEE_CONFIG.stores,
  result = optimizeBasket({
    cart,
    offers,
    connected,
    unconfirmed,
    now,
    fees: rules,
  }),
) {
  const unpinned = cart.map(({ pinned: _, ...item }) => item);
  const single = optimizeBasket({
    cart: unpinned,
    offers,
    connected,
    unconfirmed,
    now,
    maxOrders: 1,
    fees: rules,
  }).best;
  const { best, nudges, stale, exact } = result;
  const singleOrder =
    single?.totalPaise != null && single.orders[0]
      ? {
          provider: single.orders[0].provider,
          totalPaise: single.totalPaise,
          feeState: single.orders[0].feeState,
        }
      : undefined;
  const split =
    exact && !cart.some(needsReview) && best?.totalPaise != null
      ? {
          orders: best.orders,
          totalPaise: best.totalPaise,
          assignments: best.assignments,
        }
      : undefined;
  const savesPaise =
    singleOrder && split ? singleOrder.totalPaise - split.totalPaise : null;
  const versus =
    singleOrder && split
      ? claim([singleOrder.feeState, ...split.orders.map((o) => o.feeState)])
      : undefined;
  return {
    single: singleOrder,
    split,
    stale,
    nudges,
    savesPaise,
    pinned:
      singleOrder && savesPaise !== null && savesPaise < 0
        ? versus?.difference(
            `Pinned items cost ${rupees(-savesPaise)} more than all from ${STORES[singleOrder.provider].name}`,
          )
        : undefined,
    lowest: result.lowest,
    left: result.left,
  };
}

export function moveOffers(
  cart: readonly CartItem[],
  assignments: readonly { item: CartItem; offer: ReviewItem }[],
) {
  if (assignments.length !== cart.length || cart.some(needsReview))
    return undefined;
  const moves = assignments.filter(
    ({ item, offer }) => item.provider !== offer.provider,
  );
  const keys = new Set(moves.map(({ item }) => item.key));
  let next = cart.filter((item) => !keys.has(item.key));
  if (
    !moves.length ||
    keys.size !== moves.length ||
    next.length + moves.length !== cart.length
  )
    return undefined;
  for (const { item, offer } of moves) {
    if (
      item.pinned ||
      !cart.includes(item) ||
      availableQuantity(next, offer) < item.quantity
    )
      return undefined;
    const target = `${offer.provider}:${offer.productId}`;
    const existing = next.find((entry) => entry.key === target);
    if (
      existing &&
      (needsReview(existing) || existing.priceInr !== offer.priceInr)
    )
      return undefined;
    next = addSelection(next, offer, item.quantity);
    if (!next.some((entry) => entry.key === target)) return undefined;
  }
  return next;
}
