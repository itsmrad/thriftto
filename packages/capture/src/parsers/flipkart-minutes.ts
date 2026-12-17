import { isProductId } from "../../../comparison/dist/product-id.js";
import {
  type Candidate,
  embeddedPrice,
  explicitStock,
  finishOffer,
  jsonLdOffers,
  noteSkuMapping,
  type PageRead,
  type ParsedOffer,
  packText,
  productIdFromUrl,
  productImage,
  readJsonLd,
  readNextData,
  readStore,
  storeId,
  textField,
  visibleInrAmounts,
  walkObjects,
} from "./common.js";

const KEYS = {
  selling: ["finalPrice", "offerPrice", "sellingPrice", "discountedPrice"],
  price: ["price"],
  mrp: ["mrp", "maxRetailPrice", "listPrice"],
};
const BLOCKED = new Set(["HYPERLOCAL", "FLIPKART", "MINUTES", "INR"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function minutesId(value: unknown): string | undefined {
  if (typeof value !== "string" || BLOCKED.has(value)) return undefined;
  return isProductId("flipkart-minutes", value) ? value : undefined;
}

function fieldId(obj: Record<string, unknown>): string | undefined {
  for (const key of ["pid", "productId", "fsn"]) {
    const id = minutesId(obj[key]);
    if (id) return id;
  }
  const priced = KEYS.selling.concat(KEYS.price, KEYS.mrp).some((key) => {
    const value = obj[key];
    return value != null && value !== "";
  });
  if (!priced && !isRecord(obj.pricing) && !isRecord(obj.ppd)) return undefined;
  return minutesId(obj.id);
}

function moneyValue(value: unknown): unknown {
  if (!isRecord(value) || value.strikeOff === true) return value;
  const currency = value.currency ?? value.currencyCode;
  if (typeof currency === "string" && currency !== "INR") return undefined;
  if (value.decimalValue != null) return value.decimalValue;
  if (value.value != null) return value.value;
  return value;
}

function priced(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...obj };
  const ppd = isRecord(obj.ppd) ? obj.ppd : undefined;
  if (ppd) {
    out.finalPrice ??= moneyValue(ppd.finalPrice);
    out.mrp ??= moneyValue(ppd.mrp);
  }
  const pricing = isRecord(obj.pricing) ? obj.pricing : obj;
  const prices = Array.isArray(pricing.prices) ? pricing.prices : [];
  let selling: unknown;
  let list: unknown;
  let sellingCount = 0;
  for (const item of prices) {
    if (!isRecord(item)) continue;
    if (item.currency && item.currency !== "INR") continue;
    const amount = moneyValue(item.value ?? item.decimalValue);
    if (amount == null) continue;
    if (item.strikeOff === true || item.type === "MRP") list = amount;
    else if (item.strikeOff === false || item.type === "SELLING_PRICE") {
      selling = amount;
      sellingCount += 1;
    }
  }
  if (sellingCount === 1) out.sellingPrice ??= selling;
  if (list != null) out.mrp ??= list;
  for (const key of KEYS.selling.concat(KEYS.price, KEYS.mrp)) {
    if (key in out) out[key] = moneyValue(out[key]);
  }
  return out;
}

function pathOf(
  href: string,
  base: URL,
): { slug: string; itm: string; pid?: string } | undefined {
  try {
    const url = new URL(href, base);
    if (
      url.origin !== "https://www.flipkart.com" ||
      url.username ||
      url.password
    )
      return undefined;
    const match = /^\/([\w-]+)\/p\/(itm[0-9a-f]{13})\/?$/.exec(url.pathname);
    const slug = match?.[1];
    const itm = match?.[2];
    if (!slug || !itm) return undefined;
    const pids = url.searchParams.getAll("pid");
    if (pids.length > 1 || url.searchParams.getAll("marketplace").length > 1)
      return undefined;
    const pid = pids.length === 1 ? pids[0] : undefined;
    return pid ? { slug, itm, pid } : { slug, itm };
  } catch {
    return undefined;
  }
}

function productLink(
  id: string,
  obj: Record<string, unknown>,
  page: URL,
): string | undefined {
  const hrefs: string[] = [];
  for (const key of ["url", "baseUrl", "smartUrl", "productUrl", "shareUrl"]) {
    if (typeof obj[key] === "string") hrefs.push(obj[key]);
  }
  if (!hrefs.length && page.searchParams.get("pid") === id)
    hrefs.push(page.href);
  for (const href of hrefs) {
    const path = pathOf(href, page);
    if (!path || (path.pid && path.pid !== id)) continue;
    const built = `https://www.flipkart.com/${path.slug}/p/${path.itm}?marketplace=HYPERLOCAL&pid=${id}`;
    if (productIdFromUrl("flipkart-minutes", built) === id) return built;
  }
  return undefined;
}

function labelOf(obj: Record<string, unknown>): string | undefined {
  const titles = isRecord(obj.titles) ? obj.titles : undefined;
  return (
    textField(obj.displayName) ??
    textField(obj.name) ??
    textField(titles?.title) ??
    textField(obj.title)
  );
}

function variantOf(obj: Record<string, unknown>, label: string): string {
  const titles = isRecord(obj.titles) ? obj.titles : undefined;
  return (
    textField(obj.variant) ??
    textField(titles?.subtitle) ??
    textField(obj.brand) ??
    label
  );
}

function stockSource(obj: Record<string, unknown>): Record<string, unknown> {
  const out = { ...obj };
  const raw =
    obj.availabilityStatus ?? obj.availability ?? obj.displayState ?? obj.stock;
  const text = isRecord(raw)
    ? String(raw.displayState ?? raw.status ?? "")
    : typeof raw === "string"
      ? raw
      : "";
  if (/^IN_STOCK$/i.test(text) || text.toLowerCase() === "in stock") {
    out.is_available = true;
  }
  if (
    /^(OUT_OF_STOCK|NO_AVAILABLE_LISTING|SOLD_OUT|out of stock|sold out|unavailable)$/i.test(
      text,
    )
  ) {
    out.outOfStock = true;
  }
  return out;
}

function embeddedFlipkart(
  doc: Document,
  url: URL,
  data: unknown,
): ParsedOffer[] {
  const visibleAmounts = visibleInrAmounts(doc);
  const cards = new Map<string, Element>();
  for (const link of doc.querySelectorAll('a[href*="/p/itm"]')) {
    const pid = pathOf(link.getAttribute("href") ?? "", url)?.pid;
    if (pid && link.parentElement) cards.set(pid, link.parentElement);
  }
  const found = new Map<string, ParsedOffer>();
  walkObjects(data, (obj) => {
    if (found.size >= 40) return;
    const id = fieldId(obj);
    if (!id || found.has(id)) return;
    const label = labelOf(obj);
    if (!label) return;
    const href = productLink(id, obj, url);
    if (!href) return;
    const flat = priced(obj);
    const titles = isRecord(obj.titles) ? obj.titles : undefined;
    const card = cards.get(id);
    if (titles && obj.baseUrl && !card) return;
    const cost = embeddedPrice(flat, visibleAmounts, KEYS);
    if (!cost.priceInr && !cost.ambiguous) return;
    const pack =
      packText(titles?.subtitle) ??
      packText(obj.quantity) ??
      packText(obj.pack) ??
      packText(obj.unit) ??
      packText(label);
    const row: ParsedOffer = {
      productUrl: href,
      productId: id,
      label,
      variant: variantOf(obj, label),
      storeId: storeId(obj.storeId ?? obj.darkStoreId),
      ambiguous: cost.ambiguous,
    };
    if (pack) row.pack = pack;
    const photo = card && productImage(card, url);
    if (photo) row.imageUrl = photo;
    if (
      cost.priceInr &&
      card &&
      ![...card.querySelectorAll("div,span")].some(
        (el) =>
          !el.children.length && el.textContent?.trim() === `₹${cost.priceInr}`,
      )
    )
      return;
    if (cost.priceInr && visibleAmounts.has(cost.priceInr))
      row.priceInr = cost.priceInr;
    if (cost.unitUnknown || (cost.priceInr && !row.priceInr))
      row.unitUnknown = true;
    const available = explicitStock(stockSource(flat));
    if (available !== undefined) row.available = available;
    found.set(id, row);
  });
  return [...found.values()];
}

export function readFlipkartMinutes(doc: Document, url: URL): PageRead {
  if (
    url.origin !== "https://www.flipkart.com" ||
    url.username ||
    url.password
  ) {
    return {
      candidates: [],
      flags: [{ code: "hostMismatch", detail: "Open Flipkart" }],
    };
  }
  const data = [readNextData(doc)];
  let marketplace: string | undefined;
  for (const script of doc.querySelectorAll("script:not([src])")) {
    const json =
      /^\s*window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(
        script.textContent ?? "",
      )?.[1];
    if (!json) continue;
    try {
      const state: unknown = JSON.parse(json);
      if (isRecord(state)) {
        const widgets = state.multiWidgetState;
        if (isRecord(widgets)) {
          const meta = widgets.pageMeta;
          if (isRecord(meta) && typeof meta.marketPlace === "string")
            marketplace = meta.marketPlace;
          if (
            isRecord(widgets.widgetsData) &&
            Array.isArray(widgets.widgetsData.slots)
          ) {
            for (const slot of widgets.widgetsData.slots) {
              if (!isRecord(slot) || !isRecord(slot.slotData)) continue;
              const widget = slot.slotData.widget;
              if (isRecord(widget) && isRecord(widget.data))
                data.push(widget.data.products);
            }
          }
        }
        data.push(state.pageDataV4, state.products);
      }
    } catch {}
  }
  const service = new Map<string, boolean>();
  walkObjects([data, readJsonLd(doc)], (obj) => {
    if (typeof obj.marketplace !== "string") return;
    const id =
      fieldId(obj) ??
      minutesId(obj.sku) ??
      (typeof obj.url === "string" ? pathOf(obj.url, url)?.pid : undefined);
    if (id)
      service.set(
        id,
        obj.marketplace === "HYPERLOCAL" && service.get(id) !== false,
      );
  });
  const branded = [
    ...doc.querySelectorAll(
      "header, h1, [role=banner], body[data-marketplace], main[data-marketplace], header img[alt], body > p",
    ),
  ].some((el) => {
    if (
      el.closest(
        "[hidden], [aria-hidden=true], [style*='display:none'], [style*='display: none']",
      )
    )
      return false;
    return (
      el.getAttribute("data-marketplace") === "HYPERLOCAL" ||
      /^(?:Flipkart\s+)?Minutes$/i.test(
        (el.getAttribute("alt") ?? el.textContent ?? "").trim(),
      )
    );
  });
  const og = doc
    .querySelector('meta[property="og:url"]')
    ?.getAttribute("content");
  const ogPath = og && pathOf(og, url);
  const pageId =
    minutesId(pathOf(url.href, url)?.pid) ??
    (ogPath ? minutesId(ogPath.pid) : undefined);
  const pageLink = pageId && productLink(pageId, og ? { url: og } : {}, url);
  const quick = marketplace ? marketplace === "HYPERLOCAL" : branded;
  if (pageLink && ogPath && pageId === ogPath.pid) {
    const page = new URL(pageLink);
    const offers = jsonLdOffers(doc, "flipkart-minutes", page);
    const offer = offers[0];
    const title = doc.querySelector("h1")?.textContent;
    const pack = packText(title?.match(/\(([^()]*)\)\s*$/)?.[1]);
    if (
      offers.length === 1 &&
      offer?.productId === pageId &&
      pack &&
      title?.startsWith(offer.label)
    ) {
      offer.pack = pack;
      offer.productUrl = page.href;
      const result = finishOffer(
        "flipkart-minutes",
        offer,
        "jsonld",
        service.get(pageId) ?? quick,
      );
      if ("candidate" in result)
        return { candidates: [result.candidate], flags: noteSkuMapping([], 1) };
      return { candidates: [], flags: [result.flag] };
    }
  }
  const result = readStore(
    "flipkart-minutes",
    doc,
    pageLink ? new URL(pageLink) : url,
    (doc, page) => embeddedFlipkart(doc, page, data),
    false,
  );
  for (const row of result.candidates) {
    row.quickService = service.get(row.productId) ?? quick;
    const link = new URL(row.productUrl);
    row.productUrl = `${link.origin}${link.pathname}?marketplace=HYPERLOCAL&pid=${row.productId}`;
  }
  for (const flag of result.flags) {
    if (flag.productUrl) flag.productUrl = flag.productUrl.split("?")[0] ?? "";
  }
  return result;
}

export function parseFlipkartMinutes(doc: Document, url: URL): Candidate[] {
  return readFlipkartMinutes(doc, url).candidates;
}
