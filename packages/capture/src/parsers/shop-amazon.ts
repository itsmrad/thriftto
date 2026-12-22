// Amazon.in search and product pages, mobile web. Runs inside the store page,
// so core is imported for types only.
import type {
  Attributes,
  Delivery,
  Extra,
  IsoTime,
  ListingKey,
  Offer,
  PageFlag,
  PageRead,
  Variant,
} from "@thriftto/core/shop";
import { mediaUrl } from "../../../comparison/dist/image.js";
import { parseInr } from "./common.js";

export type AmazonRead =
  | { state: "ok"; data: PageRead; at: IsoTime }
  | { state: "empty"; at: IsoTime }
  | { state: "needs-user"; why: "sign-in" | "check" }
  | { state: "blocked" }
  | { state: "changed"; code: string };

const ASIN = /^[A-Z0-9]{10}$/;
const PRODUCT_PATH = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?]|$)/;

/** One line without control or direction marks, which core text refuses. */
function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

/** A value too long for its field is unread, not cut. */
function upTo(max: number, value: unknown): string | null {
  const text = clean(value);
  return text && text.length <= max ? text : null;
}

/** Long prose (titles, offer lines) is cut, never through a surrogate pair. */
function cut(value: unknown): string | null {
  return (
    clean(value)
      ?.slice(0, 300)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trim() || null
  );
}

const text = (root: Element | Document, selector: string) =>
  clean(root.querySelector(selector)?.textContent);

/** The first rupee amount in the text. Zero is a misread, so it is no price. */
function paise(value: unknown): number | null {
  const inr = parseInr(
    /₹\s*[\d,]+(?:\.\d+)?/.exec(typeof value === "string" ? value : "")?.[0],
  );
  const amount = inr ? Math.round(Number(inr) * 100) : 0;
  return amount > 0 && Number.isSafeInteger(amount) ? amount : null;
}

const listingKey = (asin: string): ListingKey<"amazon"> => ({
  store: "amazon",
  storeProductId: asin,
  variantKey: "",
});

/** The header offers sign-in only to a signed-out visitor, who sees the public price. */
const signedOut = (doc: Document) =>
  !!doc.querySelector('a[href*="navm_hdr_signin"]');

function rating(box: Element | null, count: unknown): Offer["rating"] {
  const outOf5 = Number(
    /^([\d.]+) out of 5/.exec(
      box?.querySelector(".a-icon-alt")?.textContent?.trim() ?? "",
    )?.[1],
  );
  if (!(outOf5 > 0 && outOf5 <= 5)) return null;
  const digits = typeof count === "string" ? count.replaceAll(",", "") : "";
  return { outOf5, count: /^\d{1,12}$/.test(digits) ? Number(digits) : null };
}

/** Free delivery counts only when the page attaches no condition to it. */
function deliveryCharge(message: string): number | null {
  if (/\bfree (?:scheduled )?delivery\b/i.test(message)) {
    return /\b(?:over|above|first|orders?|prime|members?|minimum|eligible|qualifying)\b|\bon ₹|\bof items\b/i.test(
      message,
    )
      ? null
      : 0;
  }
  return paise(
    /₹\s*[\d,]+(?=\s+(?:scheduled\s+)?delivery\b)/i.exec(message)?.[0],
  );
}

function delivery(doc: Document, message: string | null): Delivery | null {
  // Six digits only: on a signed-in phone this line also carries a name.
  const pin =
    /\b[1-9]\d{5}\b/.exec(
      text(doc, "#contextualIngressPtLabel, #glow-ingress-block") ?? "",
    )?.[0] ?? null;
  const dateText = upTo(128, message);
  const chargePaise = message ? deliveryCharge(message) : null;
  return pin || dateText || chargePaise !== null
    ? { pin, chargePaise, dateText, etaMinutes: null }
    : null;
}

const noAttributes: Attributes = {
  brand: null,
  model: null,
  modelNumber: null,
  gtin: null,
  ramGb: null,
  storageGb: null,
  colour: null,
  size: null,
  pack: null,
  condition: null,
  bundle: null,
};

/** Everything a page does not say starts as null. */
function offer(
  asin: string,
  page: "search" | "product",
  at: IsoTime,
  title: string,
  read: Partial<Offer>,
): Offer {
  const price = read.pricePaise ?? null;
  const mrp = read.mrpPaise ?? null;
  return {
    variantText: null,
    variants: null,
    imageUrl: null,
    attributes: noAttributes,
    packText: null,
    inStock: null,
    seller: null,
    rating: null,
    delivery: null,
    extras: null,
    sponsored: null,
    ...read,
    key: listingKey(asin),
    url: `https://www.amazon.in/dp/${asin}`,
    title,
    pricePaise: price,
    audience: price === null ? null : (read.audience ?? null),
    mrpPaise: mrp !== null && price !== null && mrp < price ? null : mrp,
    withOffers: null,
    place: null,
    seen: { at, by: "this-phone", page, method: "dom" },
  };
}

/** Pages that are not a store page at all. */
function gate(doc: Document, url: URL): AmazonRead | undefined {
  if (
    url.protocol !== "https:" ||
    !["amazon.in", "www.amazon.in"].includes(url.hostname)
  ) {
    return { state: "changed", code: "wrongHost" };
  }
  if (url.pathname.startsWith("/errors/validateCaptcha")) {
    return { state: "needs-user", why: "check" };
  }
  if (/^\/(?:ap\/signin|ax\/claim)/.test(url.pathname)) {
    return { state: "needs-user", why: "sign-in" };
  }
  if (
    doc.querySelector(
      '#title, #productTitle, [data-component-type="s-search-results"]',
    )
  ) {
    return;
  }
  if (
    doc.querySelector('form[action*="validateCaptcha"], #captchacharacters')
  ) {
    return { state: "needs-user", why: "check" };
  }
  if (doc.querySelector('form[name="signIn"]')) {
    return { state: "needs-user", why: "sign-in" };
  }
  if (
    /sorry! something went wrong|service unavailable|access denied/i.test(
      text(doc, "title") ?? "",
    ) ||
    doc.documentElement?.innerHTML.includes("api-services-support@amazon.com")
  ) {
    return { state: "blocked" };
  }
}

function card(
  node: Element,
  asin: string,
  at: IsoTime,
  audience: Offer["audience"],
  doc: Document,
): { offer?: Offer; flag?: PageFlag } {
  // Some cards put the brand on a heading of its own above the product name.
  const headings = [...node.querySelectorAll('[data-cy="title-recipe"] h2')]
    .map((h) => clean(h.textContent))
    .filter((h): h is string => !!h);
  const title = cut(headings.join(" "));
  if (!title) {
    return {
      flag: { code: "missingProductId", detail: `${asin}: card has no title` },
    };
  }
  const recipe = node.querySelector('[data-cy="price-recipe"]');
  // The unit price and the MRP are both .a-text-price.
  const shown = new Set(
    [
      ...(recipe?.querySelectorAll(
        ".a-price:not(.a-text-price) .a-offscreen",
      ) ?? []),
    ].map((el) => paise(el.textContent)),
  );
  const delivered = node.querySelector('[data-cy="delivery-recipe"]');
  const gone = /currently unavailable/i.test(delivered?.textContent ?? "");
  const price = !gone && shown.size === 1 ? ([...shown][0] ?? null) : null;
  const img = node.querySelector(
    '[data-component-type="s-product-image"] img.s-image',
  );
  const reviews = node.querySelector('[data-cy="reviews-block"]');
  const found = offer(asin, "search", at, title, {
    attributes: {
      ...noAttributes,
      brand: headings.length > 1 ? upTo(128, headings[0]) : null,
    },
    // Images load late: until then `src` is a placeholder on another host.
    imageUrl:
      mediaUrl("amazon-now", img?.getAttribute("src")) ??
      mediaUrl("amazon-now", img?.getAttribute("data-src")) ??
      null,
    pricePaise: price,
    audience,
    mrpPaise: /M\.?R\.?P/.test(recipe?.textContent ?? "")
      ? paise(
          recipe?.querySelector(
            '.a-text-price[data-a-strike="true"] .a-offscreen',
          )?.textContent,
        )
      : null,
    inStock: gone
      ? false
      : node.querySelector('[data-cy="add-to-cart"]')
        ? true
        : null,
    rating: rating(
      reviews,
      /^([\d,]+) ratings?$/.exec(
        reviews
          ?.querySelector('[aria-label$=" ratings"], [aria-label$=" rating"]')
          ?.getAttribute("aria-label") ?? "",
      )?.[1],
    ),
    delivery: gone
      ? null
      : delivery(
          doc,
          clean(
            (
              delivered?.querySelector(".udm-primary-delivery-message") ??
              delivered
            )?.textContent,
          ),
        ),
    // Only the marked case is known; no mark does not prove a card is unpaid.
    sponsored:
      node.classList.contains("AdHolder") ||
      node.querySelector(".puis-sponsored-label-text")
        ? true
        : null,
  });
  return shown.size > 1 && !gone
    ? {
        offer: found,
        flag: { code: "priceAmbiguous", detail: `${asin}: two prices` },
      }
    : { offer: found };
}

export function readAmazonSearch(
  doc: Document,
  url: URL,
  at: IsoTime,
): AmazonRead {
  const stopped = gate(doc, url);
  if (stopped) return stopped;
  if (url.pathname !== "/s") return { state: "changed", code: "notSearch" };
  const cards = doc.querySelectorAll(
    'div[data-component-type="s-search-result"][data-asin]',
  );
  if (!cards.length) {
    const none = [
      ...doc.querySelectorAll('[data-component-type="s-search-results"] h2'),
    ].some((h) => /^no results for\b/i.test(clean(h.textContent) ?? ""));
    return none
      ? { state: "empty", at }
      : { state: "changed", code: "noCards" };
  }
  const audience = signedOut(doc) ? "everyone" : null;
  const offers = new Map<string, Offer>();
  const flags: PageFlag[] = [];
  for (const node of cards) {
    const asin = node.getAttribute("data-asin") ?? "";
    if (!ASIN.test(asin) || offers.has(asin)) continue;
    const read = card(node, asin, at, audience, doc);
    if (read.offer) offers.set(asin, read.offer);
    if (read.flag) flags.push(read.flag);
  }
  const rows = [...offers.values()];
  // Cards without a single price or "unavailable" mean the price markup moved.
  if (!rows.some((row) => row.pricePaise !== null || row.inStock === false)) {
    return { state: "changed", code: "noPrices" };
  }
  return {
    state: "ok",
    at,
    data: { offers: rows, flags, cardsSeen: cards.length },
  };
}

/** The variant picker's data, sent as JSON beside the buttons. */
function pageData(doc: Document, key: string): unknown {
  for (const node of doc.querySelectorAll('script[type="a-state"]')) {
    if (node.getAttribute("data-a-state")?.includes(`"key":"${key}"`)) {
      try {
        return JSON.parse(node.textContent ?? "");
      } catch {
        return;
      }
    }
  }
}

function variants(doc: Document): Variant[] | null {
  const names = (
    pageData(doc, "mobile-twister-dim-list") as { key?: unknown } | undefined
  )?.key;
  const values = pageData(doc, "mobile-twister-dim-val-list") as
    | Record<string, unknown>
    | undefined;
  const asins = pageData(doc, "mobile-twister-dims-to-asin-list");
  if (!Array.isArray(names) || !values || !asins) return null;
  const found: Variant[] = [];
  // "0:2" is the first value of the first name and the third of the second.
  for (const [indexes, asin] of Object.entries(asins)) {
    if (typeof asin !== "string" || !ASIN.test(asin)) continue;
    const options: [string, string][] = [];
    for (const [i, index] of indexes.split(":").entries()) {
      const name = upTo(64, names[i]);
      const list = name ? values[name] : undefined;
      const value = Array.isArray(list) ? upTo(128, list[Number(index)]) : null;
      if (name && value) options.push([name, value]);
    }
    if (options.length !== names.length) continue;
    found.push({
      key: listingKey(asin),
      options: Object.fromEntries(options),
      inStock: null,
    });
  }
  return found.length ? found : null;
}

/** The labelled rows of the specification tables, by lower-cased label. */
function details(doc: Document): Map<string, string> {
  const rows = new Map<string, string>();
  for (const row of doc.querySelectorAll("table.prodDetTable tr")) {
    const [head, value] = [...row.querySelectorAll("th,td")];
    const name = clean(head?.textContent)?.toLowerCase();
    const body = clean(value?.textContent);
    if (name && body && !rows.has(name)) rows.set(name, body);
  }
  return rows;
}

function gigabytes(value: string | undefined): number | null {
  const match = /^(\d+(?:\.\d+)?) ?(GB|TB)$/i.exec(value ?? "");
  const size =
    Number(match?.[1]) * (match?.[2]?.toUpperCase() === "TB" ? 1024 : 1);
  return size > 0 ? size : null;
}

function extras(doc: Document): Extra[] | null {
  const found = new Map<string, Extra>();
  for (const row of doc.querySelectorAll(".smx-simple-row")) {
    const kind = row.classList.contains("smx-simple-row--CASHBACK")
      ? "cashback"
      : row.classList.contains("smx-simple-row--PAYMENT_OFFER")
        ? "bank-offer"
        : undefined;
    const title = text(row, ".smx-simple-row-title");
    const saving = text(row, ".smx-simple-row-savings")?.replace(
      /\s*See plans$/i,
      "",
    );
    const line = cut(`${title ?? ""} ${saving ?? ""}`);
    // A row with no saving is an instalment plan, not an offer.
    if (!kind || !line || !saving || !/₹|%/.test(saving)) continue;
    found.set(line, {
      kind,
      text: line,
      amountPaise: /up ?to|%/i.test(saving) ? null : paise(saving),
      code: null,
    });
  }
  return found.size ? [...found.values()] : null;
}

export function readAmazonProduct(
  doc: Document,
  url: URL,
  at: IsoTime,
): AmazonRead {
  const stopped = gate(doc, url);
  if (stopped) return stopped;
  const asin = PRODUCT_PATH.exec(url.pathname)?.[1];
  if (!asin) return { state: "changed", code: "notProduct" };
  // Picking a variant can redraw the page under an unchanged address.
  const drawn = doc
    .querySelector('input[name="items[0.base][asin]"], input#ASIN')
    ?.getAttribute("value");
  if (drawn && drawn !== asin) return { state: "changed", code: "otherAsin" };
  const title = cut(doc.querySelector("#productTitle, #title")?.textContent);
  if (!title) return { state: "changed", code: "noTitle" };

  const prices = doc.querySelector(
    "#corePriceDisplay_mobile_feature_div, #corePriceDisplay_desktop_feature_div",
  );
  const pay = prices?.querySelector(".priceToPay, .apexPriceToPay");
  const whole = pay?.querySelector(".a-price-whole")?.textContent;
  // The mobile buy box leaves .a-offscreen blank.
  const shown =
    paise(pay?.querySelector(".a-offscreen")?.textContent) ??
    paise(whole ? `₹${whole.trim().replace(/\.$/, "")}` : null);
  // The add-to-cart form repeats the price. Two different amounts: unknown.
  const sent = paise(
    `₹${doc.querySelector('input[name="items[0.base][customerVisiblePrice][amount]"]')?.getAttribute("value") ?? ""}`,
  );
  const clash =
    shown !== null &&
    sent !== null &&
    Math.floor(shown / 100) !== Math.floor(sent / 100);
  const gone =
    !!doc.querySelector("#outOfStock") ||
    /currently unavailable/i.test(text(doc, "#availability") ?? "");
  const buyable = !!doc.querySelector("#add-to-cart-button, #buy-now-button");
  const price = gone || clash || shown === null ? null : (sent ?? shown);
  if (price === null && !gone && !buyable) {
    return { state: "changed", code: "noBuyBox" };
  }

  const rows = details(doc);
  const choices = variants(doc);
  const chosen = choices?.find((v) => v.key?.storeProductId === asin)?.options;
  const size = chosen?.size_name;
  const image = doc.querySelector("#main-image, #landingImage");
  const reviews = doc.querySelector("#averageCustomerReviews_feature_div");
  const basis = prices?.querySelector(
    ".apex-basisprice-offscreen-label, .basisPrice",
  )?.textContent;
  const found = offer(asin, "product", at, title, {
    variantText: chosen ? cut(Object.values(chosen).join(", ")) : null,
    variants: choices,
    imageUrl:
      mediaUrl("amazon-now", image?.getAttribute("data-a-hires")) ??
      mediaUrl("amazon-now", image?.getAttribute("src")) ??
      null,
    attributes: {
      ...noAttributes,
      brand: upTo(128, rows.get("brand name") ?? rows.get("brand")),
      model: upTo(128, rows.get("model name")),
      modelNumber: upTo(
        64,
        rows.get("model number") ?? rows.get("item model number"),
      ),
      ramGb: gigabytes(rows.get("ram memory installed")),
      storageGb: gigabytes(rows.get("memory storage capacity")),
      colour: upTo(
        64,
        chosen?.color_name ?? rows.get("colour") ?? rows.get("color"),
      ),
      // Phones call "4GB+128GB" a size; memory has its own fields.
      size: size && !/\d ?[GT]B\b/i.test(size) ? upTo(64, size) : null,
    },
    pricePaise: price,
    audience: signedOut(doc) ? "everyone" : null,
    // "Was" and "List price" are other claims; only MRP is MRP.
    mrpPaise: /M\.?R\.?P/.test(basis ?? "") ? paise(basis) : null,
    inStock: gone ? false : buyable ? true : null,
    seller: upTo(
      128,
      text(
        doc,
        "#merchantInfoFeature_feature_div .offer-display-feature-text-message",
      ),
    ),
    rating: rating(
      reviews,
      /\(([\d,]+)\)/.exec(reviews?.textContent ?? "")?.[1],
    ),
    delivery: delivery(
      doc,
      text(
        doc,
        "#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE",
      )?.replace(/\s*\.?\s*(?:Order within|Details)\b.*$/i, "") ?? null,
    ),
    extras: extras(doc),
  });
  return {
    state: "ok",
    at,
    data: {
      offers: [found],
      flags: clash
        ? [{ code: "priceAmbiguous", detail: `${asin}: two prices` }]
        : [],
      cardsSeen: null,
    },
  };
}
