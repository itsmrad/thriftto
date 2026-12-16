import { isProductId } from "../../../comparison/dist/product-id.js";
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
  const hidden = concealed(doc);
  for (const el of root.querySelectorAll("*")) {
    if (
      el.closest("script, style, noscript, nav, footer, header") ||
      hidden(el)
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
      if (
        value.length > 0 &&
        value.length <= 48 &&
        (TEXT.test(value) || MINUTES.test(value))
      )
        return true;
    }
  }
  for (const block of jsonBlocks(doc)) {
    if (
      block &&
      typeof block === "object" &&
      BOOL_KEYS.some((key) => Reflect.get(block, key) === true)
    )
      return true;
  }
  return false;
}

function embeddedBigbasket(doc: Document, url: URL): ParsedOffer[] {
  const visible = visibleInrAmounts(doc);
  const found = new Map<string, ParsedOffer>();
  for (const block of jsonBlocks(doc)) {
    walkObjects(block, (obj) => {
      if (found.size >= 40) return;
      const id = fieldId(obj);
      if (!id || found.has(id)) return;
      const productUrl = productLink(id, obj, url);
      if (!productUrl) return;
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
      if (objectQuick(obj)) row.quickService = true;
      found.set(id, row);
    });
  }
  return [...found.values()];
}

export function readBigbasket(doc: Document, url: URL): PageRead {
  return readStore("bigbasket", doc, url, embeddedBigbasket, pageShows(doc));
}

export function parseBigbasket(doc: Document, url: URL): Candidate[] {
  return readBigbasket(doc, url).candidates;
}
