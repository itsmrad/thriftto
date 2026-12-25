import { lowestOf } from "./basket/fees.ts";
import { mediaUrl, type Provider, type ReviewItem, STORES } from "./capture.ts";
import { type CartItem, paise } from "./cart.ts";
import { packKey, packSize, quoteAge, unitPrice } from "./quotes.ts";
import { asOffer, type Named, sameName } from "./same-product.ts";
import { type PackGroup, searchText } from "./search.ts";
import {
  availableQuantity,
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

/** Lowest confirmed price; `unconfirmed` stores may serve another area. Pass none to read a price for display only. */
export function lowest(
  pack: PackGroup,
  now: Date,
  unconfirmed: readonly Provider[],
) {
  const offers = pack.items
    .filter(
      (item) => current(item, now) && !unconfirmed.includes(item.provider),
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
  /** Not what was searched for, so no lowest price for it. */
  close = false,
) {
  const low = lowest(pack, now, unconfirmed);
  if (!low || close) return undefined;
  return lowestOf(
    low.others + 1,
    connected.length > 1 &&
      !missing.length &&
      !unconfirmed.length &&
      !pack.items.some((item) => item.available && !current(item, now)),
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
    const low = best ?? (pack && lowest(pack, now, []));
    if (!pack || !low) return { after: 2, value: Infinity };
    if (sort === "Quantity")
      return { after: 0, value: packSize(pack.pack)?.quantity ?? Infinity };
    return {
      after: best ? 0 : 1,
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
 * under a finger. New ones follow. A pack gives way if no store has it in stock, or once to the size named in the search,
 * but not while the product is in the cart: ADD or a pack's "+" would become another pack's "+".
 * A late store can also join two cards or part one. The card with the offer that was on show is then the one that stays,
 * with its key, so an open sheet stays with it too.
 */
export function keepPlaces(
  products: readonly ProductPacks[],
  shown: readonly ProductPacks[],
  query: string,
  cart: readonly CartItem[],
) {
  const searched = searchedSize(query);
  const inStock = (pack: PackGroup) =>
    pack.items.some((item) => item.available);
  const offers = ({ packs }: ProductPacks) =>
    packs.flatMap((pack) =>
      pack.items.map(
        (item) =>
          `${item.provider}:${item.productId}:${packKey(item.pack)}:${item.label}`,
      ),
    );
  const having = new Map(
    products.flatMap((product) =>
      offers(product).map((offer) => [offer, product] as const),
    ),
  );
  const place = new Map<ProductPacks, number>();
  const taken = new Set<string>();
  const byKey = new Map(products.map((product) => [product.key, product]));
  const keep = (find: (card: ProductPacks) => ProductPacks | undefined) => {
    for (const [index, card] of shown.entries()) {
      const product = taken.has(card.key) ? undefined : find(card);
      if (!product || place.has(product)) continue;
      place.set(product, index);
      taken.add(card.key);
    }
  };
  keep((card) => having.get(offers(card)[0] ?? ""));
  keep((card) => byKey.get(card.key));
  keep((card) => {
    const next = offers(card).find((offer) => {
      const product = having.get(offer);
      return product && !place.has(product);
    });
    return having.get(next ?? "");
  });
  const keyFor = (product: ProductPacks) => {
    const index = place.get(product);
    let key = (index === undefined ? undefined : shown[index]?.key) ?? "";
    if (index !== undefined) return key;
    for (key = product.key; taken.has(key); ) key += "+";
    taken.add(key);
    return key;
  };
  const at = (product: ProductPacks) => place.get(product) ?? shown.length;
  // The heading's text may change: "500ml" after stores are matched, "1000 ml" for "1 l".
  const size = (pack?: PackGroup) => pack && packKey(pack.pack);
  return products
    .map((product) => {
      const index = at(product);
      const named = { ...product, key: keyFor(product) };
      const was = size(shown[index]?.packs[0]);
      const kept = product.packs.find((entry) => size(entry) === was);
      if (!kept || !inStock(kept)) return { index, product: named };
      const pack =
        (!searched?.(kept.pack) &&
          !productLines(cart, product).length &&
          product.packs.find((p) => searched?.(p.pack) && inStock(p))) ||
        kept;
      const others = product.packs.filter((entry) => entry !== pack);
      return { index, product: { ...named, packs: [pack, ...others] } };
    })
    .sort((a, b) => a.index - b.index)
    .map(({ product }) => product);
}

/** Cart lines for this exact product and pack, oldest first. */
export function cartLines(
  cart: readonly CartItem[],
  item: Named,
  pack: string,
) {
  return cart.filter(
    (entry) =>
      packKey(entry.pack) === packKey(pack) &&
      sameName(asOffer(entry, item), item),
  );
}

/** Cart lines for any store's offer of this pack, oldest first. */
export const packLines = (cart: readonly CartItem[], pack: PackGroup) =>
  cart.filter((line) =>
    pack.items.some((item) => cartLines([line], item, pack.pack).length),
  );

/** Cart lines for this product in any pack, oldest first. */
export function productLines(
  cart: readonly CartItem[],
  { packs }: ProductPacks,
) {
  return cart.filter((line) =>
    packs.some(({ items }) =>
      items.some((item) => cartLines([line], item, line.pack).length),
    ),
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
        .sort((a, b) => paise(a.priceInr) - paise(b.priceInr))[0];
      const shown = item ?? offers[0];
      const reason = !shown
        ? unconfirmed.includes(provider)
          ? UNCONFIRMED
          : "Not found for this pack"
        : !shown.available
          ? "Out of stock"
          : !item
            ? "Price outdated"
            : !availableQuantity(cart, item)
              ? `Cart limit or another ${STORES[provider].name} branch`
              : undefined;
      return {
        provider,
        ...(shown ? { item: shown } : {}),
        ...(reason ? { reason } : {}),
        ...(!reason && item && low && !unconfirmed.includes(provider)
          ? { deltaPaise: paise(item.priceInr) - low.pricePaise }
          : {}),
      };
    })
    .sort(
      (a, b) =>
        Number(!!a.reason) - Number(!!b.reason) ||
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
        text: searchText(item.label),
        kind: "product",
        ...(image ? { image, provider: item.provider } : {}),
      });
    }
  return out;
}
