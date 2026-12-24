// Myntra.com list and product pages, read from `window.__myx`. Runs inside the
// store page, so core is imported for types only. Seen: one category page, one
// typed search and one product page. A phone layout and an empty result are not.
import type {
  IsoTime,
  Offer,
  PageFlag,
  PageRead,
  Variant,
} from "@thriftto/core/shop";

export type MyntraRead =
  | { state: "ok"; data: PageRead; at: IsoTime }
  | { state: "needs-user"; why: "sign-in" }
  | { state: "blocked" }
  | { state: "changed"; code: string };

/** Page data: own, plain values only. A getter is never run. */
const own = (value: unknown, key: string | number): unknown =>
  value && typeof value === "object"
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;

const list = (value: unknown, max: number): unknown[] =>
  Array.isArray(value)
    ? Array.from({ length: Math.min(value.length, max) }, (_, i) =>
        own(value, i),
      )
    : [];

/** The only places that know the names in `window.__myx`. */
function listIn(state: unknown) {
  const search = own(state, "searchData");
  const results = own(search, "results");
  return {
    uri: own(own(search, "seo"), "uri"),
    rows: [
      ...list(own(results, "products"), 200).map((raw) => ({ raw, ad: false })),
      ...list(own(results, "plaProducts"), 100).map((raw) => ({
        raw,
        ad: true,
      })),
    ],
  };
}

function fields(raw: unknown) {
  const coupon = own(own(raw, "couponData"), "couponDescription");
  const sizes = own(raw, "sizes");
  return {
    id: own(raw, "productId"),
    brand: own(raw, "brand"),
    fullName: own(raw, "product"),
    cardName: own(raw, "additionalInfo"),
    price: own(raw, "price"),
    mrp: own(raw, "mrp"),
    couponPrice: own(coupon, "bestPrice"),
    rating: own(raw, "rating"),
    ratingCount: own(raw, "ratingCount"),
    sizes: typeof sizes === "string" ? sizes.slice(0, 1000).split(",") : [],
    inventory: list(own(raw, "inventoryInfo"), 60).map((size) => ({
      label: own(size, "label"),
      available: own(size, "available"),
    })),
    image: own(raw, "searchImage"),
    isAd: own(raw, "isPLA"),
  };
}

function productIn(state: unknown) {
  const item = own(state, "pdpData");
  const price = own(item, "price");
  const ratings = own(item, "ratings");
  const image = list(
    own(list(own(own(item, "media"), "albums"), 1)[0], "images"),
    1,
  )[0];
  return {
    id: own(item, "id"),
    name: own(item, "name"),
    brand: own(own(item, "brand"), "name"),
    colour: own(item, "baseColour"),
    price: own(price, "discounted"),
    mrp: own(price, "mrp") ?? own(item, "mrp"),
    outOfStock: own(own(item, "flags"), "outOfStock"),
    sizes: list(own(item, "sizes"), 60).map((size) => ({
      label: own(size, "label"),
      available: own(size, "available"),
      price: own(own(size, "selectedSeller"), "discountedPrice"),
    })),
    seller: own(own(item, "selectedSeller"), "sellerName"),
    rating: own(ratings, "averageRating"),
    ratingCount: own(ratings, "totalCount"),
    image: own(image, "secureSrc") ?? own(image, "src"),
  };
}

type Fields = ReturnType<typeof fields>;

function idOf(value: unknown): string | null {
  const id = typeof value === "number" ? String(value) : value;
  return typeof id === "string" && /^[1-9]\d{4,9}$/.test(id) ? id : null;
}

/** One line without control or direction marks, which core text refuses. */
function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .slice(0, 1000)
    .replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

/** A name is cut, never through a surrogate pair. */
const cut = (value: string | null) =>
  value
    ?.slice(0, 300)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim() || null;

/** A value too long for its field is unread, not cut. */
function upTo(max: number, value: unknown): string | null {
  const text = clean(value);
  return text && text.length <= max ? text : null;
}

/** Rupees as a number. Text, zero and part paise are no price. */
function paise(value: unknown): number | null {
  if (typeof value !== "number" || !(value > 0)) return null;
  const amount = Math.round(value * 100);
  return Number.isSafeInteger(amount) && Math.abs(value * 100 - amount) < 1e-6
    ? amount
    : null;
}

/** Myntra's picture host only, always over https. */
function picture(value: unknown): string | null {
  // "($width)" marks an address still to be filled in.
  if (typeof value !== "string" || value.length > 2048 || value.includes("($"))
    return null;
  let url: URL;
  try {
    url = new URL(value.replace(/^http:/, "https:"));
  } catch {
    return null;
  }
  return url.protocol === "https:" &&
    url.hostname === "assets.myntassets.com" &&
    !url.username &&
    !url.password &&
    !url.port &&
    !/\.svgz?$/i.test(url.pathname)
    ? url.origin + url.pathname
    : null;
}

function rating(outOf5: unknown, count: unknown): Offer["rating"] {
  return typeof outOf5 === "number" && outOf5 > 0 && outOf5 <= 5
    ? {
        outOf5,
        count:
          typeof count === "number" && Number.isSafeInteger(count) && count >= 0
            ? count
            : null,
      }
    : null;
}

/** Said only when every size of the card is listed: one proves nothing of the rest. */
function listStock({ sizes, inventory }: Fields): boolean | null {
  const known = new Map(inventory.map((s) => [s.label, s.available]));
  const all = sizes.map((size) => known.get(size));
  if (!all.length || all.some((a) => typeof a !== "boolean")) return null;
  return all.includes(true);
}

/** Everything a page does not say starts as null. */
function offer(
  id: string,
  page: "search" | "product",
  at: IsoTime,
  title: string,
  read: Partial<Offer> & { brand: unknown; colour?: unknown },
): Offer {
  const { brand, colour, ...said } = read;
  const price = said.pricePaise ?? null;
  const mrp = said.mrpPaise ?? null;
  return {
    variantText: null,
    variants: null,
    imageUrl: null,
    attributes: {
      brand: upTo(128, brand),
      model: null,
      modelNumber: null,
      gtin: null,
      ramGb: null,
      storageGb: null,
      colour: upTo(64, colour),
      size: null,
      pack: null,
      condition: null,
      bundle: null,
    },
    packText: null,
    inStock: null,
    seller: null,
    rating: null,
    delivery: null,
    extras: null,
    sponsored: null,
    withOffers: null,
    ...said,
    key: { store: "myntra", storeProductId: id, variantKey: "" },
    url: `https://www.myntra.com/${id}`,
    title,
    pricePaise: price,
    // Nothing seen on the page proves that the visitor is signed out.
    audience: null,
    mrpPaise: price !== null && mrp !== null && mrp > price ? mrp : null,
    place: null,
    seen: { at, by: "this-phone", page, method: "embedded" },
  };
}

/** Pages that are not the store page asked for. */
function gate(url: URL): MyntraRead | undefined {
  if (
    url.protocol !== "https:" ||
    !["myntra.com", "www.myntra.com"].includes(url.hostname)
  ) {
    return { state: "changed", code: "wrongHost" };
  }
  if (/^\/login(?:\/|$)/.test(url.pathname)) {
    return { state: "needs-user", why: "sign-in" };
  }
}

/** A page without data: one of the refusals Myntra is known to send, or new. */
const noData = (doc: Document): MyntraRead =>
  /^\s*(?:access denied|site maintenance)/i.test(
    doc.querySelector("title")?.textContent ?? "",
  )
    ? { state: "blocked" }
    : { state: "changed", code: "noData" };

/**
 * A filter or another page inside the site moves the address on and leaves the
 * old data: the data must name this path, and the address add no filter or page.
 */
function sameList(uri: unknown, url: URL): boolean {
  let path: string;
  try {
    path = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return false;
  }
  return (
    typeof uri === "string" &&
    uri.toLowerCase() === path.toLowerCase() &&
    [...url.searchParams.keys()].every((key) => key === "rawQuery")
  );
}

/** `state` is the page's `window.__myx`. */
export function readMyntraSearch(
  doc: Document,
  url: URL,
  at: IsoTime,
  state: unknown,
): MyntraRead {
  const stopped = gate(url);
  if (stopped) return stopped;
  const { uri, rows } = listIn(state);
  if (!rows.length) return noData(doc);
  if (!sameList(uri, url)) return { state: "changed", code: "otherList" };
  const byId = new Map<string, { f: Fields; ad: boolean }[]>();
  for (const { raw, ad } of rows) {
    const f = fields(raw);
    const id = idOf(f.id);
    if (id)
      byId.set(id, [...(byId.get(id) ?? []), { f, ad: ad || f.isAd === true }]);
  }
  const offers: Offer[] = [];
  const flags: PageFlag[] = [];
  for (const [id, same] of byId) {
    // The list's own row is first, ahead of the same product's ad.
    const { f } = same[0] as (typeof same)[0];
    const brand = clean(f.brand);
    const name = clean(f.cardName);
    const title = cut(
      name ? [brand, name].filter(Boolean).join(" ") : clean(f.fullName),
    );
    if (!title) {
      flags.push({
        code: "missingProductId",
        detail: `${id}: card has no title`,
      });
      continue;
    }
    const prices = new Set(
      same.map((row) => paise(row.f.price)).filter((price) => price !== null),
    );
    if (prices.size > 1) {
      flags.push({ code: "priceAmbiguous", detail: `${id}: two prices` });
    }
    const inStock = listStock(f);
    const price =
      prices.size === 1 && inStock !== false ? ([...prices][0] ?? null) : null;
    const coupon = paise(f.couponPrice);
    offers.push(
      offer(id, "search", at, title, {
        brand,
        imageUrl: picture(f.image),
        pricePaise: price,
        mrpPaise: paise(f.mrp),
        inStock,
        rating: rating(f.rating, f.ratingCount),
        sponsored: same.some((row) => row.ad) ? true : null,
        withOffers:
          coupon !== null && price !== null && coupon < price
            ? {
                paise: coupon,
                text: "Myntra's best price with offers, conditions not known",
              }
            : null,
      }),
    );
  }
  // No price anywhere is believable only when every row says it is sold out.
  if (
    !offers.length ||
    (offers.every((row) => row.pricePaise === null) &&
      offers.some((row) => row.inStock !== false))
  ) {
    return { state: "changed", code: "noPrices" };
  }
  return { state: "ok", at, data: { offers, flags, cardsSeen: rows.length } };
}

/** The price in the page's own product data for search engines, for this id. */
function schemaPrice(doc: Document, id: string): number | null {
  for (const node of doc.querySelectorAll(
    'script[type="application/ld+json"]',
  )) {
    let data: unknown;
    try {
      data = JSON.parse((node.textContent ?? "").slice(0, 100_000));
    } catch {
      continue;
    }
    if (own(data, "@type") !== "Product" || idOf(own(data, "sku")) !== id) {
      continue;
    }
    const sold = own(data, "offers");
    const price = own(sold, "price");
    return own(sold, "priceCurrency") === "INR" &&
      typeof price === "string" &&
      /^\d+(\.\d{1,2})?$/.test(price)
      ? paise(Number(price))
      : null;
  }
  return null;
}

/** `state` is the page's `window.__myx`. */
export function readMyntraProduct(
  doc: Document,
  url: URL,
  at: IsoTime,
  state: unknown,
): MyntraRead {
  const stopped = gate(url);
  if (stopped) return stopped;
  const item = productIn(state);
  const id = idOf(item.id);
  if (!id) return noData(doc);
  // `/<id>` or `/…/<id>/buy`.
  if (/\/([1-9]\d{4,9})(?:\/buy)?\/?$/.exec(url.pathname)?.[1] !== id) {
    return { state: "changed", code: "otherProduct" };
  }
  const title = cut(clean(item.name));
  if (!title) return { state: "changed", code: "noTitle" };

  const sizes = item.sizes.flatMap((size) => {
    const label = upTo(128, size.label);
    return label ? [{ ...size, label }] : [];
  });
  // All sizes, also one without a label: it may be the one still sold.
  const open = item.sizes.filter((size) => size.available === true);
  const gone =
    item.outOfStock === true ||
    (item.sizes.length > 0 &&
      item.sizes.every((size) => size.available === false));
  const inStock = gone
    ? false
    : item.outOfStock === false && open.length
      ? true
      : null;

  const shown = paise(item.price);
  const stated = schemaPrice(doc, id);
  const flags: PageFlag[] = [];
  // A size on sale at another price: which one is meant is not chosen.
  const bySize = new Set(
    open.map((size) => paise(size.price)).filter((price) => price !== null),
  );
  let price: number | null = null;
  if (gone) {
    price = null;
  } else if (bySize.size > 1) {
    flags.push({ code: "variantNotChosen", detail: `${id}: price by size` });
  } else if (shown === null || stated === null) {
    return { state: "changed", code: "noPrice" };
  } else if (shown !== stated || [...bySize].some((p) => p !== shown)) {
    flags.push({ code: "priceAmbiguous", detail: `${id}: two prices` });
  } else {
    price = shown;
  }

  const variants: Variant[] = sizes.map((size) => ({
    key: null,
    options: { size: size.label },
    inStock: typeof size.available === "boolean" ? size.available : null,
  }));
  const found = offer(id, "product", at, title, {
    brand: item.brand,
    colour: item.colour,
    variants: variants.length ? variants : null,
    imageUrl: picture(item.image),
    pricePaise: price,
    mrpPaise: paise(item.mrp),
    inStock,
    seller: upTo(128, item.seller),
    rating: rating(item.rating, item.ratingCount),
  });
  return {
    state: "ok",
    at,
    data: { offers: [found], flags, cardsSeen: null },
  };
}
