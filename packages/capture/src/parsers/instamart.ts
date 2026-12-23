import { isProductId } from "../../../comparison/dist/product-id.js";
import {
  availabilityFromText,
  type Candidate,
  embeddedPrice,
  explicitStock,
  finishOffer,
  jsonLdOffers,
  noteSkuMapping,
  type PageRead,
  type ParsedOffer,
  packText,
  parseInr,
  productIdFromUrl,
  productImage,
  readNextData,
  readStore,
  searchIdentity,
  storeId,
  textField,
  visibleInrAmounts,
  walkObjects,
} from "./common.js";

const KEYS = {
  selling: ["offerPrice", "offer_price", "sellingPrice", "finalPrice"],
  price: ["price", "storePrice"],
  mrp: ["mrp", "maxRetailPrice", "mrpPrice"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function instamartId(value: unknown): string | undefined {
  if (typeof value !== "string" || !isProductId("instamart", value)) {
    return undefined;
  }
  return value;
}

function fieldId(obj: Record<string, unknown>): string | undefined {
  for (const key of ["skuId", "spinId", "productId", "itemId"]) {
    const id = instamartId(obj[key]);
    if (id) return id;
  }
  const priced = KEYS.selling.concat(KEYS.price, KEYS.mrp).some((key) => {
    const value = obj[key];
    return value != null && value !== "";
  });
  return priced ? instamartId(obj.id) : undefined;
}

function moneyValue(value: unknown): unknown {
  if (!isRecord(value)) return value;
  if (value.strikeOff === true) return undefined;
  const currency = value.currencyCode ?? value.currency;
  if (typeof currency === "string" && currency !== "INR") return undefined;
  if ("units" in value) {
    const units = value.units;
    const nanos = value.nanos ?? 0;
    if (
      (typeof units !== "string" && typeof units !== "number") ||
      !/^\d+$/.test(String(units)) ||
      typeof nanos !== "number" ||
      nanos < 0 ||
      nanos >= 1e9 ||
      nanos % 1e7 !== 0
    )
      return undefined;
    return `₹${units}.${String(nanos / 1e7).padStart(2, "0")}`;
  }
  if (value.decimalValue != null) return value.decimalValue;
  if (value.value != null) return value.value;
  return value;
}

function priced(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...obj };
  for (const key of KEYS.selling.concat(KEYS.price, KEYS.mrp)) {
    if (key in out) out[key] = moneyValue(out[key]);
  }
  return out;
}

function labelOf(...values: unknown[]): string | undefined {
  for (const value of values) {
    const text = textField(value);
    if (text) return text;
  }
  return undefined;
}

function targets(obj: Record<string, unknown>): Record<string, unknown>[] {
  const variations = Array.isArray(obj.variations)
    ? obj.variations.filter(isRecord)
    : [];
  const identified = variations.filter((item) => fieldId(item));
  return identified.length ? identified : [obj];
}

function embeddedInstamart(doc: Document, roots: unknown): ParsedOffer[] {
  const visible = visibleInrAmounts(doc);
  const found = new Map<string, ParsedOffer>();
  walkObjects(roots, (obj) => {
    if (found.size >= 40) return;
    for (const target of targets(obj)) {
      if (found.size >= 40) return;
      const id = fieldId(target) ?? fieldId(obj);
      if (!id || found.has(id)) continue;
      const label = labelOf(
        target.displayName,
        target.name,
        obj.displayName,
        obj.name,
        obj.title,
      );
      if (!label) continue;
      const flat = priced(target);
      const cost = embeddedPrice(flat, visible, KEYS);
      if (!cost.priceInr && !cost.ambiguous) continue;
      const pack =
        packText(target.quantityDescription) ??
        packText(target.quantity) ??
        packText(obj.quantityDescription) ??
        packText(target.unit) ??
        packText(obj.pack) ??
        packText(label);
      const row: ParsedOffer = {
        productUrl: `https://www.swiggy.com/instamart/item/${id}`,
        productId: id,
        label,
        variant:
          labelOf(target.variant, obj.variant, target.brand, obj.brand) ??
          label,
        storeId: storeId(
          target.storeId ??
            obj.storeId ??
            storeFrom(obj.storeDetailsV2) ??
            storeFrom(target.storeDetailsV2),
        ),
        ambiguous: cost.ambiguous,
      };
      if (pack) row.pack = pack;
      if (cost.priceInr && visible.has(cost.priceInr))
        row.priceInr = cost.priceInr;
      if (cost.unitUnknown || (cost.priceInr && !row.priceInr))
        row.unitUnknown = true;
      const stock =
        target === obj ||
        (Array.isArray(obj.variations) && obj.variations.length === 1)
          ? { ...obj, ...target }
          : target;
      const available = explicitStock({
        ...stock,
        is_available: stock.isAvail ?? stock.is_avail ?? stock.is_available,
      });
      if (available !== undefined) row.available = available;
      found.set(id, row);
    }
  });
  return [...found.values()];
}

function storeFrom(value: unknown): unknown {
  return isRecord(value) ? value.storeId : undefined;
}

const listPrice =
  /m\.?\s*r\.?\s*p\.?|list[-_ ]?price|line[-_ ]?through|strike[-_ ]?through/i;

function sellingPrice(prices: Element | null | undefined) {
  const slot = prices?.firstElementChild;
  if (!prices || !slot || listPrice.test(prices.firstChild?.nodeValue ?? ""))
    return;
  for (const node of [prices, slot, ...slot.querySelectorAll("*")]) {
    if (node.matches("s, del, strike")) return;
    for (const key of ["id", "class", "style", "aria-label", "data-testid"]) {
      if (listPrice.test(node.getAttribute(key) ?? "")) return;
    }
  }
  return parseInr(slot.textContent);
}

function isSponsored(element: Element) {
  const ad = /\b(?:ad|sponsored|advertisement)\b/i;
  for (const node of [element, ...element.querySelectorAll("*")]) {
    if (
      ad.test(node.getAttribute("aria-label") ?? "") ||
      (node.matches('[data-testid="badge-wrapper"]') &&
        ad.test(node.textContent ?? ""))
    )
      return true;
    for (const child of node.childNodes) {
      if (child.nodeType === 3 && ad.test(child.textContent ?? "")) return true;
    }
  }
  return false;
}

// The counter that stands in place of "Add" once the product is in the store's cart. Its look here is assumed.
const MORE =
  /^(?:\+|increase(?: item)?(?: quantity)?|increment(?: quantity)?)$/i;
const LESS =
  /^(?:[-−–]|decrease(?: quantity)?|decrement(?: quantity)?|remove(?: one| item)?)$/i;

function inCart(tile: Element) {
  const controls = [...tile.querySelectorAll('button,[role="button"]')]
    .filter((el) => !el.closest("[hidden]"))
    .map((el) =>
      (el.getAttribute("aria-label") || el.textContent || "").trim(),
    );
  return (
    controls.some((c) => MORE.test(c)) && controls.some((c) => LESS.test(c))
  );
}

/** `unread`: hears of each product card whose pack size can't be read. */
export function instamartCards(doc: Document, unread?: () => void) {
  const rows: { element: Element; offer: ParsedOffer; sponsored: boolean }[] =
    [];
  for (const tile of doc.querySelectorAll(
    '[data-testid="item-collection-card-full"]',
  )) {
    const element = tile.parentElement;
    const details = tile.nextElementSibling;
    const label = textField(
      tile.querySelector("img[alt]")?.getAttribute("alt"),
    );
    const pack = packText(details?.firstElementChild?.textContent);
    if (!element || !label || element.closest("[hidden]")) continue;
    if (!pack) {
      if (!isSponsored(element)) unread?.();
      continue;
    }
    const prices = details?.lastElementChild;
    const priceInr = sellingPrice(prices);
    const mrpInr = parseInr(
      prices?.firstElementChild?.nextElementSibling?.textContent,
    );
    const sponsored = isSponsored(element);
    const identity = searchIdentity("instamart", label, pack);
    if (!identity) continue;
    const offer: ParsedOffer = {
      productId: identity.productId,
      productUrl: identity.productUrl,
      label,
      variant: label,
      pack,
      storeId: "web",
      ambiguous: !priceInr || !!(mrpInr && Number(mrpInr) < Number(priceInr)),
    };
    if (priceInr) offer.priceInr = priceInr;
    if (mrpInr) offer.mrpInr = mrpInr;
    const add = tile.querySelector(
      '[data-testid="buttonpair-add"][aria-label="Add item to cart"]:not([aria-disabled=true]):not([disabled])',
    );
    const available =
      availabilityFromText(element.textContent ?? "") ??
      (add || inCart(tile) ? true : undefined);
    if (available !== undefined) offer.available = available;
    rows.push({ element, offer, sponsored });
    if (rows.length === 100) break;
  }
  return rows;
}

/** Every card with this name and size. One without a clear price has none. */
export function instamartSearchCards(doc: Document, id: string) {
  return instamartCards(doc)
    .filter((row) => !row.sponsored && row.offer.productId === id)
    .map(({ element, offer }) => ({
      element,
      priceInr: offer.ambiguous ? undefined : offer.priceInr,
    }));
}

function listing(doc: Document, url: URL): PageRead {
  let unread = 0;
  const rows = instamartCards(doc, () => unread++);
  const result: PageRead = {
    candidates: [],
    flags: unread
      ? [{ code: "packUnknown", detail: "No pack size on the page" }]
      : [],
    cardsSeen: rows.length + unread,
  };
  const seen = new Set<string>();
  for (const { element, offer, sponsored } of rows) {
    if (sponsored || seen.has(offer.productId)) continue;
    const photo = productImage(element, url);
    if (photo) offer.imageUrl = photo;
    const row = finishOffer("instamart", offer, "dom");
    if ("flag" in row) result.flags.push(row.flag);
    else {
      seen.add(offer.productId);
      result.candidates.push(row.candidate);
    }
    if (result.candidates.length === 40) break;
  }
  result.flags = noteSkuMapping(result.flags, result.candidates.length);
  return result;
}

export function readInstamart(doc: Document, url: URL): PageRead {
  const swiggy =
    (url.origin === "https://www.swiggy.com" ||
      url.origin === "https://swiggy.com") &&
    /^\/instamart(?:\/|$)/.test(url.pathname);
  if (
    (!swiggy && url.origin !== "https://instamart.in") ||
    url.username ||
    url.password
  ) {
    return {
      candidates: [],
      flags: [{ code: "hostMismatch", detail: "Open Swiggy Instamart" }],
    };
  }
  if (
    swiggy &&
    /^\/instamart\/search\/?$/.test(url.pathname) &&
    doc.querySelector('[data-testid="item-collection-card-full"]')
  )
    return listing(doc, url);
  const roots = [readNextData(doc)];
  const stores = new Set<string>();
  for (const script of doc.querySelectorAll("script:not([src])")) {
    const text = script.textContent ?? "";
    if (/^\s*window\.___INITIAL_STATE___\s*=/.test(text)) {
      const id = /"storeDetailsV2"\s*:\s*\{\s*"storeId"\s*:\s*"(\d+)"/.exec(
        text,
      )?.[1];
      if (id) stores.add(storeId(id));
    }
    const json =
      /^\s*window\.__(?:PRELOADED|INITIAL)_STATE__\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(
        script.textContent ?? "",
      )?.[1];
    if (!json) continue;
    try {
      const state: unknown = JSON.parse(json);
      if (isRecord(state))
        roots.push({
          productV2: state.productV2,
          storeDetailsV2: state.storeDetailsV2,
        });
    } catch {}
  }
  walkObjects(roots, (obj) => {
    const id = storeId(storeFrom(obj.storeDetailsV2));
    if (id !== "web") stores.add(id);
  });
  const canonical =
    doc.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "";
  const slugId = /^https:\/\/instamart\.in\/p\/[\w-]+-([A-Z0-9]{10})\/?$/.exec(
    canonical,
  )?.[1];
  const pageId = productIdFromUrl("instamart", url.href);
  const details = doc.querySelector(
    '[data-testid="item-collection-pdp-price-details"]',
  );
  if (details && slugId && (!pageId || pageId === slugId)) {
    const page = new URL(canonical);
    const offers = jsonLdOffers(doc, "instamart", page);
    const pack = packText(details.firstElementChild?.textContent);
    const price = parseInr(
      details.querySelector('[data-testid="item-offer-price"]')?.textContent,
    );
    const offer = offers[0];
    if (
      offers.length === 1 &&
      offer?.productId === slugId &&
      pack &&
      price &&
      offer.priceInr === price
    ) {
      offer.pack = pack;
      offer.productUrl = page.href;
      if (stores.size === 1) offer.storeId = [...stores][0] ?? "web";
      const result = finishOffer("instamart", offer, "jsonld");
      if ("candidate" in result)
        return { candidates: [result.candidate], flags: noteSkuMapping([], 1) };
      return { candidates: [], flags: [result.flag] };
    }
  }
  const result = readStore(
    "instamart",
    doc,
    new URL(url.pathname, url.origin),
    () => embeddedInstamart(doc, roots),
  );
  if (stores.size === 1) {
    for (const row of result.candidates) {
      if (row.storeId === "web") row.storeId = [...stores][0] ?? "web";
    }
  }
  for (const row of [...result.candidates, ...result.flags]) {
    if (row.productUrl) row.productUrl = row.productUrl.split("?")[0] ?? "";
  }
  return result;
}

export function parseInstamart(doc: Document, url: URL): Candidate[] {
  return readInstamart(doc, url).candidates;
}
