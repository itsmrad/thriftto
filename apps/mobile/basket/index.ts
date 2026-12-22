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
  claim,
  FEE_CONFIG,
  type FeeState,
  feeState,
  feesFor,
  freeAt,
  minimumNote,
  rupees,
  type StoreFees,
} from "./fees.ts";

export {
  claim,
  FEE_CONFIG,
  feeNote,
  feesFor,
  type Minimum,
  type StoreFees,
} from "./fees.ts";
export { planRecheck, startRecheck } from "./recheck.ts";

type Assignment = { item: CartItem; offer: ReviewItem };
type Choice = Assignment & { store: number; cost: number };
export type Rules = Record<Provider, StoreFees>;
export type BasketPlan = {
  assignments: Assignment[];
  orders: {
    provider: Provider;
    itemsPaise: number;
    feesPaise: number | null;
    feeState: FeeState;
    freeAtPaise: number | null;
    /** Below a minimum order the store has named. */
    minimumNote: string | undefined;
  }[];
  totalPaise: number | null;
};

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

function plan(choices: readonly Choice[], rules: Rules): BasketPlan {
  const sums = new Map<Provider, number>();
  for (const { offer, cost } of choices)
    sums.set(offer.provider, (sums.get(offer.provider) ?? 0) + cost);
  const orders = [...sums].map(([provider, itemsPaise]) => ({
    provider,
    itemsPaise,
    feesPaise: feesFor(rules[provider], itemsPaise),
    feeState: feeState(rules[provider], itemsPaise),
    freeAtPaise: freeAt(rules[provider], itemsPaise),
    minimumNote: minimumNote(
      STORES[provider].name,
      rules[provider].bill?.minimum,
      itemsPaise,
    ),
  }));
  return {
    assignments: choices.map(({ item, offer }) => ({ item, offer })),
    orders,
    totalPaise: orders.reduce<number | null>(
      (total, o) =>
        total === null ||
        o.feesPaise === null ||
        belowMinimum(rules[o.provider], o.itemsPaise)
          ? null
          : total + o.itemsPaise + o.feesPaise,
      0,
    ),
  };
}

function solve(
  rows: Choice[][],
  stores: Provider[],
  rules: Rules,
  maxOrders: number,
  current: BasketPlan | null,
) {
  let best = current && current.orders.length <= maxOrders ? current : null;
  let limit = best?.totalPaise ?? Infinity;
  let exact = true;
  let budget = 50000;
  const candidates = [];
  for (let mask = 1; mask < 1 << stores.length; mask++) {
    const active = stores.flatMap((_, i) => (mask & (1 << i) ? [i] : []));
    if (active.length > maxOrders || active.length > rows.length) continue;
    const options = rows.map((row) => row.filter((c) => mask & (1 << c.store)));
    if (options.some((row) => !row.length)) continue;
    const cheapest = options.map((row) => row[0] as Choice);
    const seed = plan(cheapest, rules);
    if (!best || (seed.totalPaise ?? Infinity) < limit) {
      best = seed;
      limit = seed.totalPaise ?? Infinity;
    }
    const lower = cheapest.reduce((sum, c) => sum + c.cost, 0);
    if (lower < limit) candidates.push({ active, options, lower });
  }
  const sums = stores.map(() => 0);
  const rates = stores.map((p) => ({ ...rules[p], bill: undefined }));
  // A bill holds for one item total only, so its fee may lie below what the estimate allows.
  const bills = stores.map((p) => {
    const at = rules[p].bill?.itemsPaise ?? null;
    const fee = at === null ? null : feesFor(rules[p], at);
    return at === null || fee === null ? undefined : { at, fee };
  });
  const paidRates = rates.map((rule) =>
    feesFor(rule, (rule.freeAtPaise ?? 0) - 1),
  );
  const path: Choice[] = [];
  for (const { active, options, lower } of candidates.sort(
    (a, b) => a.lower - b.lower,
  )) {
    if (lower >= limit) break;
    // The most each line can add to each store. Rows are sorted by cost, so the last one wins.
    const most = options.map(
      (row) => new Map(row.map((c) => [c.store, c.cost])),
    );
    const remaining = stores.map((_, s) =>
      most.reduce((sum, row) => sum + (row.get(s) ?? 0), 0),
    );
    function search(i: number, floor: number) {
      if (floor >= limit || !exact) return;
      if (--budget < 0) {
        exact = false;
        return;
      }
      let bound = floor;
      let required = 0;
      for (const s of active) {
        const potential = (sums[s] ?? 0) + (remaining[s] ?? 0);
        if (!potential || belowMinimum(rules[stores[s] as Provider], potential))
          return;
        const rule = rates[s] as StoreFees;
        const bill = bills[s];
        const read =
          bill && bill.at >= (sums[s] ?? 0) && bill.at <= potential
            ? bill.fee
            : Infinity;
        const minimum = Math.min(feesFor(rule, potential) ?? Infinity, read);
        if (minimum === Infinity) return;
        bound += minimum;
        if (bound >= limit) return;
        const threshold = rule.freeAtPaise ?? 0;
        const paid = paidRates[s];
        required += Math.max(
          sums[s] ?? 0,
          paid != null && floor + Math.min(paid, read) >= limit ? threshold : 0,
        );
      }
      if (required + bound - floor >= limit) return;
      const row = options[i];
      if (!row) {
        const result = plan(path, rules);
        if (result.totalPaise !== null && result.totalPaise < limit) {
          limit = result.totalPaise;
          best = result;
        }
        return;
      }
      const costs = most[i] ?? [];
      for (const [s, cost] of costs) remaining[s] = (remaining[s] ?? 0) - cost;
      for (const c of row) {
        path[i] = c;
        sums[c.store] = (sums[c.store] ?? 0) + c.cost;
        search(i + 1, floor + c.cost - (row[0] as Choice).cost);
        sums[c.store] = (sums[c.store] ?? 0) - c.cost;
      }
      for (const [s, cost] of costs) remaining[s] = (remaining[s] ?? 0) + cost;
    }
    search(0, lower);
  }
  return { best, exact };
}

export function optimizeBasket({
  cart,
  offers,
  connected,
  unconfirmed,
  now,
  maxOrders = 3,
  fees = FEE_CONFIG.stores,
}: {
  cart: readonly CartItem[];
  offers: readonly ReviewItem[];
  connected: readonly Provider[];
  unconfirmed: readonly Provider[];
  now: Date;
  maxOrders?: number;
  fees?: Rules;
}) {
  const stores = PROVIDERS.filter(
    (p) => connected.includes(p) && !unconfirmed.includes(p),
  );
  const pin = cart[0]?.pin;
  const latest = new Map<string, ReviewItem>();
  const quotes = [
    ...latestQuotes(offers.filter((o) => o.pin === pin)).values(),
  ];
  for (const provider of stores) {
    const candidates = quotes.filter((o) => o.provider === provider);
    const branches = new Set(
      cart
        .filter((i) => i.provider === provider && i.storeId)
        .map((i) => i.storeId),
    );
    if (!branches.size) for (const o of candidates) branches.add(o.storeId);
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
  const currentChoices: Choice[] = [];
  const rows = cart.map((item) => {
    if (item.pin !== pin) return [];
    if (pin && quoteAge(item.observedAt, now).stale) {
      stale.push(item.key);
      return [];
    }
    const row = new Map<string, Choice>();
    if (
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > MAX_QUANTITY
    )
      return [];
    const original = latest.get(item.key);
    const variant = normalize(item.variant ?? original?.variant ?? item.label);
    for (const offer of byLabel.get(normalize(item.label)) ?? []) {
      const store = stores.indexOf(offer.provider);
      if (
        store < 0 ||
        pack(offer.pack) !== pack(item.pack) ||
        normalize(offer.variant) !== variant
      )
        continue;
      if (
        (needsReview(item) ||
          item.pinned ||
          offer.provider === item.provider) &&
        original !== offer
      )
        continue;
      if (quoteAge(offer.observedAt, now).stale) {
        if (!stale.includes(item.key)) stale.push(item.key);
        continue;
      }
      if (
        !offer.available ||
        !/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/.test(offer.priceInr)
      )
        continue;
      const cost = paise(offer.priceInr) * item.quantity;
      if (!cost) continue;
      const c = { item, offer, cost, store };
      if (original === offer) currentChoices.push(c);
      // A dearer offer of the same store may lift its order to free delivery, so each price stays.
      const key = `${store}:${cost}`;
      const prior = row.get(key);
      if (!prior || offer.productId < prior.offer.productId) row.set(key, c);
    }
    return [...row.values()].sort(
      (a, b) => a.cost - b.cost || a.store - b.store,
    );
  });
  const current =
    currentChoices.length === cart.length ? plan(currentChoices, fees) : null;
  const { best, exact } = solve(
    rows,
    stores,
    fees,
    Number.isInteger(maxOrders) ? maxOrders : 0,
    current,
  );
  // A store with unknown fees is in no plan, so say so when its items alone cost less than the best one.
  const floor = rows.reduce((sum, row) => sum + (row[0]?.cost ?? 0), 0);
  const total = best?.totalPaise ?? null;
  const uncompared = stores.filter(
    (p, s) =>
      total !== null &&
      !best?.orders.some((order) => order.provider === p) &&
      rows.some((row) => {
        const c = row.find(({ store }) => store === s);
        return (
          c &&
          floor + c.cost - (row[0]?.cost ?? 0) < total &&
          feesFor({ ...fees[p], bill: undefined }, c.cost) === null
        );
      }),
  );
  const states = best?.orders.map((order) => order.feeState) ?? [];
  const lowest =
    exact && total !== null && !uncompared.length
      ? // Any other plan is an estimate, because a bill holds for one item total.
        claim(
          rows.some((row) => row.length > 1)
            ? [...states, "estimated"]
            : states,
        )?.lowest
      : undefined;
  const savingsPaise =
    current?.totalPaise != null && best?.totalPaise != null
      ? current.totalPaise - best.totalPaise
      : null;
  const difference =
    current && savingsPaise
      ? claim([
          ...states,
          ...current.orders.map((o) => o.feeState),
        ])?.difference(`${rupees(savingsPaise)} less than your cart now`)
      : undefined;
  const actions: string[] = [];
  const nudges: string[] = [];
  if (best && difference && savingsPaise !== null && savingsPaise > 0) {
    const moves = best.assignments.filter(
      ({ item, offer }) => item.provider !== offer.provider,
    );
    const reached = best.orders.filter((o) => {
      const before = current?.orders.find((b) => b.provider === o.provider);
      return (
        o.freeAtPaise !== null &&
        o.itemsPaise >= o.freeAtPaise &&
        (before?.itemsPaise ?? 0) < o.freeAtPaise
      );
    });
    const text = moves
      .map(
        ({ item, offer }) =>
          `Move ${item.label} ${item.pack} ×${item.quantity} from ${STORES[item.provider].name} to ${STORES[offer.provider].name}`,
      )
      .join("; ");
    actions.push(
      `${text}. ${difference}${reached.length ? ` Estimated free delivery on ${reached.map((o) => STORES[o.provider].name).join(", ")}.` : ""}`,
    );
  }
  for (const order of best?.orders ?? []) {
    if (order.freeAtPaise === null || order.feesPaise === null) continue;
    const gap = order.freeAtPaise - order.itemsPaise;
    const after = feesFor(fees[order.provider], order.freeAtPaise);
    if (gap > 0 && after !== null && gap < order.feesPaise - after)
      nudges.push(
        `Add ${rupees(gap)} more on ${STORES[order.provider].name} for free delivery, by our estimate.`,
      );
  }
  return {
    current,
    best,
    stale,
    savingsPaise,
    difference,
    lowest,
    uncompared: uncompared.length
      ? `Not compared, fees not known: ${uncompared.map((p) => STORES[p].name).join(", ")}.`
      : undefined,
    actions,
    nudges,
    exact,
  };
}
