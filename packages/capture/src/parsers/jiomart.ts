import { isProductId } from "../../../comparison/dist/product-id.js";
import {
  availabilityFromSchema,
  availabilityFromText,
  type Candidate,
  embeddedPrice,
  explicitStock,
  finishOffer,
  noteSkuMapping,
  type PageRead,
  type ParsedOffer,
  packText,
  parseInr,
  productIdFromUrl,
  productImage,
  readNextData,
  readStore,
  storeId,
  textField,
  visibleInrAmounts,
  walkObjects,
} from "./common.js";

const KEYS = {
  selling: [
    "selling_price",
    "sellingPrice",
    "offer_price",
    "offerPrice",
    "discounted_price",
    "discountedPrice",
  ],
  price: ["price"],
  mrp: ["mrp", "mrp_price", "mrpPrice"],
};

const BOOL_KEYS = [
  "quickDelivery",
  "isQuickDelivery",
  "is_quick_delivery",
  "jiomartQuick",
] as const;
const SERVICE_VALUES = new Set(["quick", "quick delivery", "jiomart quick"]);
const TEXT = /\bjiomart quick\b|\bquick delivery\b/i;

/**
 * JioMart's own words, each tested against one element's whole text.
 * Empty until read on the real page: without them a card stays "not confirmed".
 */
const JIOMART_WORDS: Words = {
  laterList: [/^delivery in \d{1,2} days or more$/i],
  later: [],
  notHere: [],
};
type Words = {
  /** The line over a whole list whose cards say nothing of their delivery. */
  laterList: readonly RegExp[];
  /** A card's delivery line that means later than quick delivery. */
  later: readonly RegExp[];
  /** JioMart's sentence that it doesn't deliver at this place. */
  notHere: readonly RegExp[];
};

function says(el: Element | null, words: readonly RegExp[]): boolean {
  const text = (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  return words.some((word) => word.test(text));
}

function saysNotHere(doc: Document, words: Words): boolean {
  if (!words.notHere.length) return false;
  return [...doc.querySelectorAll("body *")].some(
    (el) =>
      !el.closest(
        "script, style, noscript, template, [hidden], [aria-hidden=true], [data-product-slug]",
      ) &&
      el.checkVisibility?.() !== false &&
      says(el, words.notHere),
  );
}

const CARD = "[data-product-slug]";
const HEADING = "h1, h2, h3, h4, h5, h6, [role=heading]";

/** The cards of the list that such a line stands over, each with the line's time. None if the page doesn't show which list it belongs to. */
function laterCards(doc: Document, words: Words): Map<Element, string> {
  const found = new Map<Element, string>();
  const lines = [...doc.querySelectorAll("body *")].filter(
    (el) =>
      !el.closest(`script, style, template, [hidden], ${CARD}`) &&
      el.checkVisibility?.() !== false &&
      says(el, words.laterList) &&
      ![...el.children].some((child) => says(child, words.laterList)),
  );
  /** Another heading or another such line begins another list. */
  const begins = (el: Element) =>
    lines.some((line) => el.contains(line)) ||
    [el, ...el.querySelectorAll(HEADING)].some(
      (part) => part.matches(HEADING) && !part.closest(CARD),
    );
  for (const line of lines) {
    let at = line;
    for (let box = at.parentElement; box; box = box.parentElement) {
      const children = [...box.children];
      const after = children.slice(children.indexOf(at) + 1);
      const end = after.findIndex(begins);
      const cards = (end < 0 ? after : after.slice(0, end)).flatMap((el) =>
        el.matches(CARD) ? [el] : [...el.querySelectorAll(CARD)],
      );
      const time = /\bin \d{1,2} days or more$/i.exec(
        (line.textContent ?? "").replace(/\s+/g, " ").trim(),
      )?.[0];
      for (const card of cards) found.set(card, time?.toLowerCase() ?? "later");
      // With cards only before it in its box, it is no line over a list.
      if (cards.length || end >= 0 || box.querySelector(CARD)) break;
      at = box;
    }
  }
  return found;
}

/** JioMart's sign for quick delivery, as a class or as a word of its own. */
const looksQuick = (card: Element) =>
  !!card.querySelector(".quickDelivery") ||
  [...card.querySelectorAll("*")].some((el) =>
    /^quick$/i.test((el.textContent ?? "").trim()),
  );

function digitId(value: unknown): string | undefined {
  const raw =
    typeof value === "number" && Number.isSafeInteger(value) && value > 0
      ? String(value)
      : typeof value === "string" && /^[1-9]\d{0,11}$/.test(value)
        ? value
        : undefined;
  return raw && isProductId("jiomart", raw) ? raw : undefined;
}

function hasPrice(obj: Record<string, unknown>): boolean {
  return KEYS.selling.concat(KEYS.price, KEYS.mrp).some((key) => {
    const value = obj[key];
    return value != null && value !== "";
  });
}

function fieldId(obj: Record<string, unknown>): string | undefined {
  for (const key of ["product_id", "productId", "sku_id"]) {
    const id = digitId(obj[key]);
    if (id) return id;
  }
  return hasPrice(obj) ? digitId(obj.id) : undefined;
}

function productLink(
  id: string,
  obj: Record<string, unknown>,
  page: URL,
): string | undefined {
  for (const key of ["url", "productUrl", "product_url", "link"]) {
    if (typeof obj[key] !== "string") continue;
    try {
      const url = new URL(obj[key], page);
      const href = `${url.origin}${url.pathname}`;
      if (productIdFromUrl("jiomart", href) === id) return href;
    } catch {
      // Ignore a non-URL embedded next to the product id.
    }
  }
  if (productIdFromUrl("jiomart", page.href) === id) {
    return `${page.origin}${page.pathname}`;
  }
  return undefined;
}

function labelOf(...values: unknown[]): string | undefined {
  for (const value of values) {
    const text = textField(value);
    if (text) return text;
  }
  return undefined;
}

function ownText(el: Element): string {
  let text = "";
  for (const child of el.childNodes) {
    if (child.nodeType === 3) text += child.textContent ?? "";
  }
  return text;
}

function stockOf(obj: Record<string, unknown>): boolean | undefined {
  const direct = explicitStock(obj);
  if (direct !== undefined) return direct;
  for (const key of [
    "availability",
    "availability_status",
    "availabilityStatus",
  ]) {
    const value = obj[key];
    if (typeof value !== "string") continue;
    const parsed = availabilityFromSchema(value) ?? availabilityFromText(value);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function objectQuick(obj: Record<string, unknown>): boolean {
  for (const key of BOOL_KEYS) {
    if (obj[key] === true) return true;
  }
  for (const key of [
    "deliveryType",
    "delivery_type",
    "service",
    "fulfillment",
  ]) {
    const value = obj[key];
    if (
      typeof value === "string" &&
      SERVICE_VALUES.has(value.trim().toLowerCase())
    ) {
      return true;
    }
  }
  return false;
}

function jsonBlocks(doc: Document): unknown[] {
  const blocks: unknown[] = [];
  const next = readNextData(doc);
  if (next !== undefined) blocks.push(next);
  for (const node of doc.querySelectorAll("script")) {
    if (node.getAttribute("id") === "__NEXT_DATA__") continue;
    if (
      (node.getAttribute("type") ?? "").toLowerCase() !== "application/json"
    ) {
      continue;
    }
    const text = node.textContent ?? "";
    // shortcut: skip embedded JSON over 2MB, raise if a store inlines a larger catalog
    if (text.length > 2_000_000) continue;
    try {
      blocks.push(JSON.parse(text));
    } catch {
      // Broken embedded block. Skip it.
    }
  }
  return blocks;
}

function pageShows(doc: Document): boolean {
  const root = doc.body ?? doc.documentElement;
  if (!root) return false;
  for (const el of root.querySelectorAll("*")) {
    if (
      el.closest(
        "script, style, noscript, nav, footer, header, [hidden], [aria-hidden=true]",
      )
    )
      continue;
    const marked = (el.getAttribute("data-service") ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (marked.length > 0 && marked.length <= 48 && TEXT.test(marked))
      return true;
    for (const bit of [
      ownText(el),
      el.getAttribute("aria-label") ?? "",
      el.getAttribute("alt") ?? "",
      el.getAttribute("title") ?? "",
    ]) {
      const value = bit.replace(/\s+/g, " ").trim();
      if (value.length > 0 && value.length <= 48 && TEXT.test(value))
        return true;
    }
  }
  return false;
}

function embeddedJiomart(doc: Document, url: URL): ParsedOffer[] {
  const visible = visibleInrAmounts(doc);
  const found = new Map<string, ParsedOffer>();
  for (const block of jsonBlocks(doc)) {
    walkObjects(block, (obj) => {
      if (found.size >= 40) return;
      const id = fieldId(obj);
      if (!id || found.has(id)) return;
      const productUrl = productLink(id, obj, url);
      if (!productUrl) return;
      const label = labelOf(
        obj.product_name,
        obj.productName,
        obj.name,
        obj.title,
      );
      if (!label) return;
      const priced = embeddedPrice(obj, visible, KEYS);
      if (!priced.priceInr && !priced.ambiguous) return;
      const pack =
        packText(obj.weight) ??
        packText(obj.pack_size) ??
        packText(obj.packSize) ??
        packText(obj.size) ??
        packText(obj.unit) ??
        packText(label);
      const row: ParsedOffer = {
        productUrl,
        productId: id,
        label,
        variant: labelOf(obj.variant, obj.flavor, obj.flavour) ?? label,
        storeId: storeId(obj.storeId ?? obj.store_id ?? obj.darkStoreId),
        ambiguous: priced.ambiguous,
      };
      if (pack) row.pack = pack;
      if (priced.priceInr && visible.has(priced.priceInr))
        row.priceInr = priced.priceInr;
      if (priced.unitUnknown) row.unitUnknown = true;
      const available = stockOf(obj);
      if (available !== undefined) row.available = available;
      if (objectQuick(obj)) row.quickService = true;
      found.set(id, row);
    });
  }
  return [...found.values()];
}

function listing(doc: Document, url: URL, words: Words): PageRead | undefined {
  const cards = doc.querySelectorAll(
    ".product-listing__searchResultGrid [data-product-slug]",
  );
  if (!cards.length) return;
  const result: PageRead = {
    candidates: [],
    flags: [],
    cardsSeen: cards.length,
  };
  const seen = new Set<string>();
  const inLaterList = laterCards(doc, words);
  const later = new Map<Element, string>();
  for (const card of cards) {
    if (looksQuick(card)) continue;
    const time = inLaterList.get(card);
    if (time) later.set(card, time);
    else if (
      says(
        card.querySelector(".productCard__deliveryPromiseMessage"),
        words.later,
      )
    )
      later.set(card, "later");
  }
  // Quick cards first: a later one never takes a product or a place from them.
  for (const card of [...cards].sort(
    (a, b) => Number(later.has(a)) - Number(later.has(b)),
  )) {
    if (result.candidates.length >= 40) break;
    const wrapper = card.querySelector(".productCard__cardWrapper");
    if (
      !wrapper ||
      wrapper.closest("[hidden]") ||
      /\b(?:Ad|Sponsored)\b/i.test(wrapper.textContent ?? "")
    )
      continue;
    const slug = card.getAttribute("data-product-slug");
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) continue;
    const productUrl = `https://www.jiomart.com/product/${slug}`;
    const productId = productIdFromUrl("jiomart", productUrl);
    const label = textField(
      wrapper.querySelector(".productCard__productTitle")?.textContent,
    );
    if (!productId || !label || seen.has(productId)) continue;
    const pack = packText(
      wrapper.querySelector(".productCard__sizeSpan")?.textContent,
    );
    const priceInr = parseInr(
      wrapper.querySelector(".PriceContainer__currentPrice")?.textContent,
    );
    const mrpInr = parseInr(
      wrapper.querySelector(".PriceContainer__originalPrice")?.textContent,
    );
    const add = wrapper.querySelector(
      'button[aria-label="Add to cart"]:not([disabled]):not([aria-disabled=true])',
    );
    const text = wrapper.textContent ?? "";
    const available = /notify me/i.test(text)
      ? false
      : (availabilityFromText(text) ?? (add ? true : undefined));
    const offer: ParsedOffer = {
      productUrl,
      productId,
      label,
      variant: label,
      storeId: "web",
      ambiguous: !priceInr || !!(mrpInr && Number(mrpInr) < Number(priceInr)),
    };
    if (wrapper.classList.contains("quickDelivery")) offer.quickService = true;
    const time = later.get(card);
    if (time) offer.quickService = false;
    if (pack) offer.pack = pack;
    if (priceInr) offer.priceInr = priceInr;
    if (mrpInr) offer.mrpInr = mrpInr;
    if (available !== undefined) offer.available = available;
    const photo = productImage(card, url);
    if (photo) offer.imageUrl = photo;
    const row = finishOffer("jiomart", offer, "dom");
    if ("flag" in row) result.flags.push(row.flag);
    else {
      seen.add(productId);
      result.candidates.push(
        time ? { ...row.candidate, later: time } : row.candidate,
      );
    }
  }
  // Every card counts, adverts and unreadable ones too: one that says neither leaves it open.
  const quick = result.candidates.filter((row) => !row.later).length;
  if (later.size && later.size + quick === cards.length)
    result.flags = [
      { code: "laterOnly", detail: "Every other card says it comes later" },
    ];
  result.flags = noteSkuMapping(result.flags, result.candidates.length);
  return result;
}

export function readJiomart(
  doc: Document,
  url: URL,
  words = JIOMART_WORDS,
): PageRead {
  const report = readPage(doc, url, words);
  if (
    !report.candidates.length &&
    report.flags[0]?.code !== "hostMismatch" &&
    saysNotHere(doc, words)
  )
    report.flags = [
      { code: "notHere", detail: "JioMart says it doesn't deliver here" },
    ];
  return report;
}

function readPage(doc: Document, url: URL, words: Words): PageRead {
  if (
    url.origin === "https://www.jiomart.com" &&
    !url.username &&
    !url.password &&
    /^\/products\/?$/.test(url.pathname)
  ) {
    const result = listing(doc, url, words);
    if (result) return result;
  }
  const report = readStore(
    "jiomart",
    doc,
    url,
    embeddedJiomart,
    pageShows(doc),
  );
  report.flags = report.flags.filter(
    (flag, i, flags) =>
      flags.findIndex(
        (other) =>
          other.code === flag.code && other.productUrl === flag.productUrl,
      ) === i,
  );
  return report;
}

export function parseJiomart(doc: Document, url: URL): Candidate[] {
  return readJiomart(doc, url).candidates;
}
