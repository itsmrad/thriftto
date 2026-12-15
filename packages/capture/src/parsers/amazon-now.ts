import { isProductId } from "../../../comparison/dist/product-id.js";
import {
  availabilityFromSchema,
  availabilityFromText,
  type Candidate,
  embeddedPrice,
  explicitStock,
  finishOffer,
  hostProvider,
  jsonLdOffers,
  noteSkuMapping,
  type PageRead,
  type ParsedOffer,
  packText,
  parseInr,
  productIdFromUrl,
  readNextData,
  readStore,
  storeId,
  textField,
  visibleInrAmounts,
  walkObjects,
} from "./common.js";

const KEYS = {
  selling: [
    "buyingPrice",
    "priceToPayAmount",
    "sellingPrice",
    "selling_price",
    "offerPrice",
    "offer_price",
    "salePrice",
    "sale_price",
  ],
  price: ["price", "priceAmount"],
  mrp: ["listPriceAmount", "listPrice", "wasPrice", "mrp", "maxRetailPrice"],
};

const PRICE_ROOTS = [
  "corePriceDisplay_desktop_feature_div",
  "corePriceDisplay_mobile_feature_div",
  "corePrice_feature_div",
];
const LEGACY_PRICE = [
  "priceblock_dealprice",
  "priceblock_ourprice",
  "priceblock_saleprice",
];
const BOOL_KEYS = ["amazonNow", "isAmazonNow", "is_amazon_now"] as const;
const SERVICE_VALUES = new Set(["amazon now", "amazon-now", "amazon_now"]);
const TEXT = /\bamazon now\b/i;
const TOKEN = /(?:^|[^a-z0-9])amazon-?now(?:[^a-z0-9]|$)/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function asin(value: unknown): string | undefined {
  if (typeof value !== "string" || !isProductId("amazon-now", value)) {
    return undefined;
  }
  return value;
}

function fieldId(obj: Record<string, unknown>): string | undefined {
  for (const key of ["asin", "ASIN"]) {
    const id = asin(obj[key]);
    if (id) return id;
  }
  return undefined;
}

function productLink(
  id: string,
  obj: Record<string, unknown>,
  page: URL,
): string {
  for (const key of ["url", "productUrl", "product_url", "link"]) {
    if (typeof obj[key] !== "string") continue;
    try {
      const url = new URL(obj[key], page);
      const href = `${url.origin}${url.pathname}${url.search}`;
      if (productIdFromUrl("amazon-now", href) === id) return href;
    } catch {
      // Ignore a non-URL embedded next to the ASIN.
    }
  }
  if (productIdFromUrl("amazon-now", page.href) === id) {
    return `${page.origin}${page.pathname}${page.search}`;
  }
  return `https://www.amazon.in/dp/${id}`;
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

function scalar(value: unknown): unknown {
  if (typeof value === "number" || typeof value === "string") return value;
  if (!isRecord(value)) return undefined;
  return scalar(value.amount ?? value.price);
}

function pricedFields(obj: Record<string, unknown>): Record<string, unknown> {
  const { listPrice, priceToPay, ...rest } = obj;
  const out: Record<string, unknown> = { ...rest };
  const pay = scalar(priceToPay);
  const list = scalar(listPrice);
  if (pay !== undefined) out.priceToPayAmount = pay;
  if (list !== undefined) out.listPriceAmount = list;
  return out;
}

function stockOf(obj: Record<string, unknown>): boolean | undefined {
  const direct = explicitStock(obj);
  if (direct !== undefined) return direct;
  for (const key of [
    "availability",
    "availabilityStatus",
    "availability_status",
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
  for (const key of ["deliveryType", "delivery_type", "service", "program"]) {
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
    if (el.closest("script, style, noscript")) continue;
    const blob = `${el.id} ${el.getAttribute("class") ?? ""}`;
    if (TOKEN.test(blob)) return true;
    const marked = (el.getAttribute("data-service") ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (marked.length > 0 && marked.length <= 48 && TEXT.test(marked))
      return true;
    if (el.closest("nav, footer, header")) continue;
    const bits = [
      ownText(el),
      el.getAttribute("aria-label") ?? "",
      el.getAttribute("alt") ?? "",
      el.getAttribute("title") ?? "",
    ];
    for (const bit of bits) {
      const value = bit.replace(/\s+/g, " ").trim();
      if (value.length > 0 && value.length <= 48 && TEXT.test(value))
        return true;
    }
  }
  for (const block of jsonBlocks(doc)) {
    let found = false;
    walkObjects(block, (obj) => {
      for (const key of BOOL_KEYS) {
        if (obj[key] === true) found = true;
      }
    });
    if (found) return true;
  }
  return false;
}

function embeddedAmazon(doc: Document, url: URL): ParsedOffer[] {
  const visible = visibleInrAmounts(doc);
  const found = new Map<string, ParsedOffer>();
  for (const block of jsonBlocks(doc)) {
    walkObjects(block, (obj) => {
      if (found.size >= 40) return;
      const id = fieldId(obj);
      if (!id || found.has(id)) return;
      const label = labelOf(obj.title, obj.name, obj.productTitle);
      if (!label) return;
      const priced = embeddedPrice(pricedFields(obj), visible, KEYS);
      if (!priced.priceInr && !priced.ambiguous) return;
      const pack =
        packText(obj.size) ??
        packText(obj.weight) ??
        packText(obj.pack) ??
        packText(label);
      const row: ParsedOffer = {
        productUrl: productLink(id, obj, url),
        productId: id,
        label,
        variant:
          labelOf(obj.variant, obj.flavor, obj.colour, obj.color) ?? label,
        storeId: storeId(obj.storeId ?? obj.store_id ?? obj.darkStoreId),
        ambiguous: priced.ambiguous,
      };
      if (pack) row.pack = pack;
      if (priced.priceInr) row.priceInr = priced.priceInr;
      if (priced.unitUnknown) row.unitUnknown = true;
      const available = stockOf(obj);
      if (available !== undefined) row.available = available;
      if (objectQuick(obj)) row.quickService = true;
      found.set(id, row);
    });
  }
  return [...found.values()];
}

function sellingIn(root: Element): string | undefined {
  const prices = new Set<string>();
  for (const el of root.querySelectorAll(".a-offscreen")) {
    if (el.closest(".a-text-price")) continue;
    if (!el.closest(".a-price")) continue;
    const inr = parseInr(el.textContent ?? "");
    if (inr) prices.add(inr);
  }
  return prices.size === 1 ? [...prices][0] : undefined;
}

function amazonBlock(doc: Document, url: URL): ParsedOffer | undefined {
  const id = productIdFromUrl("amazon-now", url.href);
  if (!id) return undefined;
  const label =
    textField(doc.querySelector("#productTitle")?.textContent ?? "") ??
    textField(doc.querySelector("h1")?.textContent ?? "");
  if (!label) return undefined;
  const prices = new Set<string>();
  for (const rootId of PRICE_ROOTS) {
    const root = doc.getElementById(rootId);
    const inr = root ? sellingIn(root) : undefined;
    if (inr) prices.add(inr);
  }
  for (const legacyId of LEGACY_PRICE) {
    const el = doc.getElementById(legacyId);
    if (!el || el.closest(".a-text-price")) continue;
    const inr = parseInr(el.textContent ?? "");
    if (inr) prices.add(inr);
  }
  if (prices.size !== 1) return undefined;
  const priceInr = [...prices][0];
  if (!priceInr) return undefined;
  const size = doc.querySelector("#variation_size_name .selection");
  const flavor =
    doc.querySelector("#variation_flavor_name .selection") ??
    doc.querySelector("#variation_color_name .selection");
  const pack = packText(size?.textContent ?? "") ?? packText(label);
  const available = availabilityFromText(
    doc.querySelector("#availability")?.textContent ?? "",
  );
  const row: ParsedOffer = {
    productUrl: `${url.origin}${url.pathname}${url.search}`,
    productId: id,
    label,
    variant: textField(flavor?.textContent ?? "") ?? label,
    storeId: storeId(
      doc.querySelector("[data-store-id]")?.getAttribute("data-store-id"),
    ),
    ambiguous: false,
    priceInr,
  };
  if (pack) row.pack = pack;
  if (available !== undefined) row.available = available;
  return row;
}

function fromBlock(
  doc: Document,
  url: URL,
  quick: boolean,
): PageRead | undefined {
  const offer = amazonBlock(doc, url);
  if (!offer) return undefined;
  const result = finishOffer(
    "amazon-now",
    offer,
    "dom",
    offer.quickService ?? quick,
  );
  if ("candidate" in result) {
    return { candidates: [result.candidate], flags: noteSkuMapping([], 1) };
  }
  return { candidates: [], flags: noteSkuMapping([result.flag], 0) };
}

export function readAmazonNow(doc: Document, url: URL): PageRead {
  const quick = pageShows(doc);
  const report = readStore("amazon-now", doc, url, embeddedAmazon, quick);
  if (report.candidates.length || hostProvider(url) !== "amazon-now") {
    return report;
  }
  // a-text-price is MRP. The shared DOM reader does not treat that class as struck.
  const structured =
    jsonLdOffers(doc, "amazon-now", url).length +
    embeddedAmazon(doc, url).length;
  if (structured > 0) return report;
  return fromBlock(doc, url, quick) ?? report;
}

export function parseAmazonNow(doc: Document, url: URL): Candidate[] {
  return readAmazonNow(doc, url).candidates;
}
