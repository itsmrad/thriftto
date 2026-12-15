import { isProductId } from "../../../comparison/dist/product-id.js";
import {
  type Candidate,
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
  selling: [
    "discountedSellingPrice",
    "discounted_selling_price",
    "sellingPrice",
    "selling_price",
    "discountedPrice",
    "discounted_price",
  ],
  price: ["price"],
  mrp: ["mrp", "mrpPrice", "mrp_price"],
};

function zeptoId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = value.toLowerCase();
  return isProductId("zepto", id) ? id : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function namedId(obj: Record<string, unknown>): string | undefined {
  for (const key of ["productVariantId", "product_variant_id", "pvid"]) {
    const id = zeptoId(obj[key]);
    if (id) return id;
  }
  return undefined;
}

function fieldId(obj: Record<string, unknown>): string | undefined {
  const named = namedId(obj);
  if (named) return named;
  if (isRecord(obj.productVariant)) {
    const nested =
      namedId(obj.productVariant) ?? zeptoId(obj.productVariant.id);
    if (nested) return nested;
  }
  const hasPrice = KEYS.selling.concat(KEYS.price, KEYS.mrp).some((key) => {
    const value = obj[key];
    return value != null && value !== "";
  });
  return hasPrice ? zeptoId(obj.id) : undefined;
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
      if (productIdFromUrl("zepto", href) === id) return href;
    } catch {
      // Ignore a non-URL embedded next to the variant id.
    }
  }
  if (productIdFromUrl("zepto", page.href) === id) {
    return `${page.origin}${page.pathname}${page.search}`;
  }
  return `https://www.zepto.com/pn/item/pvid/${id}`;
}

function labelOf(...values: unknown[]): string | undefined {
  for (const value of values) {
    const text = textField(value);
    if (text) return text;
  }
  return undefined;
}

export function embeddedZepto(doc: Document, url: URL): ParsedOffer[] {
  const visible = visibleInrAmounts(doc);
  const found = new Map<string, ParsedOffer>();
  walkObjects(readNextData(doc), (obj) => {
    if (found.size >= 40) return;
    const id = fieldId(obj);
    if (!id || found.has(id)) return;
    const variant = isRecord(obj.productVariant) ? obj.productVariant : obj;
    const label = labelOf(obj.name, obj.title, variant.name, variant.title);
    if (!label) return;
    const priced = embeddedPrice(variant, visible, KEYS);
    const fallback =
      priced.priceInr || priced.ambiguous
        ? priced
        : embeddedPrice(obj, visible, KEYS);
    if (!fallback.priceInr && !fallback.ambiguous) return;
    const pack =
      packText(variant.formattedPacksize) ??
      packText(variant.packsize) ??
      packText(variant.packSize) ??
      packText(obj.unit) ??
      packText(variant.quantity) ??
      packText(label);
    const row: ParsedOffer = {
      productUrl: productLink(id, obj, url),
      productId: id,
      label,
      variant: labelOf(variant.variant, obj.variant, variant.flavor) ?? label,
      storeId: storeId(obj.storeId ?? obj.store_id ?? variant.storeId),
      ambiguous: fallback.ambiguous,
    };
    if (pack) row.pack = pack;
    if (fallback.priceInr) row.priceInr = fallback.priceInr;
    if (fallback.unitUnknown) row.unitUnknown = true;
    const available = explicitStock(variant) ?? explicitStock(obj);
    if (available !== undefined) row.available = available;
    found.set(id, row);
  });
  return [...found.values()];
}

export function readZepto(doc: Document, url: URL): PageRead {
  return readStore("zepto", doc, url, embeddedZepto);
}

export function parseZepto(doc: Document, url: URL): Candidate[] {
  return readZepto(doc, url).candidates;
}
