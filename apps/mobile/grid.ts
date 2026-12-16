import { type Provider, type ReviewItem, STORES } from "./capture.ts";
import { type CartItem, paise } from "./cart.ts";
import { packSize, quoteAge, unitPrice } from "./quotes.ts";
import type { PackGroup } from "./search.ts";
import { availableQuantity, type ProductPacks } from "./shopping.ts";

export const SORTS = ["Relevance", "Price", "Unit price", "Quantity"] as const;
export type Sort = (typeof SORTS)[number];

const text = (s: string | undefined) =>
  (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** Only an in-stock quote seen in the last 30 minutes can be the lowest price. */
export function current(item: ReviewItem, now: Date) {
  return (
    item.available &&
    !quoteAge(item.observedAt, now).stale &&
    paise(item.priceInr) > 0
  );
}

export function lowest(pack: PackGroup, now: Date) {
  const offers = pack.items
    .filter((item) => current(item, now))
    .sort(
      (a, b) =>
        paise(a.priceInr) - paise(b.priceInr) ||
        a.provider.localeCompare(b.provider),
    );
  const best = offers[0];
  if (!best) return undefined;
  const value = paise(best.priceInr);
  const mrp = best.mrpInr ? paise(best.mrpInr) : 0;
  return {
    item: best,
    pricePaise: value,
    mrpPaise: mrp > value ? mrp : undefined,
    unit: unitPrice(pack.pack, value),
    others: new Set(offers.map((offer) => offer.provider)).size - 1,
  };
}

export function sortProducts(
  products: readonly ProductPacks[],
  sort: Sort,
  now: Date,
) {
  if (sort === "Relevance") return [...products];
  const key = (product: ProductPacks) => {
    const pack = product.packs[0];
    const low = pack && lowest(pack, now);
    if (!pack || !low) return Infinity;
    if (sort === "Price") return low.pricePaise;
    if (sort === "Unit price") return low.unit?.rate ?? Infinity;
    return packSize(pack.pack)?.quantity ?? Infinity;
  };
  return products
    .map((product, index) => ({ product, index, key: key(product) }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map(({ product }) => product);
}

/** Cart lines for this exact product and pack, oldest first. */
export function cartLines(
  cart: readonly CartItem[],
  item: Pick<ReviewItem, "label" | "variant">,
  pack: string,
) {
  return cart.filter(
    (entry) =>
      text(entry.label) === text(item.label) &&
      text(entry.pack) === text(pack) &&
      (entry.variant === undefined ||
        text(entry.variant) === text(item.variant)),
  );
}

export type StoreOption = {
  provider: Provider;
  item?: ReviewItem;
  deltaPaise?: number;
  reason?: string;
};

export function storeOptions(
  pack: PackGroup,
  connected: readonly Provider[],
  cart: readonly CartItem[],
  now: Date,
): StoreOption[] {
  const low = lowest(pack, now);
  return connected
    .map((provider): StoreOption => {
      const offers = pack.items.filter((item) => item.provider === provider);
      const item = offers
        .filter((offer) => current(offer, now))
        .sort((a, b) => paise(a.priceInr) - paise(b.priceInr))[0];
      const shown = item ?? offers[0];
      const reason = !shown
        ? "Not found for this pack"
        : !shown.available
          ? "Out of stock"
          : !item
            ? "Price older than 30 min"
            : !availableQuantity(cart, item)
              ? `Cart limit or another ${STORES[provider].name} branch`
              : undefined;
      return {
        provider,
        ...(shown ? { item: shown } : {}),
        ...(reason ? { reason } : {}),
        ...(!reason && item && low
          ? { deltaPaise: paise(item.priceInr) - low.pricePaise }
          : {}),
      };
    })
    .sort(
      (a, b) =>
        Number(!!a.reason) - Number(!!b.reason) ||
        (a.deltaPaise ?? 0) - (b.deltaPaise ?? 0) ||
        connected.indexOf(a.provider) - connected.indexOf(b.provider),
    );
}
