import { lowestOf } from "./basket/fees.ts";
import { mediaUrl, type Provider, type ReviewItem, STORES } from "./capture.ts";
import { type CartItem, paise } from "./cart.ts";
import { packSize, quoteAge, unitPrice } from "./quotes.ts";
import type { PackGroup } from "./search.ts";
import {
  availableQuantity,
  comes,
  type ProductPacks,
  searchedSize,
  UNCONFIRMED,
} from "./shopping.ts";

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

/**
 * Lowest confirmed quick price; `unconfirmed` stores may serve another area. Pass none to read a price for display only.
 * With `later` it is the lowest of the prices that come later, which is only ever shown.
 */
export function lowest(
  pack: PackGroup,
  now: Date,
  unconfirmed: readonly Provider[],
  later = false,
) {
  const offers = pack.items
    .filter(
      (item) =>
        !!item.later === later &&
        current(item, now) &&
        !unconfirmed.includes(item.provider),
    )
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

/** The price a card shows: a quick one, else one that comes later. A confirmed area goes first in both. */
export function shownPrice(
  pack: PackGroup,
  now: Date,
  unconfirmed: readonly Provider[],
) {
  return (
    lowest(pack, now, unconfirmed) ??
    lowest(pack, now, []) ??
    lowest(pack, now, unconfirmed, true) ??
    lowest(pack, now, [], true)
  );
}

/**
 * The one rule for calling a pack's lowest price "Lowest": plainly only if every store in the app has answered for a
 * confirmed area, with the number of stores compared if some are left out or a price has gone out of
 * date, and not at all if fewer than two could be compared.
 */
export function lowestClaim(
  pack: PackGroup,
  now: Date,
  connected: readonly Provider[],
  missing: readonly Provider[],
  unconfirmed: readonly Provider[],
) {
  const low = lowest(pack, now, unconfirmed);
  if (!low) return undefined;
  return lowestOf(
    low.others + 1,
    connected.length > 1 &&
      !missing.length &&
      !unconfirmed.length &&
      !pack.items.some((item) => item.available && !current(item, now)),
    (lowest(pack, now, unconfirmed, true)?.pricePaise ?? Infinity) <
      low.pricePaise,
  );
}

export function sortProducts(
  products: readonly ProductPacks[],
  sort: Sort,
  now: Date,
  unconfirmed: readonly Provider[],
) {
  if (sort === "Relevance") return [...products];
  const key = ({ packs: [pack] }: ProductPacks) => {
    const best = pack && lowest(pack, now, unconfirmed);
    const low = pack && shownPrice(pack, now, unconfirmed);
    if (!pack || !low) return { after: 3, value: Infinity };
    if (sort === "Quantity")
      return { after: 0, value: packSize(pack.pack)?.quantity ?? Infinity };
    return {
      after: best ? 0 : low.item.later ? 2 : 1,
      value: sort === "Price" ? low.pricePaise : (low.unit?.rate ?? Infinity),
    };
  };
  return products
    .map((product, index) => ({ product, index, ...key(product) }))
    .sort((a, b) => a.after - b.after || a.value - b.value || a.index - b.index)
    .map(({ product }) => product);
}

/**
 * Cards already shown keep their place and their pack, so a store that answers late can't put another product or pack
 * under a finger. New ones follow. A pack gives way if no store has it in stock with quick delivery, or once to the size named in the search,
 * but not while the product is in the cart: ADD or a pack's "+" would become another pack's "+".
 */
export function keepPlaces(
  products: readonly ProductPacks[],
  shown: readonly ProductPacks[],
  query: string,
  cart: readonly CartItem[],
) {
  const searched = searchedSize(query);
  const inStock = (pack: PackGroup) =>
    pack.items.some((item) => item.available && !item.later);
  const place = new Map(shown.map(({ key }, index) => [key, index]));
  const at = ({ key }: ProductPacks) => place.get(key) ?? shown.length;
  // Matching products across stores writes "500 ml" as "500ml".
  const size = (pack?: PackGroup) => pack?.pack.replace(/\s+/g, "");
  return products
    .map((product) => {
      const was = size(shown[at(product)]?.packs[0]);
      const kept = product.packs.find((entry) => size(entry) === was);
      if (!kept || !inStock(kept)) return product;
      const pack =
        (!searched?.(kept.pack) &&
          !productLines(cart, product).length &&
          product.packs.find((p) => searched?.(p.pack) && inStock(p))) ||
        kept;
      const others = product.packs.filter((entry) => entry !== pack);
      return { ...product, packs: [pack, ...others] };
    })
    .sort((a, b) => at(a) - at(b));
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

/** Cart lines for this product in any pack, oldest first. */
export function productLines(
  cart: readonly CartItem[],
  { packs }: ProductPacks,
) {
  return cart.filter((line) =>
    packs.some(
      ({ items: [item] }) => item && cartLines([line], item, line.pack).length,
    ),
  );
}

export type StoreOption = {
  provider: Provider;
  item?: ReviewItem;
  deltaPaise?: number;
  /** Why it can't be added. */
  reason?: string;
  /** `reason` is that it comes later: its price still shows. */
  slow?: true;
};

export function storeOptions(
  pack: PackGroup,
  connected: readonly Provider[],
  unconfirmed: readonly Provider[],
  cart: readonly CartItem[],
  now: Date,
): StoreOption[] {
  const low = lowest(pack, now, unconfirmed);
  const after = ({ provider }: StoreOption) =>
    Number(unconfirmed.includes(provider));
  const amount = ({ item, reason }: StoreOption) =>
    item && !reason ? paise(item.priceInr) : 0;
  return connected
    .map((provider): StoreOption => {
      const offers = pack.items.filter((item) => item.provider === provider);
      const item = offers
        .filter((offer) => current(offer, now))
        .sort(
          (a, b) =>
            Number(!!a.later) - Number(!!b.later) ||
            paise(a.priceInr) - paise(b.priceInr),
        )[0];
      const shown = item ?? offers[0];
      const reason = !shown
        ? unconfirmed.includes(provider)
          ? UNCONFIRMED
          : "Not found for this pack"
        : !shown.available
          ? "Out of stock"
          : !item
            ? "Price outdated"
            : item.later
              ? comes(item)
              : !availableQuantity(cart, item)
                ? `Cart limit or another ${STORES[provider].name} branch`
                : undefined;
      return {
        provider,
        ...(shown ? { item: shown } : {}),
        ...(reason ? { reason } : {}),
        ...(item?.later ? { slow: true as const } : {}),
        ...(!reason && item && low && !unconfirmed.includes(provider)
          ? { deltaPaise: paise(item.priceInr) - low.pricePaise }
          : {}),
      };
    })
    .sort(
      (a, b) =>
        Number(!!a.reason) - Number(!!b.reason) ||
        Number(!a.slow) - Number(!b.slow) ||
        after(a) - after(b) ||
        amount(a) - amount(b) ||
        connected.indexOf(a.provider) - connected.indexOf(b.provider),
    );
}

// shortcut: brand = the label's first word (two for a few known names); upgrade when parsers capture brand.
const TWO_WORD = [
  "mother dairy",
  "country delight",
  "farm fresh",
  "tata sampann",
];
export function brandOf(label: string) {
  const words = label.trim().split(/\s+/);
  const two = words.slice(0, 2).join(" ");
  return TWO_WORD.includes(two.toLowerCase()) ? two : (words[0] ?? "");
}

function productBrand(product: ProductPacks) {
  const first = product.packs[0]?.items[0];
  return first?.brand ?? brandOf(first?.label ?? "");
}

export function brands(products: readonly ProductPacks[]) {
  const counts = new Map<string, number>();
  for (const product of products) {
    const name = productBrand(product);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }));
}

export function byBrand(products: readonly ProductPacks[], brand?: string) {
  return brand
    ? products.filter((product) => productBrand(product) === brand)
    : [...products];
}

export type Suggestion = {
  provider?: Provider;
  text: string;
  kind: "recent" | "product" | "grocery";
  image?: string | number;
};

/** Up to six matches for the typed words from recent searches, local groceries and products already seen. */
export function suggest(
  draft: string,
  recent: readonly string[],
  groceries: readonly { name: string; image: number }[],
  seen: readonly { label: string; provider: Provider; imageUrl?: string }[],
) {
  const typed = text(draft).split(" ").filter(Boolean);
  const hit = (value: string) => {
    const words = text(value).split(" ");
    return typed.every((part) => words.some((word) => word.startsWith(part)));
  };
  const out: Suggestion[] = [];
  const add = (item: Suggestion) => {
    if (
      out.length < 6 &&
      !out.some((entry) => text(entry.text) === text(item.text))
    )
      out.push(item);
  };
  for (const query of recent)
    if (!typed.length || hit(query)) add({ text: query, kind: "recent" });
  if (!typed.length) return out;
  for (const item of groceries)
    if (hit(item.name))
      add({
        text: item.name.toLowerCase(),
        kind: "grocery",
        image: item.image,
      });
  for (const item of seen)
    if (hit(item.label)) {
      const image = mediaUrl(item.provider, item.imageUrl);
      add({
        text: item.label,
        kind: "product",
        ...(image ? { image, provider: item.provider } : {}),
      });
    }
  return out;
}
