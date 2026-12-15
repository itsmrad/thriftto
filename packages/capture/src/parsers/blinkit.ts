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
    "selling_price",
    "sellingPrice",
    "discounted_price",
    "discountedPrice",
    "offer_price",
    "offerPrice",
    "sale_price",
    "salePrice",
  ],
  price: ["price"],
  mrp: ["mrp", "mrp_price", "mrpPrice", "max_retail_price", "maxRetailPrice"],
};

function blinkitId(value: unknown): string | undefined {
  const raw =
    typeof value === "number" && Number.isSafeInteger(value)
      ? String(value)
      : typeof value === "string"
        ? value
        : undefined;
  if (!raw || !/^\d{1,12}$/.test(raw)) return undefined;
  const id = String(Number(raw));
  return isProductId("blinkit", id) ? id : undefined;
}

function fieldId(obj: Record<string, unknown>): string | undefined {
  for (const key of ["product_id", "productId", "prid"]) {
    const id = blinkitId(obj[key]);
    if (id) return id;
  }
  return undefined;
}

function productLink(
  id: string,
  obj: Record<string, unknown>,
  page: URL,
): string {
  for (const key of ["url", "product_url", "productUrl", "share_url"]) {
    if (typeof obj[key] !== "string") continue;
    try {
      const url = new URL(obj[key], page);
      const href = `${url.origin}${url.pathname}${url.search}`;
      if (productIdFromUrl("blinkit", href) === id) return href;
    } catch {
      // Ignore a non-URL embedded next to the product id.
    }
  }
  if (productIdFromUrl("blinkit", page.href) === id) {
    return `${page.origin}${page.pathname}${page.search}`;
  }
  return `https://blinkit.com/prn/item/prid/${id}`;
}

function labelOf(...values: unknown[]): string | undefined {
  for (const value of values) {
    const text = textField(value);
    if (text) return text;
  }
  return undefined;
}

export function embeddedBlinkit(doc: Document, url: URL): ParsedOffer[] {
  const visible = visibleInrAmounts(doc);
  const found = new Map<string, ParsedOffer>();
  walkObjects(readNextData(doc), (obj) => {
    if (found.size >= 40) return;
    const id = fieldId(obj);
    if (!id || found.has(id)) return;
    const label = labelOf(
      obj.name,
      obj.title,
      obj.product_name,
      obj.productName,
    );
    if (!label) return;
    const priced = embeddedPrice(obj, visible, KEYS);
    if (!priced.priceInr && !priced.ambiguous) return;
    const pack =
      packText(obj.unit) ??
      packText(obj.quantity) ??
      packText(obj.pack) ??
      packText(obj.size) ??
      packText(label);
    const row: ParsedOffer = {
      productUrl: productLink(id, obj, url),
      productId: id,
      label,
      variant: labelOf(obj.variant, obj.variant_name, obj.variantName) ?? label,
      storeId: storeId(
        obj.merchant_id ?? obj.merchantId ?? obj.store_id ?? obj.storeId,
      ),
      ambiguous: priced.ambiguous,
    };
    if (pack) row.pack = pack;
    if (priced.priceInr) row.priceInr = priced.priceInr;
    if (priced.unitUnknown) row.unitUnknown = true;
    const available = explicitStock(obj);
    if (available !== undefined) row.available = available;
    found.set(id, row);
  });
  return [...found.values()];
}

export function readBlinkit(doc: Document, url: URL): PageRead {
  return readStore("blinkit", doc, url, embeddedBlinkit);
}

export function parseBlinkit(doc: Document, url: URL): Candidate[] {
  return readBlinkit(doc, url).candidates;
}
