import { PROVIDERS, type Provider } from "../capture.ts";

export const FEE_NOTICE = "Estimated, the store shows the final amount.";

export const rupees = (paise: number) =>
  `₹${(paise / 100).toFixed(paise % 100 ? 2 : 0)}`;

export type FeeKind = "delivery" | "handling" | "smallCart" | "other";
export type FeeState = "read" | "estimated" | "unknown";
export type FeeLine =
  | { state: "read"; paise: number; observedAt: string }
  | { state: "estimated"; paise: number }
  | { state: "unknown"; paise: null };

/** Known: the store takes no smaller order. Unclear: it names an amount, but not whether a smaller order is refused. */
export type Minimum =
  { state: "known" | "unclear"; paise: number } | { state: "unknown" };

/**
 * What one real store cart showed. Nothing reads one yet. The fees hold for exactly this item total, the minimum for
 * any; whoever sets a bill must first check that it is for this PIN and branch and still fresh.
 * A null item total means the page had no bill; a null fee is one we could not read.
 */
export type CartBill = {
  observedAt: string;
  itemsPaise: number | null;
  fees: Record<FeeKind, number | null>;
  minimum: Minimum;
};

export type StoreFees = {
  estimated: true;
  asOf: string;
  source: string;
  deliveryPaise: number | null;
  freeAtPaise: number | null;
  handlingPaise: number | null;
  smallCartPaise: number | null;
  smallBelowPaise: number | null;
  smallDeliveryPaise?: number;
  /** A minimum the store was seen to name, with its own date and source. A read bill goes before it. */
  minimum?: Minimum & { asOf: string; source: string };
  bill?: CartBill | undefined;
};

function estimate(
  guide: string,
  deliveryPaise: number,
  freeAtPaise: number,
  handlingPaise: number,
  smallCartPaise: number,
): StoreFees {
  return {
    estimated: true,
    asOf: "2026-12-16",
    source: `https://rozmo.in/delivery-charges/${guide}/`,
    deliveryPaise,
    freeAtPaise,
    handlingPaise,
    smallCartPaise,
    smallBelowPaise: smallCartPaise ? 9900 : 0,
  };
}

const unknownFees = (guide: string): StoreFees => ({
  ...estimate(guide, 0, 0, 0, 0),
  deliveryPaise: null,
  freeAtPaise: null,
  handlingPaise: null,
  smallCartPaise: null,
  smallBelowPaise: null,
});

export const FEE_CONFIG = {
  version: 1,
  stores: {
    // Their real carts showed other fees than the guide, so they stay unknown until they are read from the store.
    blinkit: unknownFees("blinkit"),
    zepto: unknownFees("zepto"),
    instamart: estimate("swiggy-instamart", 3540, 14900, 1416, 2360),
    bigbasket: {
      ...estimate("bigbasket", 900, 19900, 800, 1500),
      smallDeliveryPaise: 2500,
    },
    "amazon-now": estimate("amazon-now", 3000, 14900, 0, 0),
    "flipkart-minutes": estimate("flipkart-minutes", 3000, 9900, 0, 0),
    jiomart: {
      ...estimate("jiomart-quick", 3000, 19900, 0, 0),
      // Seen in JioMart's own cart. Whether it refuses a smaller order is not known.
      minimum: {
        state: "unclear",
        paise: 19900,
        asOf: "2026-12-24",
        source: "https://www.jiomart.com/cart",
      },
    },
  } satisfies Record<Provider, StoreFees>,
};

const read = (rule: StoreFees, subtotal: number) =>
  rule.bill?.itemsPaise === subtotal ? rule.bill : undefined;

export function feeLines(
  rule: StoreFees,
  subtotal: number,
): Record<FeeKind, FeeLine> {
  const bill = read(rule, subtotal);
  const line = (paise: number | null): FeeLine =>
    paise === null
      ? { state: "unknown", paise }
      : bill
        ? { state: "read", paise, observedAt: bill.observedAt }
        : { state: "estimated", paise };
  const fees = bill?.fees ?? estimates(rule, subtotal);
  return {
    delivery: line(fees.delivery),
    handling: line(fees.handling),
    smallCart: line(fees.smallCart),
    other: line(fees.other),
  };
}

function estimates(rule: StoreFees, subtotal: number) {
  const {
    freeAtPaise,
    handlingPaise,
    smallBelowPaise,
    smallCartPaise,
    deliveryPaise,
  } = rule;
  const small = subtotal < (smallBelowPaise ?? 0);
  const penalty =
    smallBelowPaise === null && smallCartPaise !== 0
      ? null
      : small
        ? smallCartPaise
        : 0;
  const delivery =
    freeAtPaise !== null && subtotal >= freeAtPaise
      ? 0
      : freeAtPaise === null && deliveryPaise !== 0
        ? null
        : smallBelowPaise === null && rule.smallDeliveryPaise !== undefined
          ? null
          : small
            ? (rule.smallDeliveryPaise ?? deliveryPaise)
            : deliveryPaise;
  return { delivery, handling: handlingPaise, smallCart: penalty, other: null };
}

/** A guide never covers other fees, so an estimate leaves them out. A read bill must account for them. */
export function feesFor(rule: StoreFees, subtotal: number): number | null {
  const { other, ...known } = feeLines(rule, subtotal);
  const lines = Object.values(known);
  if (read(rule, subtotal)) lines.push(other);
  return lines.reduce<number | null>(
    (sum, { paise }) => (sum === null || paise === null ? null : sum + paise),
    0,
  );
}

export function feeState(rule: StoreFees, subtotal: number): FeeState {
  return feesFor(rule, subtotal) === null
    ? "unknown"
    : read(rule, subtotal)
      ? "read"
      : "estimated";
}

const LIMIT = "on items and estimated fees. Other charges not known.";

/** The one wording of "Lowest", for a price and for a basket: plain, with the number of stores compared, or none. */
export function lowestOf(count: number, all: boolean) {
  if (all) return { all, label: "Lowest", short: "Lowest" };
  return count < 2
    ? undefined
    : {
        all,
        label: `Lowest of the ${count} stores checked`,
        short: `Lowest of ${count}`,
      };
}

/**
 * The only place that decides what a comparison of baskets may say on screen or aloud. With an unknown fee it may say
 * nothing; with an estimate only with the limit; only read fees allow a plain claim.
 * `difference` wants the fee state of every order on both sides, `lowest` one for each store that was compared.
 */
export function claim(fees: readonly FeeState[]) {
  if (fees.includes("unknown")) return;
  const end = fees.every((state) => state === "read") ? "in total." : LIMIT;
  const low = lowestOf(fees.length, fees.length === PROVIDERS.length);
  return {
    lowest: low && `${low.label}${low.all ? "" : ","} ${end}`,
    difference: (text: string) => `${text} ${end}`,
  };
}

/** Where the guide says delivery is free. A read bill already shows the real delivery fee. */
export const freeAt = (rule: StoreFees, subtotal: number) =>
  read(rule, subtotal) ? null : rule.freeAtPaise;

/** Only a minimum known to stop the order counts; an unclear one is just shown. */
export const belowMinimum = (rule: StoreFees, subtotal: number) =>
  rule.bill?.minimum.state === "known" && subtotal < rule.bill.minimum.paise;

export function minimumNote(name: string, rule: StoreFees, subtotal: number) {
  const minimum = rule.bill?.minimum ?? rule.minimum;
  if (!minimum || minimum.state === "unknown" || subtotal >= minimum.paise)
    return;
  return minimum.state === "known"
    ? `${name} takes orders from ${rupees(minimum.paise)}. Add ${rupees(minimum.paise - subtotal)} more.`
    : `${name} mentions a minimum order of ${rupees(minimum.paise)}. It may refuse a smaller one.`;
}

export function feeNote(lines: readonly FeeLine[]) {
  if (lines.some((line) => line.state === "estimated"))
    return `Nov 2026 fee estimates; other fees unknown. ${FEE_NOTICE}`;
  return lines.every((line) => line.state === "read")
    ? "Fees read from your store cart. The store shows the final amount."
    : "The store shows its fees and the final amount.";
}
