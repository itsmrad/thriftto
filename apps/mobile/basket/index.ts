import {
  PROVIDERS,
  type Provider,
  type ReviewItem,
  STORES,
} from "../capture.ts";
import { type CartItem, MAX_QUANTITY, needsReview, paise } from "../cart.ts";
import { quoteAge } from "../quotes.ts";
import {
  belowMinimum,
  FEE_CONFIG,
  lowestSum,
  minimumNote,
  type StoreFees,
} from "./fees.ts";

export {
  FEE_CONFIG,
  feeNote,
  feesFor,
  type Minimum,
  type StoreFees,
} from "./fees.ts";
export { planRecheck, startRecheck } from "./recheck.ts";

type Assignment = { item: CartItem; offer: ReviewItem };
export type Rules = Record<Provider, StoreFees>;
/** The whole cart at one store, by its item prices alone. */
export type BasketPlan = {
  provider: Provider;
  itemsPaise: number;
  assignments: Assignment[];
  /** Below a minimum order the store has named. */
  minimumNote: string | undefined;
};

/** A store that is not in the number of stores compared, and why. Unless `sure`, it may just not have answered. */
export type LeftOut = { provider: Provider; reason: string; sure: boolean };

const normalize = (s: string) => s.toLowerCase().trim().replace(/\s+/g, " ");
const pack = (s: string) => normalize(s).replace(/(\d) (kg|g|ml|l)\b/g, "$1$2");

export const quoteKey = (offer: ReviewItem) =>
  JSON.stringify([offer.pin, offer.provider, offer.storeId, offer.productId]);
export function latestQuotes(offers: readonly ReviewItem[]) {
  const latest = new Map<string, ReviewItem>();
  for (const offer of offers) {
    const key = quoteKey(offer);
    const prior = latest.get(key);
    if (!prior) {
      latest.set(key, offer);
      continue;
    }
    const order =
      Date.parse(offer.observedAt) - Date.parse(prior.observedAt) ||
      Number(prior.available) - Number(offer.available) ||
      paise(offer.priceInr) - paise(prior.priceInr) ||
      JSON.stringify(offer).localeCompare(JSON.stringify(prior));
    if (order > 0) latest.set(key, offer);
  }
  return latest;
}

/**
 * The one store with the lowest sum of item prices for the whole cart. Never a split: each order may bring its own
 * delivery fee, and no fee is known. Pins aren't looked at here; `basketAdvice` moves no pinned item.
 */
export function optimizeBasket({
  cart,
  offers,
  connected,
  unconfirmed,
  now,
  fees = FEE_CONFIG.stores,
}: {
  cart: readonly CartItem[];
  offers: readonly ReviewItem[];
  connected: readonly Provider[];
  unconfirmed: readonly Provider[];
  now: Date;
  fees?: Rules;
}) {
  const stores = PROVIDERS.filter(
    (p) => connected.includes(p) && !unconfirmed.includes(p),
  );
  const pin = cart[0]?.pin;
  const latest = new Map<string, ReviewItem>();
  const here = [...latestQuotes(offers.filter((o) => o.pin === pin)).values()];
  const quotes = here.filter((o) => !o.later);
  const clash = new Set<Provider>();
  for (const provider of stores) {
    const candidates = quotes.filter((o) => o.provider === provider);
    const branches = new Set(
      cart
        .filter((i) => i.provider === provider && i.storeId)
        .map((i) => i.storeId),
    );
    if (!branches.size) for (const o of candidates) branches.add(o.storeId);
    if (branches.size > 1) clash.add(provider);
    if (branches.size !== 1) continue;
    for (const o of candidates)
      if (branches.has(o.storeId)) latest.set(`${provider}:${o.productId}`, o);
  }
  const stale: string[] = [];
  const byLabel = new Map<string, ReviewItem[]>();
  for (const offer of latest.values()) {
    const key = normalize(offer.label);
    const group = byLabel.get(key);
    if (group) group.push(offer);
    else byLabel.set(key, [offer]);
  }
  // What each store lists of the cart, and what of it the cart could be moved to.
  const listed = new Map<Provider, { items: number; paise: number }>();
  const able = new Map<
    Provider,
    { paise: number; assignments: Assignment[] }
  >();
  const old = new Set<Provider>();
  let current: number | null = 0;
  for (const item of cart) {
    let own: number | null = null;
    const cheapest = new Map<Provider, number>();
    const choices = new Map<Provider, { cost: number; offer: ReviewItem }>();
    const expired = !!pin && quoteAge(item.observedAt, now).stale;
    if (expired) stale.push(item.key);
    const counts =
      !expired &&
      item.pin === pin &&
      Number.isInteger(item.quantity) &&
      item.quantity >= 1 &&
      item.quantity <= MAX_QUANTITY;
    const original = latest.get(item.key);
    const variant = normalize(item.variant ?? original?.variant ?? item.label);
    for (const offer of (counts && byLabel.get(normalize(item.label))) || []) {
      const { provider } = offer;
      if (
        pack(offer.pack) !== pack(item.pack) ||
        normalize(offer.variant) !== variant
      )
        continue;
      // An item is never swapped for another listing at its own store.
      const movable =
        original === offer ||
        !(provider === item.provider || needsReview(item));
      if (quoteAge(offer.observedAt, now).stale) {
        old.add(provider);
        if (movable && !stale.includes(item.key)) stale.push(item.key);
        continue;
      }
      if (
        !offer.available ||
        !/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/.test(offer.priceInr)
      )
        continue;
      const cost = paise(offer.priceInr) * item.quantity;
      if (!cost) continue;
      cheapest.set(provider, Math.min(cost, cheapest.get(provider) ?? cost));
      if (original === offer) own = cost;
      const prior = choices.get(provider);
      if (
        movable &&
        (!prior ||
          cost < prior.cost ||
          (cost === prior.cost && offer.productId < prior.offer.productId))
      )
        choices.set(provider, { cost, offer });
    }
    current = current === null || own === null ? null : current + own;
    for (const [provider, cost] of cheapest) {
      const { items, paise } = listed.get(provider) ?? { items: 0, paise: 0 };
      listed.set(provider, { items: items + 1, paise: paise + cost });
    }
    for (const [provider, { cost, offer }] of choices) {
      const { paise, assignments } = able.get(provider) ?? {
        paise: 0,
        assignments: [],
      };
      able.set(provider, {
        paise: paise + cost,
        assignments: [...assignments, { item, offer }],
      });
    }
  }
  const compared: Provider[] = [];
  const left: LeftOut[] = [];
  for (const provider of PROVIDERS) {
    const { items, paise } = listed.get(provider) ?? { items: 0, paise: 0 };
    const count = `${items} of ${cart.length} ${cart.length === 1 ? "item" : "items"}`;
    const reason = unconfirmed.includes(provider)
      ? "location not confirmed"
      : clash.has(provider)
        ? "prices from two branches"
        : items < cart.length
          ? old.has(provider)
            ? "prices out of date"
            : here.some((o) => o.later && o.provider === provider)
              ? "later delivery"
              : count
          : belowMinimum(fees[provider], paise)
            ? "order too small"
            : undefined;
    if (!reason) compared.push(provider);
    else
      left.push({
        provider,
        reason,
        sure:
          reason !== count &&
          connected.includes(provider) &&
          quotes.some((offer) => offer.provider === provider),
      });
  }
  // With equal sums the cart's own store stays, then the first in our list.
  const [first] = compared
    .flatMap((provider) => {
      const sum = able.get(provider);
      return sum?.assignments.length === cart.length
        ? [{ provider, itemsPaise: sum.paise, assignments: sum.assignments }]
        : [];
    })
    .sort(
      (a, b) =>
        a.itemsPaise - b.itemsPaise ||
        Number(cart.some((item) => item.provider === b.provider)) -
          Number(cart.some((item) => item.provider === a.provider)),
    );
  const best: BasketPlan | undefined = first && {
    ...first,
    minimumNote: minimumNote(
      STORES[first.provider].name,
      fees[first.provider],
      first.itemsPaise,
    ),
  };
  return {
    /** The sum of the cart's own prices now, or null if one of them doesn't count. */
    current,
    best,
    stale,
    // An item's own store can list the same thing for less. Then its sum could be lower, so nothing is called the lowest.
    lowest:
      best &&
      compared.every((p) => (listed.get(p)?.paise ?? 0) >= best.itemsPaise)
        ? lowestSum(compared.length)
        : undefined,
    left,
  };
}

/** Another store is only named if the whole cart's items cost less there than in the cart as it is filled. */
export const isNamed = (
  cart: readonly Pick<CartItem, "provider">[],
  { best, current, lowest }: ReturnType<typeof optimizeBasket>,
) =>
  !!best &&
  (cart.every((item) => item.provider === best.provider) ||
    (!!lowest && current !== null && best.itemsPaise < current));
