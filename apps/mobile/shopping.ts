import { FEE_CONFIG, feesFor, optimizeBasket } from "./basket/index.ts";
import type { Provider, ReviewItem } from "./capture.ts";
import {
  addToCart,
  type CartItem,
  MAX_QUANTITY,
  paise,
  sections,
  setQuantity,
} from "./cart.ts";
import { groupByPack, type PackGroup } from "./search.ts";

export type ProductPacks = { key: string; packs: PackGroup[] };

export function productsByName(
  items: readonly ReviewItem[],
  connected: readonly Provider[],
) {
  const byName = new Map<string, ReviewItem[]>();
  for (const item of items) {
    if (!connected.includes(item.provider)) continue;
    const key = JSON.stringify(
      [item.label, item.variant].map((text) =>
        text.trim().toLowerCase().replace(/\s+/g, " "),
      ),
    );
    const matches = byName.get(key) ?? [];
    matches.push(item);
    byName.set(key, matches);
  }
  return [...byName].map(([key, items]) => ({
    key,
    packs: groupByPack(items),
  }));
}

export function availableQuantity(cart: readonly CartItem[], item: ReviewItem) {
  if (!item.available) return 0;
  const current = cart.find(
    (entry) => entry.key === `${item.provider}:${item.productId}`,
  );
  return MAX_QUANTITY - (current?.quantity ?? 0);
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

export function cartSummary(cart: readonly CartItem[]) {
  const stores = sections(cart).map((store) => {
    const rule = FEE_CONFIG.stores[store.provider];
    return {
      ...store,
      fee: feesFor(rule, store.subtotalPaise),
      threshold: rule.freeAtPaise,
    };
  });
  const items = stores.reduce((sum, store) => sum + store.subtotalPaise, 0);
  const fees = stores.reduce<number | null>(
    (sum, store) =>
      sum === null || store.fee === null ? null : sum + store.fee,
    0,
  );
  return { stores, items, fees, total: fees === null ? null : items + fees };
}

export function basketAdvice(
  cart: readonly CartItem[],
  offers: readonly ReviewItem[],
  connected: readonly Provider[],
  now: Date,
) {
  const { best, current, savingsPaise, actions, stale, nudges } =
    optimizeBasket({
      cart,
      offers,
      connected,
      now,
    });
  if (
    !best ||
    !current ||
    !savingsPaise ||
    savingsPaise <= 0 ||
    current.assignments.some(
      ({ item, offer }) => paise(item.priceInr) !== paise(offer.priceInr),
    )
  )
    return { stale, suggestion: undefined };
  const next = moveOffers(cart, best.assignments);
  const suggestion =
    next && cartSummary(next).total === best.totalPaise
      ? { next, savingsPaise, description: [...actions, ...nudges].join(" ") }
      : undefined;
  return { stale, suggestion };
}

export function moveOffers(
  cart: readonly CartItem[],
  assignments: readonly { item: CartItem; offer: ReviewItem }[],
) {
  if (assignments.length !== cart.length) return undefined;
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
      item.added ||
      !cart.includes(item) ||
      availableQuantity(next, offer) < item.quantity
    )
      return undefined;
    const target = `${offer.provider}:${offer.productId}`;
    const existing = next.find((entry) => entry.key === target);
    if (existing && (existing.added || existing.priceInr !== offer.priceInr))
      return undefined;
    next = addSelection(next, offer, item.quantity);
    if (!next.some((entry) => entry.key === target)) return undefined;
  }
  return next;
}
