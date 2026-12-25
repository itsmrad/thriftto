import { belowMinimum, feeLines, minimumNote, rupees } from "./basket/fees.ts";
import {
  FEE_CONFIG,
  feesFor,
  isNamed,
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
  OUTSIDE,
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
import { CONTAINERS, SPELLINGS } from "./product-words.ts";
import { packSize, quoteAge } from "./quotes.ts";
import { asOffer, byProduct, maybeSame } from "./same-product.ts";
import { groupByPack, type PackGroup, QUERY_SIZE } from "./search.ts";

export type ProductPacks = {
  key: string;
  packs: PackGroup[];
  /** See `onlyClose`. */
  close?: boolean;
};

const words = (text: string): string[] =>
  (
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/['’`]/g, "")
      .match(/[\p{L}\p{M}\d]+/gu) ?? []
  )
    .map((word) =>
      word
        .replace(/^([a-z]{3,}o)es$/, "$1")
        .replace(/^([a-z]{2,}[^s])s$/, "$1"),
    )
    .map((word) => (Object.hasOwn(SPELLINGS, word) && SPELLINGS[word]) || word);

/** Whether a pack is the size named in the search; undefined if the search names none. */
export function searchedSize(query: string) {
  const wanted = packSize(QUERY_SIZE.exec(query)?.[0] ?? "");
  if (!wanted) return undefined;
  return (pack: string) => {
    const size = packSize(pack);
    return size?.basis === wanted.basis && size.quantity === wanted.quantity;
  };
}

/** Words that say how a product comes, not what it is. */
const DESCRIBING = ["fresh", "pouch", "pack", "packet", "bottle", "carton"];
/** What a grocery is. A store's closest products have to be of the searched kind, so a search for another kind has none. */
const KINDS = new Set(
  "milk buttermilk lassi curd dahi yogurt paneer cheese butter ghee bread bun egg rice atta flour dal oil tea coffee juice water biscuit cookie cake chip noodle pasta chocolate soap shampoo detergent".split(
    " ",
  ),
);
/** After a word of `KINDS` these make another thing of it, as in bread knife. No search for one has close matches. */
const OTHER_KINDS = new Set(
  "silk knife wash lotion powder shake cooker cleaner".split(" "),
);
/** With one of these in its name a product is never a close match: hair oil is no oil to cook with. */
const NEVER_CLOSE = ["hair", "baby", "body", "face", "rose", "cadbury"];
/** The last one says it: milk chocolate is chocolate, and chocolate milk is milk. In doubt there is none. */
function kindOf(text: readonly string[]) {
  if (NEVER_CLOSE.some((word) => text.includes(word))) return undefined;
  const kind = text.findLast(
    (word) => KINDS.has(word) || OTHER_KINDS.has(word),
  );
  // A water bottle may be an empty one.
  return !kind ||
    OTHER_KINDS.has(kind) ||
    (kind === "water" && text.includes("bottle"))
    ? undefined
    : kind;
}

function searched(query: string, chosen: boolean) {
  const size = QUERY_SIZE.exec(query)?.[0];
  const terms = words(size ? query.replace(size, " ") : query);
  const core = terms.filter(
    (term) =>
      !DESCRIBING.includes(term) &&
      (chosen || !Object.hasOwn(CONTAINERS, term)),
  );
  return { terms, required: core.length ? core : terms };
}

type Offer = Pick<ReviewItem, "label" | "variant" | "pack"> &
  Partial<Pick<ReviewItem, "brand">>;

/** The words of an offer; none for an advert. A store may name the brand beside the label only. */
function offerWords(item: Offer, milk: boolean, branded: boolean) {
  if (/^\s*(?:sponsored\b|ad\s*[·:|])/i.test(item.label)) return undefined;
  const title = words(item.label);
  const tokens = new Set([
    ...words((branded && item.brand) || ""),
    ...title,
    ...words(item.variant),
  ]);
  if (
    milk &&
    tokens.has("amul") &&
    packSize(item.pack)?.basis === "100 ml" &&
    ["gold", "taaza", "shakti", "toned", "cow", "buffalo"].some((term) =>
      tokens.has(term),
    )
  )
    tokens.add("milk");
  return { title, tokens };
}

/**
 * How well an offer with every searched word fits, from 1 up; 0 if a word is missing. The size and what it comes in
 * only rank. `chosen`: the search is for a product the user already has in a list or the cart, so a tetra pack stays one.
 */
export function relevance(query: string, chosen = false) {
  const wanted = searchedSize(query);
  const { terms, required } = searched(query, chosen);
  const named = terms.filter((term) => chosen || CONTAINERS[term] !== "");
  return (item: Offer) => {
    const offer = offerWords(item, required.includes("milk"), !chosen);
    if (!offer || required.some((term) => !offer.tokens.has(term))) return 0;
    const exact = wanted?.(item.pack);
    if (!terms.length && wanted && !exact) return 0;
    return (
      1 +
      (exact ? 4 : 0) +
      Number(named.every((term) => offer.title.includes(term))) +
      1 / (1 + offer.title.length)
    );
  };
}

/**
 * `relevance` for what stores answered: one without any full match shows its closest products of the same kind, scored
 * below 1. Only for the screen. What the cart or a list takes is never looked for with it.
 */
export function matching(query: string, items: readonly ReviewItem[]) {
  const full = relevance(query);
  const required = [...new Set(searched(query, false).required)];
  const kind = kindOf(required);
  const near = (item: ReviewItem) => {
    const offer = kind && offerWords(item, kind === "milk", true);
    return offer && kindOf([...offer.tokens]) === kind
      ? required.filter((term) => offer.tokens.has(term)).length /
          (required.length + 1)
      : 0;
  };
  const best = new Map<Provider, number>();
  for (const item of items)
    best.set(
      item.provider,
      Math.max(best.get(item.provider) ?? 0, full(item) || near(item)),
    );
  return (item: ReviewItem) => {
    const score = full(item);
    if (score) return score;
    const share = near(item);
    return share === best.get(item.provider) ? share : 0;
  };
}

/** Nothing of it has every searched word: it stands below what has, and is no lowest price for the search. */
export function onlyClose(query: string) {
  const full = relevance(query);
  return ({ packs }: ProductPacks) =>
    !packs.some((pack) => pack.items.some(full));
}

export function productsByName(
  items: readonly ReviewItem[],
  connected: readonly Provider[],
  unconfirmed: readonly Provider[],
  query = "",
) {
  const score = matching(query, items);
  const listed = items.filter(
    (item) => connected.includes(item.provider) && score(item),
  );
  const rank = (pack?: PackGroup) =>
    query && pack ? Math.max(0, ...pack.items.map(score)) : 0;
  // The store that answered last changes neither the heading nor the order of equal prices.
  const place = (item: ReviewItem) => PROVIDERS.indexOf(item.provider);
  return byProduct(listed)
    .map(({ key, items }) => ({
      key,
      packs: groupByPack(
        items.sort((a, b) => place(a) - place(b)),
        unconfirmed,
      ).sort((a, b) => rank(b) - rank(a)),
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
  const inBranch = (offer: ReviewItem, item: CartItem) =>
    offer.provider !== item.provider ||
    offer.storeId ===
      (item.storeId ?? branches.get(item.provider) ?? offer.storeId);
  // The line's text is what the add looks for, so its own offer must still be written so.
  const own = (offer: ReviewItem, item: CartItem) =>
    offer.provider === item.provider &&
    offer.productId === item.productId &&
    offer.pin === item.pin &&
    offer.label.toLowerCase() === item.label.toLowerCase() &&
    offer.pack.toLowerCase().replace(/\s/g, "") ===
      item.pack.toLowerCase().replace(/\s/g, "") &&
    (item.variant === undefined || offer.variant === item.variant) &&
    inBranch(offer, item);
  const read = [...latestQuotes(results).values()];
  const lines = cart.map((item) =>
    asOffer(
      item,
      [...read, ...offers].find((offer) => own(offer, item)),
    ),
  );
  // Kept too if it is only maybe the same: `optimizeBasket` has to see what makes another offer doubtful.
  const fresh = read.filter((offer) =>
    cart.some(
      (item, i) =>
        own(offer, item) ||
        (offer.pin === item.pin &&
          inBranch(offer, item) &&
          maybeSame(offer, lines[i] ?? item)),
    ),
  );
  const latest = latestQuotes([...offers, ...fresh]);
  const unavailable: string[] = [];
  const next = cart.map((item) => {
    const quote = fresh.find((offer) => own(offer, item));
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
/** The store's place was confirmed before the app was closed, and is being read once more. */
export const CHECKING = "Checking your area…";
export const BY_YOU = "You confirmed this area";
/** The same yes, to a place with another PIN than the user's. */
export const byYouAt = (pin: string) => `Set by you, PIN ${pin}`;
/** The same yes, given by the store's map: not the user's word. */
export const byMapText = (provider: Provider) =>
  `${STORES[provider].name}’s map confirmed this area`;
export const NONE_CONFIRMED = `${UNCONFIRMED} on any store. Prices may be for another area.`;

/** No connected store has a confirmed area, so say it above their prices too. */
export function noneConfirmed(
  connected: readonly Provider[],
  unconfirmed: readonly Provider[],
) {
  return !!connected.length && connected.every((p) => unconfirmed.includes(p));
}

/** Why a store's prices count nowhere, wherever its own text isn't shown. Past tense: only the last reading is known. */
export const anotherPlace = (provider: Provider) =>
  OUTSIDE.includes(provider)
    ? `${STORES[provider].name} only opens outside thriftto`
    : `${STORES[provider].name} showed another place, not your area`;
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
  return names.length ? `${UNCONFIRMED} on ${names.join(", ")}.` : undefined;
}

export function cartSummary(
  cart: readonly CartItem[],
  rules: Rules = FEE_CONFIG.stores,
) {
  const stores = sections(cart).map((store) => {
    const rule = rules[store.provider];
    const lines = feeLines(rule, store.subtotalPaise);
    const fee = feesFor(rule, store.subtotalPaise);
    // With an unknown fee this is the least to pay.
    const from = Object.values(lines).reduce(
      (sum, { paise }) => sum + (paise ?? 0),
      store.subtotalPaise,
    );
    return {
      ...store,
      lines,
      from,
      fee,
      state: fee === null ? ("unknown" as const) : ("read" as const),
      /** The store takes no order this small, so there is no total yet. */
      short: belowMinimum(rule, store.subtotalPaise),
      minimumNote: minimumNote(
        STORES[store.provider].name,
        rule,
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
    state: fees === null ? ("unknown" as const) : ("read" as const),
    from: stores.reduce((sum, store) => sum + store.from, 0),
    total: fees === null || short ? null : items + fees,
  };
}

/** Stands under the cart's total. A store with only some fees read counts as not known. */
export function feesKnown({
  stores,
  items,
  fees,
  short,
}: ReturnType<typeof cartSummary>) {
  const start = `${rupees(items)} items`;
  if (fees !== null) return `${start} · ${rupees(fees)} delivery & fees`;
  const said = (["read", "unknown"] as const).flatMap((state) => {
    const some = stores.filter((store) => store.state === state);
    if (!some[0]) return [];
    const sum = some.reduce((sum, store) => sum + (store.fee ?? 0), 0);
    const what = {
      read: `${rupees(sum)} fees`,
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
  const { best, current, stale, lowest, left } = result;
  // The cart shows another price than the store's newest: it has to be refreshed first.
  const shown = cart.reduce(
    (sum, i) => sum + paise(i.priceInr) * i.quantity,
    0,
  );
  if (!best || current !== shown || !isNamed(cart, result))
    return { stale, suggestion: undefined, plan: undefined };
  const name = STORES[best.provider].name;
  const from = new Set(cart.map((item) => item.provider)).size;
  const plan = {
    best,
    current,
    lowest,
    left,
    /** A pinned item stands at another store, so nothing is moved. */
    pinned: cart.some((item) => item.pinned && item.provider !== best.provider),
    sum: `All from ${name}: ${rupees(best.itemsPaise)} for the items.`,
    now: `Your cart now: ${rupees(current)} for the items${from > 1 ? `, from ${from} stores` : ""}.`,
  };
  const next = lowest && moveOffers(cart, best.assignments);
  const fits =
    next &&
    sections(next).reduce((sum, store) => sum + store.subtotalPaise, 0) ===
      best.itemsPaise;
  if (!fits)
    return {
      stale,
      suggestion: undefined,
      // Another store is only named if the cart can go there or a pin is what holds it back.
      plan:
        plan.pinned || cart.every((item) => item.provider === best.provider)
          ? plan
          : undefined,
    };
  const moves = best.assignments
    .filter(({ item, offer }) => item.provider !== offer.provider)
    .map(({ item, offer }) => ({
      key: item.key,
      label: item.label,
      pack: item.pack,
      quantity: item.quantity,
      from: item.provider,
      to: offer.provider,
    }));
  const text = moves
    .map(
      ({ label, pack, quantity, from }) =>
        `Move ${label} ${pack} ×${quantity} from ${STORES[from].name} to ${name}`,
    )
    .join("; ");
  return {
    stale,
    suggestion: {
      next,
      moves,
      description: `${text}. ${plan.sum} ${plan.now} ${lowest}`,
    },
    plan,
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
