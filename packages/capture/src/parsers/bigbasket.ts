import { isProductId, parseUrl } from "../../../comparison/dist/product-id.js";
import {
  availabilityFromSchema,
  availabilityFromText,
  type Candidate,
  concealed,
  embeddedPrice,
  explicitStock,
  type PageRead,
  type ParsedOffer,
  packText,
  productIdFromUrl,
  readNextData,
  readStore,
  storeId,
  textField,
  visibleInrAmounts,
  walkObjects,
} from "./common.js";

const KEYS = {
  selling: ["sp", "selling_price", "sellingPrice", "offer_price", "offerPrice"],
  price: ["price", "base_price", "basePrice"],
  mrp: ["mrp", "mrp_price", "mrpPrice"],
};

const BOOL_KEYS = ["bbnow", "isBbnow", "is_bbnow"] as const;
const SERVICE_VALUES = new Set([
  "bbnow",
  "bb-now",
  "bigbasket now",
  "quick",
  "quick delivery",
]);
const TEXT = /\bbbnow\b|\bbb now\b|\bbigbasket now\b|\bquick delivery\b/i;
// The bbnow card badge and location bar read "10 mins" / "Delivers in 8 mins".
const MINUTES = /^(?:delivers in )?\d{1,2} mins?$/i;
// The badge of a card that comes later: "5 hrs". It never proves quick delivery.
const HOURS = /^\W*(?:delivers in )?(\d{1,2}) ?(?:hrs?|hours?)$/i;
const SCHEDULED = /\b(?:scheduled?|tomorrow|next[ -]day|delivery slot)\b/i;

function digitId(value: unknown): string | undefined {
  const raw =
    typeof value === "number" && Number.isSafeInteger(value) && value > 0
      ? String(value)
      : typeof value === "string" && /^[1-9]\d{0,11}$/.test(value)
        ? value
        : undefined;
  return raw && isProductId("bigbasket", raw) ? raw : undefined;
}

function hasPrice(obj: Record<string, unknown>): boolean {
  return KEYS.selling.concat(KEYS.price, KEYS.mrp).some((key) => {
    const value = obj[key];
    return value != null && value !== "";
  });
}

function fieldId(obj: Record<string, unknown>): string | undefined {
  for (const key of ["product_id", "productId", "sku_id", "skuId"]) {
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
  for (const key of ["url", "productUrl", "product_url", "absolute_url"]) {
    if (typeof obj[key] !== "string") continue;
    try {
      const url = new URL(obj[key], page);
      const href = `${url.origin}${url.pathname}`;
      if (productIdFromUrl("bigbasket", href) === id) return href;
    } catch {
      // Ignore a non-URL embedded next to the product id.
    }
  }
  if (productIdFromUrl("bigbasket", page.href) === id) {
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
  for (const key of ["availability", "availability_status", "avail_status"]) {
    const value = obj[key];
    if (typeof value !== "string") continue;
    const parsed = availabilityFromSchema(value) ?? availabilityFromText(value);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function objectQuick(obj: Record<string, unknown>): boolean | undefined {
  let quick: boolean | undefined;
  for (const key of BOOL_KEYS) {
    if (obj[key] === false) return false;
    if (obj[key] === true) quick = true;
  }
  for (const key of [
    "deliveryType",
    "delivery_type",
    "service",
    "fulfillment",
  ]) {
    const value = obj[key];
    if (typeof value !== "string") continue;
    if (SCHEDULED.test(value)) return false;
    if (SERVICE_VALUES.has(value.trim().toLowerCase())) quick = true;
  }
  return quick;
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

function delivery(
  root: Element,
  hidden: (el: Element) => boolean,
  hours: number[] = [],
) {
  let quick: boolean | undefined;
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (
      el.closest("script, style, noscript, nav, footer, header") ||
      hidden(el)
    )
      continue;
    for (const bit of [
      ownText(el),
      el.getAttribute("data-service") ?? "",
      el.getAttribute("aria-label") ?? "",
      el.getAttribute("alt") ?? "",
      el.getAttribute("title") ?? "",
    ]) {
      const value = bit.replace(/\s+/g, " ").trim();
      if (SCHEDULED.test(value)) return false;
      const late = Number(HOURS.exec(value)?.[1]);
      if (late) hours.push(late);
      if (
        value.length > 0 &&
        value.length <= 48 &&
        (TEXT.test(value) || MINUTES.test(value))
      )
        quick = true;
    }
  }
  return quick;
}

/** The mark inside this one card. A card that also says hours isn't quick. */
export function bigbasketQuickCard(card: Element): boolean {
  const hours: number[] = [];
  return (
    delivery(card, concealed(card.ownerDocument), hours) === true &&
    !hours.length
  );
}

/**
 * The page is still being put together: none of its cards says when it comes, neither in minutes nor in hours or on
 * another day, or the header's "Delivers in" has no number yet.
 */
export function bigbasketUntimed(doc: Document): boolean {
  // biome-ignore lint/performance/useDomNodeTextContent: the rendered page, not inline script payloads.
  if (/\bdelivers in(?!\s*\d)/i.test(doc.body?.innerText ?? "")) return true;
  const hidden = concealed(doc);
  return ![...doc.querySelectorAll('li,article,[role="listitem"]')].some(
    (card) => {
      const hours: number[] = [];
      return (
        !!card.querySelector('a[href*="/pd/"]') &&
        (delivery(card, hidden, hours) !== undefined || hours.length > 0)
      );
    },
  );
}

function embeddedBigbasket(
  doc: Document,
  url: URL,
  record: (id: string, quick?: boolean) => void,
): ParsedOffer[] {
  const visible = visibleInrAmounts(doc);
  const found = new Map<string, ParsedOffer>();
  const pageId = productIdFromUrl("bigbasket", url.href);
  for (const block of jsonBlocks(doc)) {
    walkObjects(block, (obj) => {
      const id = fieldId(obj);
      if (obj === block && pageId && !id) record(pageId, objectQuick(obj));
      if (!id) return;
      const productUrl = productLink(id, obj, url);
      if (!productUrl) return;
      record(id, objectQuick(obj));
      if (found.size >= 40 || found.has(id)) return;
      const label = labelOf(obj.name, obj.title, obj.desc, obj.product_name);
      if (!label) return;
      const priced = embeddedPrice(obj, visible, KEYS);
      if (!priced.priceInr && !priced.ambiguous) return;
      const pack =
        packText(obj.w) ??
        packText(obj.pack_desc) ??
        packText(obj.weight) ??
        packText(obj.unit) ??
        packText(obj.pack) ??
        packText(label);
      const row: ParsedOffer = {
        productUrl,
        productId: id,
        label,
        variant:
          labelOf(obj.variant, obj.flavor, obj.flavour, obj.brand) ?? label,
        storeId: storeId(obj.storeId ?? obj.store_id ?? obj.dark_store_id),
        ambiguous: priced.ambiguous,
      };
      if (pack) row.pack = pack;
      if (priced.priceInr && visible.has(priced.priceInr))
        row.priceInr = priced.priceInr;
      if (priced.unitUnknown) row.unitUnknown = true;
      const available = stockOf(obj);
      if (available !== undefined) row.available = available;
      found.set(id, row);
    });
  }
  return [...found.values()];
}

export function readBigbasket(doc: Document, url: URL): PageRead {
  const service = new Map<string, boolean>();
  const record = (id: string, quick?: boolean) => {
    if (quick !== undefined && service.get(id) !== false)
      service.set(id, quick);
  };
  const hidden = concealed(doc);
  const pageId = productIdFromUrl("bigbasket", url.href);
  if (pageId && doc.body) {
    const related = [...doc.body.querySelectorAll("a[href]")].some((anchor) => {
      const href = parseUrl(anchor.getAttribute("href") ?? "", url);
      const id = href && productIdFromUrl("bigbasket", href.href);
      return id && id !== pageId;
    });
    const late: number[] = [];
    const quick = delivery(doc.body, hidden, late);
    // The hours may be a related card's. Only without such cards are they this product's.
    if (!related) record(pageId, late.length ? false : quick);
    else if (quick === false) record(pageId, quick);
  }
  const hours: number[] = [];
  let others = false;
  const report = readStore(
    "bigbasket",
    doc,
    url,
    (doc, url) => embeddedBigbasket(doc, url, record),
    (id) => service.get(id) === true,
    (card, id) => {
      const before = hours.length;
      const quick = delivery(card, hidden, hours);
      const late = hours.length > before;
      if (quick === false || !late) others = true;
      // A card that comes in hours isn't quick, whatever mark it also has.
      record(id, late ? false : quick);
    },
  );
  // Only the cards' own times, and only while every card gives one in hours.
  if (hours.length && !others && ![...service.values()].includes(true))
    report.flags.unshift({
      code: `hoursOnly:${Math.min(...hours)}-${Math.max(...hours)}`,
      detail: "The cards say they come in hours",
    });
  return report;
}

export function parseBigbasket(doc: Document, url: URL): Candidate[] {
  return readBigbasket(doc, url).candidates;
}
