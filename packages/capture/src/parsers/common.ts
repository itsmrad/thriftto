import { mediaUrl } from "../../../comparison/dist/image.js";
import { parseUrl, productId } from "../../../comparison/dist/product-id.js";

export const CAPTURE_PROVIDERS = [
  "blinkit",
  "zepto",
  "instamart",
  "bigbasket",
  "amazon-now",
  "flipkart-minutes",
  "jiomart",
] as const;

export type CaptureProvider = (typeof CAPTURE_PROVIDERS)[number];

export const QUICK_SERVICE_PROVIDERS = [
  "flipkart-minutes",
  "amazon-now",
  "bigbasket",
  "jiomart",
] as const;

export type QuickServiceProvider = (typeof QUICK_SERVICE_PROVIDERS)[number];

export const PROVIDER_HOSTS: Record<CaptureProvider, readonly string[]> = {
  blinkit: ["blinkit.com", "www.blinkit.com"],
  zepto: ["zepto.com", "www.zepto.com"],
  instamart: ["instamart.in", "swiggy.com", "www.swiggy.com"],
  bigbasket: ["www.bigbasket.com"],
  jiomart: ["www.jiomart.com"],
  "amazon-now": ["amazon.in", "www.amazon.in"],
  "flipkart-minutes": ["www.flipkart.com"],
};

export type Confidence = "jsonld" | "embedded" | "dom";

export type Candidate = {
  provider: CaptureProvider;
  productUrl: string;
  storeId: string;
  sku: string;
  label: string;
  variant: string;
  pack: string;
  priceInr: string;
  available: boolean;
  productId: string;
  confidence: Confidence;
  searchOnly?: true;
  brand?: string;
  etaMinutes?: number;
  /** Required for the four quick-service providers. Omit otherwise. */
  quickService?: boolean;
  /** Image as rendered on the page. UI only. */
  imageUrl?: string;
  /** Struck MRP shown next to the selling price. UI only. */
  mrpInr?: string;
};

/** UI only. Do not put flags on the offer sent to the feed. */
export type CaptureFlag = {
  code:
    | "missingProductId"
    | "needsSkuMapping"
    | "availabilityUnknown"
    | "priceAmbiguous"
    | "packUnknown"
    | "quickServiceUnknown"
    | "laterOnly"
    | "notHere"
    | `hoursOnly:${number}-${number}`
    | "hostMismatch"
    | "notProduct"
    | "priceUnitUnknown";
  detail: string;
  productUrl?: string;
};

export type PageRead = {
  candidates: Candidate[];
  flags: CaptureFlag[];
  cardsSeen?: number;
};

export type ParsedOffer = {
  productUrl: string;
  productId: string;
  label: string;
  variant: string;
  storeId: string;
  ambiguous: boolean;
  pack?: string;
  priceInr?: string;
  available?: boolean;
  quickService?: boolean;
  unitUnknown?: boolean;
  imageUrl?: string;
  mrpInr?: string;
};

export type CandidateDraft = {
  provider: CaptureProvider;
  productUrl: string;
  label: string;
  variant: string;
  pack: string;
  priceInr: string;
  available: boolean;
  confidence: Confidence;
  storeId?: string;
  productId?: string;
  quickService?: boolean;
  imageUrl?: string;
  mrpInr?: string;
};

export type DomPdp = {
  label?: string;
  pack?: string;
  priceInr?: string;
  available?: boolean;
  ambiguous: boolean;
};

const PRICE_TEXT = /^(?:0|[1-9]\d{0,13})(?:\.\d{1,2})?$/;
const MARKED_PRICE = /(?:₹|\brs\.?|\binr)\s*(\d[\d,]*(?:\.\d{1,2})?)/gi;
const MRP_LABEL = /\bm\.?\s*r\.?\s*p\.?\s*[:\-–—]?\s*$/i;
// Words that make the amount before them something you get back or pay on top, not the price.
const EXTRA_AFTER =
  /^[\s)]*(?:(?:(?:flat|instant|extra|additional|total|bank|in|as|of)\s+){0,2}(?:off|saved|savings?(?!\s+pack)|discount(?!\s+(?:price|applied|available))|coupon|voucher|back(?!\s+(?:in|to|soon))|(?:less|lower|cheaper)(?=\s+than|\s*$)|(?:(?:delivery|shipping|handling|platform)\s+)?(?:fees?|charges?)|for\s+delivery)|(?:(?!(?:get|earn|win|and|plus|with|no)\b)[a-z]+\s+){0,2}cash\s?back(?!\s+(?:available|offers?)))\b/i;
// The same for the amount after them.
const EXTRA_BEFORE =
  /(?:^|\W)(?:saved?|savings?|cash\s?back|discount|coupon|voucher|fees?|charges?|delivery\s+(?:at|for|from)|above|over|under|below|up\s?to|worth|earn|win)(?:\s+(?:of|up\s?to|flat|extra|an|additional))*\s*[:(\-–—]?\s*$/i;
/** The same as a whole text of its own, so that a badge like "Subscribe & Save" says nothing about the price after it. */
const EXTRA_LABEL =
  /^\W*(?:(?:you|you'll|your|get|flat|extra|total|instant)\s+)*(?:saved?|savings?|cash\s?back|discount|coupon|voucher|(?:delivery|shipping|handling|platform)\s+(?:fee|charge)s?)(?:\s+(?:of|up\s?to|flat|extra))*\W*$/i;
const PERCENT_BEFORE =
  /%\s*(?:(?:instant|extra|flat)\s+)?(?:cash\s?back|discount|savings?)?\s*$/i;
const PER_UNIT =
  /^\s*(?:\/|per\b)\s*(?:100?|1)?\s*(?:k?g|gms?|m?l|ltr|lit(?:re|er)|pcs?|piece|unit|egg)\b/i;
const PACK =
  /\b(?:pack\s+of\s+(\d+)|(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(ml|millilitre|milliliter|l|ltr|litre|liter|g|gm|gms|gram|grams|kg|kilogram|pcs|pc|pack|packs|pieces|piece|units?)(?:\s*[x×]\s*(\d+))?)\b/gi;
const UNITS: Record<string, string> = {
  ml: "ml",
  millilitre: "ml",
  milliliter: "ml",
  l: "l",
  ltr: "l",
  litre: "l",
  liter: "l",
  g: "g",
  gm: "g",
  gms: "g",
  gram: "g",
  grams: "g",
  kg: "kg",
  kilogram: "kg",
  pcs: "pcs",
  pc: "pcs",
  pack: "pack",
  packs: "pack",
  pieces: "pcs",
  piece: "pcs",
  unit: "unit",
  units: "unit",
};
// "Not in stock" and "Back in stock soon" also hold the words "in stock".
const STOCK_OUT =
  /out of stock|sold out|unavailable|not available|notify me when available|(?:\b(?:not|never|no longer|isnt|arent)|n't)(?: (?:yet|currently|now|presently|be|been|back|available))* (?:in stock|available)\b|(?:^|[^\d.,])0 (?:left )?in stock\b|\bnone (?:left )?in stock\b|\b(?:(?:will|to) be|coming|when|once)(?: (?:it|is|it's|back|available))* in stock\b|\bin stock (?:again )?(?:soon|shortly)\b|\bback in stock (?:in|on|by|from|later|tomorrow|next|within)\b/g;
/** Neither yes nor no: "Not many left in stock", or "Back in stock" with no word about when. */
const STOCK_UNCLEAR =
  /(?:\b(?:not|never|no longer|none|expected|soon)|n't)(?: [a-z']+){0,3} (?:in stock|available now)\b|\bback in stock\b/g;
const STOCK_TRUE = [
  "available",
  "is_available",
  "isAvailable",
  "in_stock",
  "inStock",
];
const STOCK_FALSE = [
  "out_of_stock",
  "outOfStock",
  "sold_out",
  "soldOut",
  "is_sold_out",
  "isSoldOut",
];
const STOCK_COUNT = [
  "inventory",
  "inventory_count",
  "inventoryCount",
  "stock",
  "availableQuantity",
  "available_quantity",
];
const MAX_ROWS = 40;
const MAX_FLAGS = 24;

export function hostProvider(url: URL): CaptureProvider | undefined {
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    return undefined;
  const host = url.hostname.toLowerCase();
  for (const provider of CAPTURE_PROVIDERS) {
    if (PROVIDER_HOSTS[provider].includes(host)) return provider;
  }
  return undefined;
}

export function requiresQuickService(
  provider: CaptureProvider,
): provider is QuickServiceProvider {
  return (QUICK_SERVICE_PROVIDERS as readonly string[]).includes(provider);
}

export function productIdFromUrl(
  provider: CaptureProvider,
  productUrl: string,
): string | undefined {
  try {
    return productId(provider, productUrl);
  } catch {
    return undefined;
  }
}

export function provisionalSku(provider: CaptureProvider, id: string): string {
  return `${provider}:${id}`;
}

export function textField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 128) return undefined;
  return text;
}

export function storeId(value: unknown): string {
  const raw =
    typeof value === "number" && Number.isSafeInteger(value) && value > 0
      ? String(value)
      : value;
  const text = textField(raw);
  if (!text || /[@\s/]/.test(text) || phoneLike(text)) return "web";
  return text;
}

export function parseInr(value: unknown): string | undefined {
  if (typeof value === "number") return inrFromNumber(value);
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .trim()
    .replace(/,/g, "")
    .replace(/^₹\s*/, "")
    .replace(/^(?:rs\.?|inr)\s*/i, "");
  return normalizeInr(cleaned);
}

export function paiseToInr(value: unknown): string | undefined {
  const raw =
    typeof value === "string" && /^\d+$/.test(value.trim())
      ? Number(value.trim())
      : value;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw)) return undefined;
  return fromPaise(raw);
}

export function sellingFromPair(
  selling: unknown,
  mrp: unknown,
): string | undefined {
  const price = parseInr(selling);
  const list = parseInr(mrp);
  if (!price || !list || inrPaise(price) > inrPaise(list)) return undefined;
  return price;
}

export function schemaSellingPrice(
  price: unknown,
  listPrice?: unknown,
): string | undefined {
  const selling = parseInr(price);
  if (!selling) return undefined;
  if (listPrice === undefined) return selling;
  const list = parseInr(listPrice);
  if (!list || inrPaise(selling) > inrPaise(list)) return undefined;
  return selling;
}

export function confirmAmount(
  value: unknown,
  visible: ReadonlySet<string>,
): string | undefined {
  if (typeof value === "string" && /₹|^(?:rs\.?|inr)\b/i.test(value.trim())) {
    return parseInr(value);
  }
  const asRupee = parseInr(value);
  const asPaise = integerPaise(value);
  const rupeeHit = asRupee !== undefined && visible.has(asRupee);
  const paiseHit =
    asPaise !== undefined && visible.has(asPaise) && asPaise !== asRupee;
  if (rupeeHit && paiseHit) return undefined;
  if (rupeeHit) return asRupee;
  if (paiseHit) return asPaise;
  return undefined;
}

export function visibleInrAmounts(doc: Document): Set<string> {
  const amounts = new Set<string>();
  for (const match of visibleText(doc).matchAll(MARKED_PRICE)) {
    const inr = parseInr(match[1] ?? "");
    if (inr) amounts.add(inr);
  }
  return amounts;
}

export function availabilityFromSchema(value: unknown): boolean | undefined {
  const token = String(value ?? "")
    .split("/")
    .pop()
    ?.toLowerCase();
  if (token === "instock" || token === "limitedavailability") return true;
  if (
    token === "outofstock" ||
    token === "soldout" ||
    token === "discontinued"
  ) {
    return false;
  }
  return undefined;
}

export function availabilityFromText(text: string): boolean | undefined {
  const words = text
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[\s-]+/g, " ");
  const rest = words.replace(STOCK_OUT, ".");
  const out = rest !== words;
  const inn = /\bin stock\b|\bavailable now\b/.test(
    rest.replace(STOCK_UNCLEAR, "."),
  );
  if (out === inn) return undefined;
  return !out;
}

export function explicitStock(
  fields: Record<string, unknown>,
): boolean | undefined {
  let signal: boolean | undefined;
  let conflict = false;
  const note = (value: boolean) => {
    if (signal === undefined) signal = value;
    else if (signal !== value) conflict = true;
  };
  for (const key of STOCK_TRUE) {
    if (typeof fields[key] === "boolean") note(fields[key]);
  }
  for (const key of STOCK_FALSE) {
    if (typeof fields[key] === "boolean") note(!fields[key]);
  }
  for (const key of STOCK_COUNT) {
    const value = fields[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (value === 0) note(false);
    else if (value > 0) note(true);
  }
  if (conflict) return undefined;
  return signal;
}

export function packText(value: unknown): string | undefined {
  if (typeof value !== "string" || /[x×]\s*\d+\s*[x×]/i.test(value)) return;
  let size: string | undefined;
  let count: string | undefined;
  for (const [, group, prefix, amount, rawUnit, suffix] of value.matchAll(
    PACK,
  )) {
    if (rawUnit) {
      const unit = UNITS[rawUnit.toLowerCase()];
      const next = `${amount} ${unit}`;
      if (!unit || !Number(amount) || (size && next !== size)) return;
      size = next;
    }
    const multiplier = prefix ?? group ?? suffix;
    if (!multiplier) continue;
    if (
      (prefix && suffix) ||
      !/^[1-9]\d*$/.test(multiplier) ||
      (count && count !== multiplier)
    )
      return;
    count = multiplier;
  }
  if (size) return textField(count ? `${count} x ${size}` : size);
}

export function readJsonLd(doc: Document): unknown[] {
  const out: unknown[] = [];
  for (const node of doc.querySelectorAll("script")) {
    const type = (node.getAttribute("type") ?? "").toLowerCase();
    if (!type.includes("ld+json")) continue;
    const text = node.textContent?.trim();
    if (!text) continue;
    try {
      out.push(JSON.parse(text));
    } catch {
      // The page embedded a broken block. Skip it.
    }
  }
  return out;
}

export function readNextData(doc: Document): unknown {
  const node = doc.querySelector("script#__NEXT_DATA__");
  if (!node) return undefined;
  try {
    return JSON.parse(node.textContent ?? "");
  } catch {
    return undefined;
  }
}

export function walkObjects(
  node: unknown,
  visit: (obj: Record<string, unknown>) => void,
): void {
  if (Array.isArray(node)) {
    for (const item of node) walkObjects(item, visit);
    return;
  }
  if (!isRecord(node)) return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (
      /address|customer|profile|session|token|account|order|payment|user|tracking|auth|cart|checkout|cookie/i.test(
        key,
      )
    )
      continue;
    walkObjects(node[key], visit);
  }
}

export function jsonLdOffers(
  doc: Document,
  provider: CaptureProvider,
  pageUrl: URL,
): ParsedOffer[] {
  const products: Record<string, unknown>[] = [];
  for (const block of readJsonLd(doc)) collectProducts(block, products);
  const offers: ParsedOffer[] = [];
  let pageUsed = false;
  for (const product of products) {
    if (offers.length >= MAX_ROWS) break;
    const label = textField(product.name);
    if (!label) continue;
    const productUrl = productUrlOf(product, provider, pageUrl, () => {
      if (pageUsed) return undefined;
      pageUsed = true;
      return pageHref(pageUrl);
    });
    const id = productUrl ? productIdFromUrl(provider, productUrl) : undefined;
    if (!productUrl || !id) continue;
    const priced = schemaPrice(product);
    const available = schemaStock(product);
    const detail = provider === "blinkit" ? blinkitDetail(doc, id) : undefined;
    const pack = packOf(product) ?? detail?.unit;
    const row: ParsedOffer = {
      productUrl,
      productId: id,
      label,
      variant: variantOf(product, label),
      storeId: storeId(
        product.storeId ??
          product.store_id ??
          product.merchantId ??
          detail?.merchant_id,
      ),
      ambiguous: priced.ambiguous,
    };
    if (pack) row.pack = pack;
    if (priced.priceInr) row.priceInr = priced.priceInr;
    if (available !== undefined) row.available = available;
    offers.push(row);
  }
  return offers;
}

export function embeddedPrice(
  obj: Record<string, unknown>,
  visible: ReadonlySet<string>,
  keys: {
    selling: readonly string[];
    price: readonly string[];
    mrp: readonly string[];
  },
): { priceInr?: string; ambiguous: boolean; unitUnknown: boolean } {
  // shortcut: numbers are rupees or paise only when the page shows that amount
  const named = readKeys(obj, keys.selling, visible);
  const price = readKeys(obj, keys.price, visible);
  const mrp = readKeys(obj, keys.mrp, visible);
  if (named.value && mrp.value && inrPaise(named.value) > inrPaise(mrp.value)) {
    return { ambiguous: true, unitUnknown: false };
  }
  if (named.value) {
    return { priceInr: named.value, ambiguous: false, unitUnknown: false };
  }
  if (price.value && mrp.value) {
    if (inrPaise(price.value) > inrPaise(mrp.value)) {
      return { ambiguous: true, unitUnknown: false };
    }
    return { priceInr: price.value, ambiguous: false, unitUnknown: false };
  }
  const present = named.present || price.present || mrp.present;
  if (!present) return { ambiguous: false, unitUnknown: false };
  if (named.unconfirmed || price.unconfirmed || mrp.unconfirmed) {
    return { ambiguous: true, unitUnknown: true };
  }
  return { ambiguous: true, unitUnknown: false };
}

function pickPrice(hits: { inr: string; mrp: boolean; labeled: boolean }[]) {
  const selling = unique(hits.filter((hit) => !hit.mrp && hit.labeled));
  const unmarked = unique(hits.filter((hit) => !hit.mrp && !hit.labeled));
  const mrps = hits.filter((hit) => hit.mrp).map((hit) => hit.inr);
  const minMrp = mrps.reduce<string | undefined>((min, inr) => {
    if (!min || inrPaise(inr) < inrPaise(min)) return inr;
    return min;
  }, undefined);
  let priceInr: string | undefined;
  if (selling && (!minMrp || inrPaise(selling) <= inrPaise(minMrp))) {
    priceInr = selling;
  } else if (unmarked && minMrp && inrPaise(unmarked) <= inrPaise(minMrp)) {
    priceInr = unmarked;
  }
  return { priceInr, minMrp, ambiguous: !priceInr && hits.length > 0 };
}

export function domPdp(doc: Document): DomPdp {
  const h1 = doc.querySelector("h1");
  const label = textField(h1?.textContent ?? "");
  const pack = packText(h1?.textContent ?? "") ?? packFromClass(doc);
  const { priceInr, ambiguous } = pickPrice(collectPrices(doc));
  const available = availabilityFromText(visibleText(doc));
  const row: DomPdp = { ambiguous };
  if (label) row.label = label;
  if (pack) row.pack = pack;
  if (priceInr) row.priceInr = priceInr;
  if (available !== undefined) row.available = available;
  return row;
}

export function searchIdentity(
  provider: CaptureProvider,
  label: string,
  pack: string,
) {
  if (provider !== "blinkit" && provider !== "instamart") return;
  if (/\p{Cs}/u.test(label)) return;
  const normalized = [provider, label, pack]
    .map((value) =>
      value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " "),
    )
    .join("\n");
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++)
    hash = Math.imul(hash ^ normalized.charCodeAt(i), 16777619);
  const base =
    provider === "blinkit"
      ? "https://blinkit.com/s/?q="
      : "https://www.swiggy.com/instamart/search?query=";
  return {
    productId: `search-${(hash >>> 0).toString(16).padStart(8, "0")}`,
    productUrl: base + encodeURIComponent(label),
    searchOnly: true as const,
  };
}

export function candidate(draft: CandidateDraft): Candidate | undefined {
  const fallback = draft.productId?.startsWith("search-")
    ? searchIdentity(draft.provider, draft.label, draft.pack)
    : undefined;
  if (fallback && fallback.productUrl !== draft.productUrl) return;
  const id =
    fallback?.productId ?? productIdFromUrl(draft.provider, draft.productUrl);
  if (!id || (draft.productId !== undefined && draft.productId !== id)) {
    return undefined;
  }
  const label = productName(draft.label);
  const variant = productName(draft.variant);
  const pack = textField(draft.pack);
  const price = parseInr(draft.priceInr);
  const sku = textField(provisionalSku(draft.provider, id));
  if (
    !label ||
    !variant ||
    !pack ||
    !price ||
    !sku ||
    typeof draft.available !== "boolean"
  ) {
    return undefined;
  }
  const base = {
    provider: draft.provider,
    productUrl: pageHref(new URL(draft.productUrl)),
    storeId: storeId(draft.storeId),
    sku,
    label,
    variant,
    pack,
    priceInr: price,
    available: draft.available,
    productId: id,
    confidence: draft.confidence,
    ...display(draft, price),
    ...fallback,
  };
  if (requiresQuickService(draft.provider)) {
    if (typeof draft.quickService !== "boolean") return undefined;
    return { ...base, quickService: draft.quickService };
  }
  return base;
}

function display(draft: CandidateDraft, price: string) {
  const out: { imageUrl?: string; mrpInr?: string } = {};
  const image = mediaUrl(draft.provider, draft.imageUrl);
  if (image) out.imageUrl = image;
  const mrp = parseInr(draft.mrpInr);
  if (mrp && inrPaise(mrp) >= inrPaise(price)) out.mrpInr = mrp;
  return out;
}

const decorative =
  /(?:^|[^a-z])(?:icon|badge|logo|sprite|placeholder|spacer|blank|pixel|loader|shimmer|rating|wishlist|discount)(?:[^a-z]|$)/i;

export function productImage(card: Element, page: URL) {
  const provider = hostProvider(page);
  function source(raw: string | null) {
    if (!raw?.trim() || raw.length > 2048 || /[\s\\]/.test(raw)) return;
    try {
      const url = new URL(raw, page);
      if (!decorative.test(url.pathname)) return mediaUrl(provider, url.href);
    } catch {
      return;
    }
  }
  function largest(raw: string | null) {
    let best: string | undefined;
    let size = 0;
    for (const token of raw
      ?.replace(/(\d[wx]),/g, "$1, ")
      .split(/,\s+|,(?=(?:https?:)?\/)/i) ?? []) {
      const match = /^(\S+?)(?:\s+(\d+(?:\.\d+)?)([wx]))?$/.exec(token.trim());
      if (!match || match[1]?.startsWith("data:")) continue;
      const width = Number(match[2] ?? 1);
      if (width <= size || (match[3] === "w" && width < 40)) continue;
      const url = source(match[1] ?? null);
      if (url) {
        best = url;
        size = width;
      }
    }
    return best;
  }
  for (const img of card.querySelectorAll("img")) {
    if (
      img.closest("[hidden]") ||
      ["width", "height"].some((attr) => {
        const value = img.getAttribute(attr) ?? "";
        return /^\d+(?:px)?$/.test(value) && Number.parseInt(value, 10) < 40;
      }) ||
      ["alt", "class", "data-testid"].some((attr) =>
        decorative.test(img.getAttribute(attr) ?? ""),
      )
    )
      continue;
    const url =
      largest(img.getAttribute("srcset")) ??
      source(img.getAttribute("src")) ??
      source(img.getAttribute("data-src")) ??
      largest(img.getAttribute("data-srcset"));
    if (url) return url;
    for (const src of img.closest("picture")?.querySelectorAll("source") ??
      []) {
      const photo =
        largest(src.getAttribute("srcset")) ??
        largest(src.getAttribute("data-srcset")) ??
        source(src.getAttribute("src")) ??
        source(src.getAttribute("data-src"));
      if (photo) return photo;
    }
  }
}

function blinkitDomId(card: Element) {
  for (const node of [
    card,
    ...card.querySelectorAll(
      "[data-product-id],[data-productid],[data-pid],[data-prid],[data-test-id],[data-testid],[id]",
    ),
  ]) {
    for (const attr of [
      "data-product-id",
      "data-productid",
      "data-pid",
      "data-prid",
      "id",
      "data-test-id",
      "data-testid",
    ]) {
      const value = node.getAttribute(attr);
      if (!value) continue;
      if (
        (attr.startsWith("data-p") || (node === card && attr === "id")) &&
        /^[1-9]\d{0,11}$/.test(value)
      )
        return value;
      const tagged =
        /(?:^|[-_:])(?:product(?:[-_]?card)?|prid|pid|sku)[-_:]+([1-9]\d{0,11})(?:$|[-_:])/i.exec(
          value,
        );
      if (tagged) return tagged[1];
    }
  }
  const image = mediaUrl(
    "blinkit",
    card.querySelector("img")?.getAttribute("src"),
  );
  if (!image) return;
  return /\/(?:products?|prid|pid)\/(?:sliding_image\/)?([1-9]\d{0,11})(?:\/|[-_]|[a-z]?\.)/.exec(
    image,
  )?.[1];
}

/** Every card with this name and size that shows a price. */
export function blinkitSearchCards(doc: Document, url: URL, id: string) {
  const matches: { element: Element; priceInr: string }[] = [];
  domListing("blinkit", doc, url, undefined, (card, offer) => {
    if (
      offer.pack &&
      offer.priceInr &&
      searchIdentity("blinkit", offer.label, offer.pack)?.productId === id
    )
      matches.push({ element: card, priceInr: offer.priceInr });
  });
  return matches;
}
// Modal libraries aria-hide the page behind an open dialog (e.g. an app-install sheet); that content is still on the page.
export function concealed(doc: Document) {
  const overlays = [
    ...doc.querySelectorAll('[aria-modal="true"], [role="dialog"]'),
  ].filter((el) => !el.closest('[hidden], [aria-hidden="true"]'));
  return (el: Element) => {
    if (el.closest("[hidden]")) return true;
    const ariaHidden = el.closest('[aria-hidden="true"]');
    return (
      !!ariaHidden &&
      !overlays.some(
        (overlay) =>
          !ariaHidden.contains(overlay) &&
          !!ariaHidden.parentElement?.contains(overlay),
      )
    );
  };
}

export function domListing(
  provider: CaptureProvider,
  doc: Document,
  url: URL,
  stats = { cardsSeen: 0, missingId: false, excluded: new Set<string>() },
  matchCard?: (element: Element, offer: ParsedOffer) => void,
  inspectCard?: (card: Element, id: string) => void,
): ParsedOffer[] {
  const idOf = (a: Element) => {
    const href = parseUrl(a.getAttribute("href") ?? "", url)?.href;
    const id = href ? productIdFromUrl(provider, href) : undefined;
    return id && href ? { id, href } : undefined;
  };
  const ids = (root: Element) => {
    const found = new Set<string>();
    for (const a of root.querySelectorAll("a[href]")) {
      const id = idOf(a)?.id;
      if (id) found.add(id);
      if (found.size > 1) break;
    }
    return found;
  };
  const offers: ParsedOffer[] = [];
  const seen = new Set<string>();
  const blinkit = provider === "blinkit" && /^\/s\/?$/.test(url.pathname);
  // Unverified on a hydrated Blinkit search: related cards in saved product HTML use nested button roles.
  const selector = blinkit
    ? 'body a[href], [data-product-id], [data-productid], [data-pid], [data-prid], [role="button"][data-pf], [data-testid*="product-card"], [data-test-id*="product-card"], [id^="product-card"]'
    : "body a[href]";
  const embedded = blinkit ? [...blinkitItems(doc)] : [];
  const hidden = concealed(doc);
  for (const a of [...doc.querySelectorAll(selector)].slice(0, 400)) {
    if (hidden(a)) continue;
    const anchor = a.matches("a[href]");
    let link = anchor ? idOf(a) : undefined;
    if (anchor && !link) continue;
    if (
      !anchor &&
      (a.closest("a[href]") ||
        a.querySelector("a[href]") ||
        a.parentElement?.closest("[data-product-id], [data-productid]"))
    )
      continue;
    let card: Element = a;
    const item =
      provider === "bigbasket" && a.closest("li, article, [role=listitem]");
    if (item && link && ids(item).size > 1) {
      stats.excluded.add(link.id);
      continue;
    }
    for (let depth = 0; anchor && depth < 8; depth += 1) {
      if (card === item) break;
      const parent: Element | null = card.parentElement;
      if (!parent || parent === doc.body || ids(parent).size > 1) break;
      if (
        blinkit &&
        (card.matches(
          "[data-product-id], [data-productid], [role=button][data-pf]",
        ) ||
          (parent.querySelector("[data-product-id], [data-productid]") &&
            !parent.matches("[data-product-id], [data-productid]")))
      )
        break;
      card = parent;
    }
    const text = visibleText(card);
    const adLabel =
      '[aria-label="Sponsored" i], [aria-label="Ad" i], [aria-label="Advertisement" i]';
    const sponsored =
      /\b(?:ad|sponsored|advertisement)\b/i.test(text) ||
      card.matches(adLabel) ||
      !!card.querySelector(adLabel);
    const raw = link?.id ?? blinkitDomId(card);
    if (raw) {
      if (sponsored) {
        stats.excluded.add(raw);
        continue;
      }
      inspectCard?.(card, raw);
      if (seen.has(raw) || offers.length >= MAX_ROWS) continue;
    }
    if (!anchor && !text.includes("₹")) continue;
    const hits =
      provider === "zepto" && a.matches('[data-testid="product-card"]')
        ? zeptoPrices(a)
        : collectPrices(card);
    if (!sponsored) stats.cardsSeen++;
    const price = pickPrice(hits);
    if (!price.priceInr && hits.every((hit) => !hit.mrp)) {
      price.priceInr = unique(hits);
      price.ambiguous = !price.priceInr;
    }
    const img = card.querySelector("img");
    const label =
      productName(a.getAttribute("aria-label")) ??
      productName(img?.getAttribute("alt")) ??
      longestLine(card);
    if (!label) continue;
    const pack = packText(`${label} ${text}`);
    if (!link) {
      const matches = new Set(
        embedded
          .filter(
            (item) =>
              item.name === label &&
              item.unit === pack &&
              item.price === price.priceInr,
          )
          .map((item) => item.product_id),
      );
      if (sponsored || (!raw && matches.size > 1)) {
        for (const id of matches) stats.excluded.add(String(id));
        if (!sponsored) stats.missingId = true;
        continue;
      }
      const id = raw ?? (matches.size === 1 ? String([...matches][0]) : "");
      if (id) {
        link = { id, href: `https://blinkit.com/prn/item/prid/${id}` };
      } else {
        const fallback =
          pack && !matches.size && searchIdentity(provider, label, pack);
        if (!fallback) {
          stats.missingId = true;
          continue;
        }
        link = { id: fallback.productId, href: fallback.productUrl };
      }
    }
    if (offers.length >= MAX_ROWS) continue;
    seen.add(link.id);
    const add = [...card.querySelectorAll("button, [role=button]")].some(
      (el) =>
        !el.matches('[disabled],[aria-disabled="true"],[hidden]') &&
        /^\s*add(?: to cart)?\s*$/i.test(el.textContent ?? ""),
    );
    const offer: ParsedOffer = {
      productUrl: link.href,
      productId: link.id,
      label,
      variant: label,
      storeId: "web",
      ambiguous: price.ambiguous || !price.priceInr,
    };
    if (pack) offer.pack = pack;
    if (price.priceInr) offer.priceInr = price.priceInr;
    if (price.minMrp) offer.mrpInr = price.minMrp;
    const available = availabilityFromText(text) ?? (add ? true : undefined);
    if (available !== undefined) offer.available = available;
    const image = productImage(card, url);
    if (image) offer.imageUrl = image;
    matchCard?.(card, offer);
    offers.push(offer);
  }
  return offers.filter((offer) => {
    if (stats.excluded.has(offer.productId)) return false;
    if (!offer.productId.startsWith("search-")) return true;
    const unique =
      offers.filter(
        (other) =>
          other.pack === offer.pack &&
          other.label.toLowerCase() === offer.label.toLowerCase(),
      ).length === 1;
    if (!unique) stats.missingId = true;
    return unique;
  });
}

function longestLine(card: Element): string | undefined {
  let best: string | undefined;
  for (const el of [card, ...card.querySelectorAll("*")]) {
    if (el.closest("script, style, noscript, button")) continue;
    const line = productName(ownText(el));
    if (
      line &&
      /\p{L}{3}/u.test(line) &&
      !/₹|\brs\.?\s*\d|\boff\b|\bmins?\b|^pack\s+of\s+\d/i.test(line) &&
      line.length > (best?.length ?? 0)
    )
      best = line;
  }
  return best;
}

export function finishOffer(
  provider: CaptureProvider,
  offer: ParsedOffer,
  confidence: Confidence,
  quickService?: boolean,
): { candidate: Candidate } | { flag: CaptureFlag } {
  const productUrl = productIdFromUrl(provider, offer.productUrl)
    ? pageHref(new URL(offer.productUrl))
    : "";
  const flag = (
    code: CaptureFlag["code"],
    detail: string,
  ): { flag: CaptureFlag } => ({ flag: { code, detail, productUrl } });
  const service = offer.quickService ?? quickService;
  if (requiresQuickService(provider) && typeof service !== "boolean") {
    return flag(
      "quickServiceUnknown",
      "Quick-commerce service was not explicit",
    );
  }
  if (offer.unitUnknown) {
    return flag("priceUnitUnknown", "Price unit was not confirmed on the page");
  }
  if (offer.ambiguous || !offer.priceInr) {
    return flag("priceAmbiguous", "Selling price was not distinct from MRP");
  }
  if (offer.available === undefined) {
    return flag("availabilityUnknown", "No explicit stock signal");
  }
  if (!offer.pack) return flag("packUnknown", "No pack size on the page");
  const row = candidate({
    provider,
    productUrl: offer.productId.startsWith("search-")
      ? offer.productUrl
      : productUrl,
    label: offer.label,
    variant: offer.variant || offer.label,
    pack: offer.pack,
    priceInr: offer.priceInr,
    available: offer.available,
    confidence,
    storeId: offer.storeId,
    productId: offer.productId,
    ...(typeof service === "boolean" ? { quickService: service } : {}),
    ...(offer.imageUrl ? { imageUrl: offer.imageUrl } : {}),
    ...(offer.mrpInr ? { mrpInr: offer.mrpInr } : {}),
  });
  if (!row) return flag("notProduct", "Product URL or fields did not validate");
  return { candidate: row };
}

export function readStore(
  provider: CaptureProvider,
  doc: Document,
  url: URL,
  embedded: (doc: Document, url: URL) => ParsedOffer[],
  quickService?: boolean | ((id: string) => boolean),
  inspectCard?: (card: Element, id: string) => void,
): PageRead {
  if (hostProvider(url) !== provider) {
    return {
      candidates: [],
      flags: [{ code: "hostMismatch", detail: "Page is not this store" }],
    };
  }
  const seen = new Set<string>();
  const flags: CaptureFlag[] = [];
  const candidates: Candidate[] = [];
  const stats = { cardsSeen: 0, missingId: false, excluded: new Set<string>() };
  const pageId = productIdFromUrl(provider, url.href);
  const listing = pageId
    ? []
    : domListing(provider, doc, url, stats, undefined, inspectCard);
  const rendered = new Map(listing.map((row) => [row.productId, row]));
  const embeddedRows = embedded(doc, url);
  const take = (offers: readonly ParsedOffer[], confidence: Confidence) => {
    for (const offer of offers) {
      if (
        stats.excluded.has(offer.productId) ||
        seen.has(offer.productId) ||
        candidates.length >= MAX_ROWS
      )
        continue;
      const card = rendered.get(offer.productId);
      if (
        confidence !== "dom" &&
        card?.priceInr &&
        offer.priceInr &&
        Number(card.priceInr) !== Number(offer.priceInr)
      ) {
        seen.add(offer.productId);
        flags.push({
          code: "priceAmbiguous",
          detail: "Embedded and rendered price differ",
          productUrl: card.productUrl,
        });
        continue;
      }
      const result = finishOffer(
        provider,
        offer,
        confidence,
        typeof quickService === "function"
          ? quickService(offer.productId)
          : quickService,
      );
      if ("candidate" in result) {
        seen.add(result.candidate.productId);
        candidates.push(result.candidate);
      } else if (flags.length < MAX_FLAGS) flags.push(result.flag);
    }
  };
  take(jsonLdOffers(doc, provider, url), "jsonld");
  take(embeddedRows, "embedded");
  if (pageId && !seen.has(pageId)) {
    const dom = domPdp(doc);
    if (dom.label) {
      const offer: ParsedOffer = {
        productUrl: pageHref(url),
        productId: pageId,
        label: dom.label,
        variant: dom.label,
        storeId: "web",
        ambiguous: dom.ambiguous || !dom.priceInr,
      };
      if (dom.pack) offer.pack = dom.pack;
      if (dom.priceInr) offer.priceInr = dom.priceInr;
      if (dom.available !== undefined) offer.available = dom.available;
      take([offer], "dom");
    }
  } else if (!pageId) {
    for (const item of candidates) {
      const photo = rendered.get(item.productId)?.imageUrl;
      if (photo && !item.imageUrl) item.imageUrl = photo;
    }
    take(listing, "dom");
    if (stats.missingId)
      flags.push({
        code: "missingProductId",
        detail: "No unambiguous product ID for a listing card",
      });
  }
  const accepted = new Set(candidates.map((row) => row.productId));
  const kept = flags.filter((flag) => {
    if (!flag.productUrl) return true;
    const id = productIdFromUrl(provider, flag.productUrl);
    return !id || !accepted.has(id);
  });
  if (!candidates.length && kept.length === 0) {
    kept.push({ code: "notProduct", detail: "No priced product on this page" });
  }
  return {
    candidates,
    flags: noteSkuMapping(kept, candidates.length),
    cardsSeen: Math.max(stats.cardsSeen, candidates.length),
  };
}

export function noteSkuMapping(
  flags: readonly CaptureFlag[],
  count: number,
): CaptureFlag[] {
  if (count < 1 || flags.some((flag) => flag.code === "needsSkuMapping")) {
    return [...flags];
  }
  return [
    ...flags,
    {
      code: "needsSkuMapping",
      detail: "SKU is provider:productId until an operator maps it",
    },
  ];
}

export function emptyRead(): PageRead {
  return { candidates: [], flags: [] };
}

function blinkitDetail(doc: Document, id: string) {
  for (const item of blinkitItems(doc))
    if (String(item.product_id) === id) return item;
}

function* blinkitItems(doc: Document) {
  for (const script of doc.querySelectorAll("script:not([src])")) {
    const text = script.textContent ?? "";
    if (
      !text.includes("window.grofers.PRELOADED_STATE") &&
      !script.hasAttribute("data-blinkit")
    )
      continue;
    for (const match of text.matchAll(
      /"cart_item":(\{"product_id":\d+,[^{}]{1,1500}\})/g,
    )) {
      if (!match[1]) continue;
      try {
        const item: unknown = JSON.parse(match[1]);
        if (!isRecord(item) || !/^[1-9]\d{0,11}$/.test(String(item.product_id)))
          continue;
        const unit = packText(item.unit);
        if (!unit) continue;
        yield {
          name: productName(item.product_name),
          product_id: Number(item.product_id),
          merchant_id: /^\d{1,9}$/.test(String(item.merchant_id))
            ? String(item.merchant_id)
            : "web",
          unit,
          price: parseInr(item.price),
          mrp: parseInr(item.mrp),
          inventory:
            typeof item.inventory === "number" ? item.inventory : undefined,
        };
      } catch {}
    }
  }
}

export function productName(value: unknown) {
  const name = textField(value);
  if (
    name &&
    !/[@<>:/\\]|\d{6}|\b(?:address|order|token|phone|street|road|lane|nagar|apartment|floor|sector|deliver to)\b/i.test(
      name,
    ) &&
    !phoneLike(name)
  )
    return name;
}

const SEARCH_ROUTES: Record<CaptureProvider, readonly [string, string]> = {
  blinkit: ["/s", "q"],
  zepto: ["/search", "query"],
  instamart: ["/instamart/search", "query"],
  bigbasket: ["/ps", "q"],
  "amazon-now": ["/s", "k"],
  "flipkart-minutes": ["/search", "q"],
  jiomart: ["/products", "q"],
};

export function sensitivePath(href: string): boolean {
  const url = parseUrl(href);
  if (!url || url.pathname.includes("%") || /[%/!]/.test(url.hash)) return true;
  if (
    /^\/(?:tez\/browse\/home|flipkart-minutes-store|hyperlocal-preview-page)(?:\/|$)/i.test(
      url.pathname,
    )
  )
    return true;
  return /(?:^|[/#])(?:(?:cart|viewcart|basket|pay|orders?|wallet|buy|location)(?:$|[^\w])|checkout|payment|address)/i.test(
    url.pathname + url.hash,
  );
}

export function capturePath(href: string): boolean {
  if (sensitivePath(href)) return false;
  const url = new URL(href);
  const provider = hostProvider(url);
  if (!provider || url.hash) return false;
  if (provider === "amazon-now" && url.pathname === "/tez/browse/search")
    return (
      /^https:\/\/www\.amazon\.in\/tez\/browse\/search\?qcbrand=qqfsWw9RkO&searchKeyword=[\w%+!'()*.-]+$/.test(
        href,
      ) && !!url.searchParams.get("searchKeyword")?.trim()
    );
  if (provider === "amazon-now" && url.pathname === "/tez/browse")
    return /^https:\/\/www\.amazon\.in\/tez\/browse\?qcbrand=[A-Za-z0-9_-]{1,48}$/.test(
      href,
    );
  const [path, query] = SEARCH_ROUTES[provider];
  const minutesFallback =
    provider === "flipkart-minutes" && url.pathname === "/hyperlocal/pr";
  if (!minutesFallback && url.pathname.replace(/\/$/, "") !== path)
    return !!productIdFromUrl(provider, href);
  const terms = url.searchParams.getAll(query);
  if (terms.length !== 1 || !terms[0]?.trim()) return false;
  if (provider === "instamart") {
    if (url.hostname === "instamart.in") return false;
    return (
      url.searchParams.size === 1 ||
      (url.searchParams.size === 2 &&
        url.searchParams.get("custom_back") === "true")
    );
  }
  if (provider === "amazon-now")
    return (
      url.searchParams.size === 2 && url.searchParams.get("i") === "nowstore"
    );
  if (provider === "flipkart-minutes")
    return (
      (minutesFallback
        ? url.searchParams.size === 3 &&
          url.searchParams.get("sid") === "search.flipkart.com"
        : url.searchParams.size === 2) &&
      url.searchParams.get("marketplace") === "HYPERLOCAL"
    );
  return url.searchParams.size === 1;
}

function sampleUrl(value: unknown) {
  if (typeof value !== "string") return;
  const url = parseUrl(value);
  if (!url) return;
  const provider = hostProvider(url);
  if (!provider) return;
  if (productIdFromUrl(provider, value)) return pageHref(url);
  if (/^\/(?:s|products|search)?\/?$/.test(url.pathname))
    return url.origin + url.pathname;
}

export function redactPageSample(doc: Document): string {
  try {
    const href = doc.location?.href ?? doc.URL;
    if (href !== undefined && !capturePath(href)) return "";
    if (
      typeof document !== "undefined" &&
      (document !== doc || !capturePath(location.href))
    )
      return "";
    const body = doc.createElement("body");
    const block = (type: string, data: unknown) => {
      const script = doc.createElement("script");
      script.type = type === "ld" ? "application/ld+json" : "application/json";
      if (type === "next") script.id = "__NEXT_DATA__";
      if (type === "blinkit") script.setAttribute("data-blinkit", "");
      script.textContent = JSON.stringify(data).replaceAll("<", "\\u003c");
      body.append(script);
    };
    const canonical = sampleUrl(
      doc.querySelector('link[rel="canonical"]')?.getAttribute("href"),
    );
    const products: Record<string, unknown>[] = [];
    for (const data of readJsonLd(doc)) collectProducts(data, products);
    for (const product of products.slice(0, MAX_ROWS)) {
      const name = productName(product.name);
      if (!name) continue;
      const offers = offerNodes(product)
        .slice(0, MAX_ROWS)
        .map((offer) => ({
          "@type": "Offer",
          price: parseInr(offer.price) ?? (offer.price === "" ? "" : undefined),
          priceCurrency: offer.priceCurrency === "INR" ? "INR" : undefined,
          availability:
            availabilityFromSchema(offer.availability) === undefined
              ? undefined
              : availabilityFromSchema(offer.availability)
                ? "https://schema.org/InStock"
                : "https://schema.org/OutOfStock",
          url: sampleUrl(offer.url),
          priceSpecification: parseInr(listPrice(offer))
            ? { priceType: "ListPrice", price: parseInr(listPrice(offer)) }
            : undefined,
        }));
      block("ld", {
        "@type": "Product",
        name,
        url: sampleUrl(product.url),
        size: packText(product.size),
        offers: offers.length === 1 ? offers[0] : offers,
      });
    }
    const id = canonical && productIdFromUrl("blinkit", canonical);
    const detail = id && blinkitDetail(doc, id);
    if (detail) block("blinkit", { cart_item: detail });
    const next: unknown[] = [];
    walkObjects(readNextData(doc), (item) => {
      if (next.length >= MAX_ROWS) return;
      const product_id = String(item.product_id ?? item.productId ?? "");
      const name = productName(item.product_name ?? item.name);
      if (!/^\d{1,9}$/.test(product_id) || !name) return;
      next.push({
        product_id,
        name,
        unit: packText(item.unit),
        price: parseInr(item.price),
        mrp: parseInr(item.mrp),
        selling_price: parseInr(item.selling_price),
        available: explicitStock(item),
      });
    });
    if (next.length) block("next", next);
    for (const el of doc.querySelectorAll(
      "body div, body span, body button, body s, body del, body p",
    )) {
      if (
        el.children.length ||
        el.closest("address,form,[hidden],[aria-hidden=true]")
      )
        continue;
      const text = el.textContent?.trim() ?? "";
      if (
        !/^(?:₹\s*\d{1,5}(?:\.\d{1,2})?|MRP|add to cart|in stock|out of stock|sold out|\d{1,4}\s*(?:ml|ltr|l|kg|g))$/i.test(
          text,
        )
      )
        continue;
      const tag = doc.createElement(el.localName);
      if (el.localName === "button") tag.setAttribute("type", "button");
      tag.textContent = text;
      body.append(tag);
      if (
        (detail && /^add to cart$/i.test(text)) ||
        body.children.length >= 100
      )
        break;
    }
    const link = canonical
      ? `<link rel="canonical" href="${canonical.replaceAll("&", "&amp;")}">`
      : "";
    return `<!doctype html><html lang="en"><head>${link}</head>${body.outerHTML}</html>`;
  } catch {
    return "";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function inrPaise(text: string): number {
  const [whole, frac = ""] = text.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

function fromPaise(paise: number): string | undefined {
  if (!Number.isSafeInteger(paise) || paise <= 0) return undefined;
  const whole = Math.floor(paise / 100);
  const frac = paise % 100;
  const wholeText = String(whole);
  if (!/^(?:0|[1-9]\d{0,13})$/.test(wholeText)) return undefined;
  if (frac === 0) return whole === 0 ? undefined : wholeText;
  const fracText = String(frac).padStart(2, "0").replace(/0$/, "");
  return `${wholeText}.${fracText}`;
}

function inrFromNumber(value: number): string | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const paise = Math.round(value * 100);
  if (Math.abs(value * 100 - paise) > 1e-6) return undefined;
  return fromPaise(paise);
}

function normalizeInr(text: string): string | undefined {
  if (!PRICE_TEXT.test(text)) return undefined;
  const [whole, frac] = text.split(".");
  if (!whole) return undefined;
  if (!frac) return whole === "0" ? undefined : whole;
  const trimmed = frac.replace(/0+$/, "");
  if (!trimmed) return whole === "0" ? undefined : whole;
  return `${whole}.${trimmed}`;
}

function integerPaise(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isInteger(value)) {
    return paiseToInr(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return paiseToInr(value.trim());
  }
  return undefined;
}

function phoneLike(text: string): boolean {
  return /(?:\+91[\s-]?)?[6-9]\d{9}/.test(text.replace(/[\s-]/g, ""));
}

function pageHref(url: URL): string {
  const base = `${url.origin}${url.pathname}`;
  if (url.hostname !== "www.flipkart.com") return base;
  const params = new URLSearchParams();
  for (const key of ["marketplace", "pid"]) {
    for (const value of url.searchParams.getAll(key)) params.append(key, value);
  }
  return `${base}?${params}`;
}

function httpsUrl(value: unknown, base: URL): string | undefined {
  if (typeof value !== "string" || !value || value.length > 2048)
    return undefined;
  if (
    /[\s\\]/.test(value) ||
    [...value].some((char) => char.charCodeAt(0) < 32)
  ) {
    return undefined;
  }
  try {
    const url = new URL(value, base);
    if (url.protocol !== "https:" || url.username || url.password)
      return undefined;
    return pageHref(url);
  } catch {
    return undefined;
  }
}

function typeNames(node: Record<string, unknown>): string[] {
  const raw = node["@type"];
  const list = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  return list.map((item) => String(item).toLowerCase());
}

function hasType(node: Record<string, unknown>, name: string): boolean {
  const needle = name.toLowerCase();
  return typeNames(node).some(
    (type) =>
      type === needle ||
      type.endsWith(`/${needle}`) ||
      type.endsWith(`:${needle}`),
  );
}

function collectProducts(node: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectProducts(item, out);
    return;
  }
  if (!isRecord(node)) return;
  if (hasType(node, "Product")) out.push(node);
  if (Array.isArray(node["@graph"])) collectProducts(node["@graph"], out);
  if (!Array.isArray(node.itemListElement)) return;
  for (const item of node.itemListElement) {
    if (!isRecord(item)) continue;
    collectProducts(item.item ?? item, out);
  }
}

function offerNodes(
  product: Record<string, unknown>,
): Record<string, unknown>[] {
  const offers = product.offers;
  if (Array.isArray(offers)) return offers.filter(isRecord);
  if (!isRecord(offers)) return [];
  if (Array.isArray(offers.offers)) return offers.offers.filter(isRecord);
  return [offers];
}

function listPrice(offer: Record<string, unknown>): unknown {
  const specs = offer.priceSpecification;
  const list = Array.isArray(specs) ? specs : isRecord(specs) ? [specs] : [];
  for (const spec of list) {
    if (!isRecord(spec)) continue;
    if (/ListPrice|MSRP|SRP|StrikethroughPrice/i.test(String(spec.priceType))) {
      return spec.price;
    }
  }
  return undefined;
}

function saleSpec(offer: Record<string, unknown>): unknown {
  const specs = offer.priceSpecification;
  const list = Array.isArray(specs) ? specs : isRecord(specs) ? [specs] : [];
  for (const spec of list) {
    if (!isRecord(spec)) continue;
    if (/SalePrice/i.test(String(spec.priceType))) return spec.price;
  }
  return undefined;
}

function inrCurrency(offer: Record<string, unknown>, price: unknown): boolean {
  if (typeof price === "string" && price.includes("₹")) return true;
  return (
    typeof offer.priceCurrency === "string" &&
    offer.priceCurrency.toUpperCase() === "INR"
  );
}

function schemaPrice(product: Record<string, unknown>): {
  priceInr?: string;
  ambiguous: boolean;
} {
  const offers = offerNodes(product);
  let selling: string | undefined;
  let ambiguous = false;
  let saw = false;
  for (const offer of offers) {
    const list = listPrice(offer);
    const raw = offer.price ?? saleSpec(offer);
    if (raw == null) {
      if (list != null) saw = true;
      continue;
    }
    saw = true;
    if (!inrCurrency(offer, raw)) {
      ambiguous = true;
      continue;
    }
    const parsed = schemaSellingPrice(
      raw,
      list === undefined ? undefined : list,
    );
    if (!parsed || (selling && selling !== parsed)) ambiguous = true;
    else selling = parsed;
  }
  if (selling && !ambiguous) return { priceInr: selling, ambiguous: false };
  return { ambiguous: ambiguous || saw || !selling };
}

function schemaStock(product: Record<string, unknown>): boolean | undefined {
  const values = offerNodes(product).map((offer) =>
    availabilityFromSchema(offer.availability),
  );
  values.push(availabilityFromSchema(product.availability));
  const known = values.filter((value) => value !== undefined);
  if (!known.length) return undefined;
  if (known.every((value) => value === known[0])) return known[0];
  return undefined;
}

function variantOf(product: Record<string, unknown>, label: string): string {
  const color = textField(product.color);
  if (color) return color;
  const extras = product.additionalProperty;
  const list = Array.isArray(extras) ? extras : extras ? [extras] : [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const name = String(item.name ?? "").toLowerCase();
    if (name !== "variant" && name !== "flavour" && name !== "flavor") continue;
    const value = textField(item.value);
    if (value) return value;
  }
  return label;
}

function packOf(product: Record<string, unknown>): string | undefined {
  const direct = packText(product.size) ?? packText(product.weight);
  if (direct) return direct;
  if (isRecord(product.weight)) {
    const unit = unitCode(product.weight.unitCode ?? product.weight.unitText);
    if (unit) return packText(`${String(product.weight.value ?? "")} ${unit}`);
  }
  return packText(product.name);
}

function unitCode(value: unknown): string | undefined {
  switch (String(value ?? "").toUpperCase()) {
    case "MLT":
    case "ML":
      return "ml";
    case "LTR":
    case "L":
      return "l";
    case "GRM":
    case "G":
      return "g";
    case "KGM":
    case "KG":
      return "kg";
    default:
      return undefined;
  }
}

function productUrlOf(
  product: Record<string, unknown>,
  provider: CaptureProvider,
  pageUrl: URL,
  pageFallback: () => string | undefined,
): string | undefined {
  for (const offer of offerNodes(product)) {
    const href = httpsUrl(offer.url, pageUrl);
    if (href && productIdFromUrl(provider, href)) return href;
  }
  const own = httpsUrl(product.url ?? product["@id"], pageUrl);
  if (own && productIdFromUrl(provider, own)) return own;
  const fallback = pageFallback();
  if (fallback && productIdFromUrl(provider, fallback)) return fallback;
  return undefined;
}

function readKeys(
  obj: Record<string, unknown>,
  keys: readonly string[],
  visible: ReadonlySet<string>,
): { value?: string; present: boolean; unconfirmed: boolean } {
  let present = false;
  let unconfirmed = false;
  for (const key of keys) {
    if (!(key in obj) || obj[key] == null || obj[key] === "") continue;
    present = true;
    const value = /paise/i.test(key)
      ? paiseToInr(obj[key])
      : confirmAmount(obj[key], visible);
    if (value) return { value, present: true, unconfirmed: false };
    unconfirmed = true;
  }
  return { present, unconfirmed };
}

function ownText(el: Element): string {
  let text = "";
  for (const child of el.childNodes) {
    if (child.nodeType === 3) text += child.textContent ?? "";
  }
  return text;
}

function marked(el: Element, words: string[], tags: string[]): boolean {
  let current: Element | null = el;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (tags.includes(current.tagName)) return true;
    const blob =
      `${current.id} ${current.getAttribute("class") ?? ""} ${current.getAttribute("style") ?? ""}`.toLowerCase();
    if (words.some((word) => blob.includes(word))) return true;
    current = current.parentElement;
  }
  return false;
}

type Piece = { text: string; el: Element; last: Node };

/** The texts as they stand on the page. React splits "₹{5} OFF" into several nodes; here it is one. */
function textPieces(root: Document | Element): Piece[] {
  const pieces: Piece[] = [];
  visitText(root, (text, el, node) => {
    const piece = pieces.at(-1);
    if (piece?.el === el) {
      let before = node.previousSibling;
      while (before?.nodeType === 8) before = before.previousSibling;
      piece.text += before === piece.last ? text : ` ${text}`;
      piece.last = node;
    } else if (text.trim()) pieces.push({ text, el, last: node });
  });
  return pieces;
}

/** Whether a box holds the word and `near`, but not `far`. */
function closer(word: Piece, near: Piece, far?: Piece): boolean {
  if (!far) return false;
  let box: Element | null = word.el;
  while (box && !box.contains(near.el)) box = box.parentElement;
  return !!box && !box.contains(far.el);
}

/** A saving, a cashback, a fee or the like: an amount on the card that is not what the product costs. */
function isExtra(pieces: Piece[], at: number, start: number, end: number) {
  const piece = pieces[at];
  if (!piece) return false;
  const before = piece.text.slice(0, start);
  const after = piece.text.slice(end);
  return (
    EXTRA_AFTER.test(after) ||
    /^\s*delivery\s*$/i.test(after) ||
    /^\s*[-−]\s*$/.test(before) ||
    (EXTRA_BEFORE.test(before) && !PERCENT_BEFORE.test(before))
  );
}

/** The same when the word stands in an element of its own, beside the amount's. */
function besideExtra(pieces: Piece[], at: number, start: number, end: number) {
  const piece = pieces[at];
  if (!piece) return false;
  const next = pieces[at + 1];
  if (
    next &&
    !piece.text.slice(end).trim() &&
    EXTRA_AFTER.test(next.text) &&
    !(pieces[at + 2] && closer(next, pieces[at + 2] as Piece, piece))
  )
    return true;
  const prev = pieces[at - 1];
  if (!prev || piece.text.slice(0, start).trim()) return false;
  const other = pieces[at - 2];
  return (
    (prev.el.contains(piece.el) ? EXTRA_BEFORE : EXTRA_LABEL).test(prev.text) &&
    !PERCENT_BEFORE.test(`${other?.text ?? ""} ${prev.text}`) &&
    !(other && closer(prev, other, piece))
  );
}

function zeptoPrices(card: Element) {
  const hits = [];
  const pieces = textPieces(card);
  for (const [at, { text, el }] of pieces.entries()) {
    if (
      el.localName !== "span" ||
      el.children.length ||
      el.firstChild?.nodeValue !== "₹"
    )
      continue;
    const inr = parseInr(text);
    if (!inr) continue;
    const mrp =
      marked(el, ["mrp", "line-through"], ["S", "DEL", "STRIKE"]) ||
      (typeof getComputedStyle === "function" &&
        getComputedStyle(el).textDecorationLine.includes("line-through"));
    if (!mrp && besideExtra(pieces, at, 0, text.length)) continue;
    hits.push({ inr, mrp, labeled: false });
  }
  return hits.length ? hits : collectPrices(card);
}

function collectPrices(
  root: Document | Element,
): { inr: string; mrp: boolean; labeled: boolean }[] {
  const hits: {
    inr: string;
    mrp: boolean;
    labeled: boolean;
    perUnit: boolean;
  }[] = [];
  let preceding = "";
  const pieces = textPieces(root);
  for (const [at, { text, el }] of pieces.entries()) {
    const before = preceding;
    preceding = `${preceding} ${text.trim()}`.trim().slice(-32);
    if (!/[₹]|rs\.?|inr/i.test(text)) continue;
    const struck = marked(
      el,
      ["mrp", "line-through", "linethrough", "strikethrough"],
      ["S", "DEL", "STRIKE"],
    );
    const labeled =
      !struck &&
      marked(el, ["selling", "sale-price", "offer-price", "final-price"], []);
    for (const match of text.matchAll(MARKED_PRICE)) {
      const end = match.index + match[0].length;
      const inr = parseInr(match[0]);
      if (!inr || isExtra(pieces, at, match.index, end)) continue;
      const mrp =
        struck || MRP_LABEL.test(`${before} ${text.slice(0, match.index)}`);
      if (!mrp && besideExtra(pieces, at, match.index, end)) continue;
      const after = text.slice(end);
      hits.push({
        inr,
        mrp,
        labeled,
        perUnit: PER_UNIT.test(
          after.trim() ? after : (pieces[at + 1]?.text ?? ""),
        ),
      });
    }
  }
  // "₹6.20/100 ml" is no price for the pack. Alone on the card it is all there is to read.
  const whole = hits.filter((hit) => !hit.perUnit);
  return whole.length ? whole : hits;
}

function unique(hits: { inr: string }[]): string | undefined {
  const values = [...new Set(hits.map((hit) => hit.inr))];
  return values.length === 1 ? values[0] : undefined;
}

function packFromClass(doc: Document): string | undefined {
  for (const el of doc.querySelectorAll("body *")) {
    const blob = `${el.id} ${el.getAttribute("class") ?? ""}`.toLowerCase();
    if (!/unit|pack|weight|size/.test(blob)) continue;
    const pack = packText(el.textContent ?? "");
    if (pack) return pack;
  }
  return undefined;
}

function visitText(
  root: Document | Element,
  visit: (text: string, el: Element, node: Node) => void,
) {
  const body = "body" in root ? root.body : root;
  if (!body) return;
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      if (node.parentElement)
        visit(node.textContent ?? "", node.parentElement, node);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (
      el.tagName === "SCRIPT" ||
      el.tagName === "STYLE" ||
      el.tagName === "NOSCRIPT"
    ) {
      return;
    }
    for (const child of el.childNodes) walk(child);
  };
  walk(body);
}

export function visibleText(root: Document | Element): string {
  const parts: string[] = [];
  visitText(root, (text) => parts.push(text));
  return parts.join(" ");
}
