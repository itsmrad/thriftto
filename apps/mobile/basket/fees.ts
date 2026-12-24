import type { Provider } from "../capture.ts";

export const rupees = (paise: number) =>
  `₹${(paise / 100).toFixed(paise % 100 ? 2 : 0)}`;

export type FeeKind = "delivery" | "handling" | "smallCart" | "other";
export type FeeLine =
  | { state: "read"; paise: number; observedAt: string }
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
  /** A minimum the store was seen to name, with its own date and source. A read bill goes before it. */
  minimum?: Minimum & { asOf: string; source: string };
  bill?: CartBill | undefined;
};

/** No store's fees are known. A price guide's were wrong in the real carts, and one cart shows them for its own total only. */
export const FEE_CONFIG = {
  version: 1,
  stores: {
    blinkit: {},
    zepto: {},
    instamart: {},
    bigbasket: {},
    "amazon-now": {},
    "flipkart-minutes": {},
    jiomart: {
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
  const line = (kind: FeeKind): FeeLine => {
    const paise = bill?.fees[kind] ?? null;
    return bill && paise !== null
      ? { state: "read", paise, observedAt: bill.observedAt }
      : { state: "unknown", paise: null };
  };
  return {
    delivery: line("delivery"),
    handling: line("handling"),
    smallCart: line("smallCart"),
    other: line("other"),
  };
}

/** Null while one of them is unknown. */
export function feesFor(rule: StoreFees, subtotal: number): number | null {
  return Object.values(feeLines(rule, subtotal)).reduce<number | null>(
    (sum, { paise }) => (sum === null || paise === null ? null : sum + paise),
    0,
  );
}

/**
 * The one wording of "Lowest" for an item's price: plain, with the number of stores compared, or none.
 * `quick`: a cheaper price that comes later stands beside it.
 */
export function lowestOf(count: number, all: boolean, quick = false) {
  const label = quick ? "Lowest quick price" : "Lowest";
  const short = quick ? "Lowest quick" : "Lowest";
  if (all) return { all, label, short };
  return count < 2
    ? undefined
    : {
        all,
        label: `${label} of the ${count} stores checked`,
        short: `${short} of ${count}`,
      };
}

/** The one claim about a whole cart: item prices alone, with the number of stores compared, or none. */
export const lowestSum = (count: number) =>
  count < 2
    ? undefined
    : `Lowest item prices for everything from one store, ${count} stores checked. Delivery and fees not included.`;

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
  return lines.every((line) => line.state === "read")
    ? "Fees read from your store cart. The store shows the final amount."
    : "The store shows its fees and the final amount.";
}
