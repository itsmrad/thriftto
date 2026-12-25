import { isProductId } from "../../../comparison/dist/product-id.js";
import {
  availabilityFromSchema,
  availabilityFromText,
  type Candidate,
  capturePath,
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
  productImage,
  readNextData,
  readStore,
  SAYS_NO,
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
      const href = `${url.origin}${url.pathname}`;
      if (productIdFromUrl("amazon-now", href) === id) return href;
    } catch {
      // Ignore a non-URL embedded next to the ASIN.
    }
  }
  if (productIdFromUrl("amazon-now", page.href) === id) {
    return `${page.origin}${page.pathname}`;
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
    if (
      el.closest(
        "script, style, noscript, nav, footer, [hidden], [aria-hidden=true]",
      )
    )
      continue;
    if (el.matches('img[alt="Amazon Now Logo" i]')) return true;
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
    productUrl: `${url.origin}${url.pathname}`,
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

export function nowAddLabel(value: string, name: string) {
  const text = value.replace(/\s+/g, " ").trim().toLowerCase();
  return (
    /^add(?: to cart)?$/.test(text) ||
    text === `add ${name.toLowerCase()} to cart`
  );
}

/**
 * The product of a card whose Add has made way for "Remove one" and "Add one more", both for this name.
 * A card that says no has none, so it stays out.
 */
export function nowInBasket(card: Element, name: string) {
  const buttons = [...card.querySelectorAll("button")];
  if (buttons.length !== 2 || SAYS_NO.test(card.textContent ?? "")) return;
  const labels = buttons.map((button) =>
    button.matches("[hidden],[aria-hidden=true]")
      ? ""
      : button
          .getAttribute("aria-label")
          ?.replace(/\s+/g, " ")
          .trim()
          .toLowerCase(),
  );
  const product = name.toLowerCase();
  if (
    !labels.includes(`remove one ${product} from cart`) ||
    !labels.includes(`add one more ${product} to cart`)
  )
    return;
  const ids = new Set(
    buttons.flatMap((button) => {
      const value = button.getAttribute("data-csa-c-content-id");
      return value ? [/^AsinFaceout-[a-z]+-(.+)$/i.exec(value)?.[1]] : [];
    }),
  );
  return ids.size === 1 ? asin([...ids][0]) : undefined;
}

const NUTRIENT =
  "(?:protein|fib(?:re|er)|fat|sugars?|carbs?|carbohydrates?|calcium)";
// Two digits at most: "Sugar 500 g" is a pack.
const GRAMS = String.raw`\d{1,2}(?:\.\d+)?\s*(?:g|gms?|grams?)`;
const NUTRITION = new RegExp(
  String.raw`^(?:(?:with\s+)?${GRAMS}\s*(?:(?:of|high)\s+)?${NUTRIENT}|${NUTRIENT}\s*:?\s*${GRAMS})$`,
  "i",
);

const PER_AMOUNT =
  /^\(?\s*₹\s*\d[\d,]*(?:\.\d+)?\s*(?:\/|per\b)\s*(?:\d+(?:\.\d+)?\s*)?[a-z]+\s*\)?$/i;

/**
 * Reads the text of a card's elements without the lines whose amount is not the pack's:
 * nutrition, "25 g PROTEIN" or "With 25g Protein", and a price per amount, "₹9/100 ml".
 * Only a line with nothing else in it counts, and never the product's own name: "50 g Sugar" is a size.
 * A line for one piece, "500 ml", reads as the name does when that tells the pack: "500 ml (Pack of 2)".
 */
export function nowSizeText(card: Element, name: string) {
  const lines = new Set<Node>(
    [...card.querySelectorAll("*")].filter((el) => {
      const line = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      return (
        (NUTRITION.test(line) || PER_AMOUNT.test(line)) &&
        line.toLowerCase() !== name.trim().toLowerCase()
      );
    }),
  );
  const rest = (node: Node): string => {
    if (lines.has(node)) return " ";
    if (node.nodeType === 3) return node.textContent ?? "";
    return [...node.childNodes].map(rest).join("");
  };
  const pack = packText(name);
  return (el: Element) => {
    if ([...lines].some((line) => line.contains(el))) return "";
    const text = rest(el);
    return pack?.endsWith(` x ${packText(text)}`) ? name : text;
  };
}

export function nowSellingPrice(card: Element) {
  const prices = [...card.querySelectorAll("p,span[aria-label]")].filter(
    (el) => {
      if (
        el.closest("[hidden],[aria-hidden=true],del,strike,s") ||
        (el.getClientRects && !el.getClientRects().length) ||
        (typeof getComputedStyle === "function" &&
          getComputedStyle(el).textDecorationLine?.includes("line-through"))
      )
        return false;
      const value = parseInr(el.textContent);
      if (!value || !/^₹/.test(el.textContent?.trim() ?? "")) return false;
      if (el.matches("p")) return !!el.querySelector("span");
      const current = /^current price\s*:?\s*(₹\s*[\d,.]+)\s*$/i.exec(
        el.getAttribute("aria-label")?.trim() ?? "",
      );
      return !el.closest("p") && !!current && parseInr(current[1]) === value;
    },
  );
  return prices.length === 1 ? prices[0] : undefined;
}

function nowResults(doc: Document, url: URL): PageRead {
  const report: PageRead = { candidates: [], flags: [], cardsSeen: 0 };
  const mobile =
    url.origin === "https://www.amazon.in" &&
    !url.username &&
    !url.password &&
    !url.hash &&
    url.pathname === "/tez/browse/search" &&
    url.searchParams.size === 2 &&
    url.searchParams.get("qcbrand") === "qqfsWw9RkO" &&
    !!url.searchParams.get("searchKeyword")?.trim();
  if (
    !mobile &&
    url.href !== "https://www.amazon.in/tez/browse/home" &&
    !capturePath(url.href)
  )
    return report;
  const cards = doc.querySelectorAll(
    mobile
      ? '[data-csa-c-search-result-count] div[role="button"]'
      : '[data-testid="search-results"] [data-asin], [data-testid="search-result-card"][data-asin]',
  );
  report.cardsSeen = cards.length;
  const seen = new Set<string>();
  for (const card of cards) {
    if (report.candidates.length >= 40) break;
    if (
      card.closest(
        "[hidden],[aria-hidden=true],[role=dialog],[aria-modal=true],header,nav,footer,[data-testid*='address' i]",
      ) ||
      card.querySelector("[data-testid*='address' i],form,[role=dialog]") ||
      /\bsponsored\b/i.test(card.textContent ?? "")
    )
      continue;
    const action = mobile
      ? card.querySelector(
          'button[data-csa-c-content-id^="AsinFaceout-AddToCart-"]',
        )
      : null;
    const name =
      textField(
        card
          .querySelector('[data-testid="product-name"],h2,h3,img[alt]')
          ?.getAttribute("alt"),
      ) ??
      textField(
        card.querySelector('[data-testid="product-name"],h2,h3')?.textContent,
      );
    const inBasket =
      mobile && !action ? nowInBasket(card, name ?? "") : undefined;
    if (
      mobile &&
      (action ? card.querySelectorAll("button").length !== 1 : !inBasket)
    )
      continue;
    const id = asin(
      mobile
        ? (inBasket ??
            action
              ?.getAttribute("data-csa-c-content-id")
              ?.slice("AsinFaceout-AddToCart-".length))
        : card.getAttribute("data-asin"),
    );
    if (!id || !name || seen.has(id)) continue;
    const paragraphs = mobile
      ? Array.from(card.querySelectorAll("p,span")).filter(
          (p) =>
            !p.closest("[hidden],[aria-hidden=true],del,strike,s") &&
            (!p.getClientRects || p.getClientRects().length > 0),
        )
      : [];
    const price = mobile ? nowSellingPrice(card) : undefined;
    if (mobile && !price) continue;
    const sizeText = nowSizeText(card, name);
    const pack =
      packText(card.querySelector('[data-testid="pack-size"]')?.textContent) ??
      paragraphs.map((p) => packText(sizeText(p))).find(Boolean) ??
      packText(name);
    const selling =
      price ??
      card.querySelector(
        '[data-testid="selling-price"],.a-price:not(.a-text-price) .a-offscreen',
      );
    const priceInr = selling?.closest("del,s,strike,.a-text-price")
      ? undefined
      : parseInr(selling?.textContent);
    const mrpInr = parseInr(
      card.querySelector('[data-testid="mrp"],del,s,.a-text-price .a-offscreen')
        ?.textContent,
    );
    const offer: ParsedOffer = {
      productId: id,
      productUrl: `https://www.amazon.in/dp/${id}`,
      label: name,
      variant: name,
      storeId: "web",
      quickService: true,
      ambiguous: !priceInr || !!(mrpInr && Number(mrpInr) < Number(priceInr)),
    };
    if (pack) offer.pack = pack;
    if (priceInr) offer.priceInr = priceInr;
    if (mrpInr) offer.mrpInr = mrpInr;
    const add = [...card.querySelectorAll('button,[role="button"]')].some(
      (button) =>
        !button.matches("[disabled],[aria-disabled=true],[hidden]") &&
        nowAddLabel(
          button.getAttribute("aria-label") ?? button.textContent ?? "",
          name,
        ),
    );
    const stock =
      availabilityFromText(card.textContent ?? "") ??
      (add || inBasket ? true : undefined);
    if (stock !== undefined) offer.available = stock;
    const photo = productImage(card, url);
    if (photo) offer.imageUrl = photo;
    const result = finishOffer("amazon-now", offer, "dom");
    if ("candidate" in result) {
      report.candidates.push(result.candidate);
      seen.add(id);
    } else report.flags.push(result.flag);
  }
  if (!report.candidates.length && !report.flags.length)
    report.flags.push({
      code: "notProduct",
      detail: "No verified Now results",
    });
  report.flags = noteSkuMapping(report.flags, report.candidates.length);
  return report;
}

export function readAmazonNow(doc: Document, url: URL): PageRead {
  if (
    url.pathname === "/tez/browse" ||
    url.pathname === "/tez/browse/home" ||
    url.pathname === "/tez/browse/search"
  )
    return nowResults(doc, url);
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
