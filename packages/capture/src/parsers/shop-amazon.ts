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
import { availabilityFromText } from "./common.js";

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
    .replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, " ")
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

// Indian or no grouping: "16,4", "16 499" and "1.5 lakh" are not prices.
const AMOUNT = /^₹ ?(\d{1,2}(?:,\d{2})*,\d{3}|\d+)(\.\d{1,2})?$/;

/** The text as one whole rupee amount. Zero is a misread, so it is no price. */
function paise(value: unknown): number | null {
  const found = AMOUNT.exec(clean(value) ?? "");
  const amount = found
    ? Math.round(Number(found[1]?.replaceAll(",", "") + (found[2] ?? "")) * 100)
    : 0;
  return amount > 0 && Number.isSafeInteger(amount) ? amount : null;
}

/** The one amount in a line of prose. Two, or a scaled one, is no amount. */
function amountIn(line: string): number | null {
  // A mark that draws nothing does not end a number.
  const [, after, ...more] = line
    .replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, "")
    .split("₹");
  if (
    after === undefined ||
    more.length ||
    /\b(?:lakh|lac|crore)/i.test(line)
  ) {
    return null;
  }
  const token = /^ ?[\d,.]*\d/.exec(after)?.[0] ?? "";
  return /^\s*\d/.test(after.slice(token.length)) ? null : paise(`₹${token}`);
}

/** "From ₹X", "₹X - ₹Y" and "₹1.5 lakh" name no exact price. */
function qualified(price: Element): boolean {
  const words = (step: "previousSibling" | "nextSibling") => {
    let node = price[step];
    while (node && !node.textContent?.trim()) node = node[step];
    return node?.textContent?.trim() ?? "";
  };
  return (
    /(?:\bfrom|\bstarting(?: at| from)?|₹ ?[\d,.]+ ?[-–—])$/i.test(
      words("previousSibling"),
    ) || /^(?:lakh|lac|crore|onwards|[-–—] ?₹)/i.test(words("nextSibling"))
  );
}

/** The amount drawn on screen, from an .a-price. */
function drawnAmount(price: Element): number | null {
  if (qualified(price)) return null;
  const box = price.querySelector('[aria-hidden="true"]');
  const whole = box?.querySelector(".a-price-whole")?.textContent?.trim();
  if (!whole) return paise(box?.textContent);
  const symbol = box?.querySelector(".a-price-symbol")?.textContent?.trim();
  const rupees = `${symbol}${whole.replace(/\.$/, "")}`;
  const fraction = box?.querySelector(".a-price-fraction");
  if (!fraction) return paise(rupees);
  // A fraction that cannot be read is not ".00".
  const digits = fraction.textContent?.trim() ?? "";
  return /^\d{2}$/.test(digits) ? paise(`${rupees}.${digits}`) : null;
}

/** An .a-price holds its amount twice. Half a page leaves the copies unequal. */
function agreedAmount(price: Element): number | null {
  const drawn = drawnAmount(price);
  return paise(price.querySelector(".a-offscreen")?.textContent) === drawn
    ? drawn
    : null;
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
    return /\b(?:over|above|first|orders?|spend|purchases?|prime|members?|minimum|eligible|qualifying)\b|\bon ₹|\bof items\b/i.test(
      message,
    )
      ? null
      : 0;
  }
  return paise(/₹ ?[\d,]+(?= (?:scheduled )?delivery\b)/i.exec(message)?.[0]);
}

/**
 * The area the prices are for. It stays on the phone, never logged or shared.
 * Six digits only: on a signed-in phone this line also carries a name.
 */
const pinOf = (doc: Document) =>
  /\b[1-9]\d{5}\b/.exec(
    text(doc, "#contextualIngressPtLabel, #glow-ingress-block") ?? "",
  )?.[0] ?? null;

/** Pass a message only when the page is known to hold all of it. */
function delivery(pin: string | null, message: string | null): Delivery | null {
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
  if (/^\/(?:ap\/|ax\/claim)/.test(url.pathname)) {
    return { state: "needs-user", why: "sign-in" };
  }
  const content = doc.querySelector(
    '#title, #productTitle, [data-component-type="s-search-results"]',
  );
  return (content ? undefined : wall(doc)) ?? unreadable(doc);
}

/** Stock, seller and "From" wording is only understood in English. */
function unreadable(doc: Document): AmazonRead | undefined {
  return /^en\b/i.test(doc.documentElement?.getAttribute("lang") ?? "")
    ? undefined
    : { state: "changed", code: "language" };
}

/** A check, sign-in or refusal served where the content should be. */
function wall(doc: Document): AmazonRead | undefined {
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
  pin: string | null,
): { offer: Offer; twoPrices: boolean } | { flag: PageFlag } {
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
  // The delivery block follows the price block: without it, the card may be half there.
  const delivered = node.querySelector('[data-cy="delivery-recipe"]');
  // The unit price and the MRP are both .a-text-price.
  const shown = new Set(
    [...(recipe?.querySelectorAll(".a-price:not(.a-text-price)") ?? [])].map(
      agreedAmount,
    ),
  );
  // Not a bare "unavailable": delivery wording may say that of one delivery option.
  const gone = /currently unavailable|out of stock|sold out/i.test(
    delivered?.textContent ?? "",
  );
  // Without a featured offer, the amount on the card is some other seller's.
  const featured = !/no featured offers? available/i.test(
    node.textContent ?? "",
  );
  const price =
    delivered && featured && !gone && shown.size === 1
      ? ([...shown][0] ?? null)
      : null;
  const strike = recipe?.querySelector('.a-text-price[data-a-strike="true"]');
  const add = !!node.querySelector('[data-cy="add-to-cart"]');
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
    mrpPaise:
      delivered &&
      featured &&
      strike &&
      /M\.?R\.?P/.test(recipe?.textContent ?? "")
        ? agreedAmount(strike)
        : null,
    inStock: gone ? false : add ? true : null,
    rating: rating(
      reviews,
      /^([\d,]+) ratings?$/.exec(
        reviews
          ?.querySelector('[aria-label$=" ratings"], [aria-label$=" rating"]')
          ?.getAttribute("aria-label") ?? "",
      )?.[1],
    ),
    // The button follows the message, so with it the message is all there.
    delivery: gone
      ? null
      : delivery(
          pin,
          add
            ? clean(
                (
                  delivered?.querySelector(".udm-primary-delivery-message") ??
                  delivered
                )?.textContent,
              )
            : null,
        ),
    // Only the marked case is known; no mark does not prove a card is unpaid.
    sponsored:
      node.classList.contains("AdHolder") ||
      node.querySelector(".puis-sponsored-label-text")
        ? true
        : null,
  });
  return { offer: found, twoPrices: !gone && shown.size > 1 };
}

/** One offer for a product that has several cards: the unpaid ones decide. */
function pick(cards: { offer: Offer; twoPrices: boolean }[]): {
  offer: Offer | undefined;
  clash: boolean;
} {
  const unpaid = cards.filter((c) => !c.offer.sponsored);
  const pool = unpaid.length ? unpaid : cards;
  const priced = pool.filter((c) => c.offer.pricePaise !== null);
  const clash =
    pool.some((c) => c.twoPrices) ||
    new Set(priced.map((c) => c.offer.pricePaise)).size > 1;
  const best = (priced[0] ?? pool[0])?.offer;
  return {
    offer: best && clash ? { ...best, pricePaise: null, audience: null } : best,
    clash,
  };
}

export function readAmazonSearch(
  doc: Document,
  url: URL,
  at: IsoTime,
): AmazonRead {
  const stopped = gate(doc, url);
  if (stopped) return stopped;
  if (!/^(?:\/-\/[a-z]{2})?\/s(?:\/|$)/.test(url.pathname)) {
    return { state: "changed", code: "notSearch" };
  }
  // What follows "No results for …" is a suggestion, not a result.
  const none = [
    ...doc.querySelectorAll('[data-component-type="s-search-results"] h2'),
  ].some(
    (h) =>
      // A product may be called "No Results for Love".
      !h.closest('[data-component-type="s-search-result"]') &&
      /^no results for\b/i.test(clean(h.textContent) ?? ""),
  );
  if (none) return { state: "empty", at };
  const cards = doc.querySelectorAll(
    'div[data-component-type="s-search-result"][data-asin]',
  );
  if (!cards.length) return { state: "changed", code: "noCards" };
  const audience = signedOut(doc) ? "everyone" : null;
  const pin = pinOf(doc);
  const byId = new Map<string, { offer: Offer; twoPrices: boolean }[]>();
  const flags: PageFlag[] = [];
  for (const node of cards) {
    const asin = node.getAttribute("data-asin") ?? "";
    if (!ASIN.test(asin)) continue;
    const read = card(node, asin, at, audience, pin);
    if ("flag" in read) flags.push(read.flag);
    else byId.set(asin, [...(byId.get(asin) ?? []), read]);
  }
  const rows: Offer[] = [];
  for (const [asin, same] of byId) {
    const { offer: row, clash } = pick(same);
    if (row) rows.push(row);
    if (clash) {
      flags.push({ code: "priceAmbiguous", detail: `${asin}: two prices` });
    }
  }
  // No price anywhere is believable only when every card says it is unavailable.
  if (
    !rows.length ||
    (rows.every((row) => row.pricePaise === null) &&
      rows.some((row) => row.inStock !== false))
  ) {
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
  return Number.isFinite(size) && size > 0 ? size : null;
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
      amountPaise: /up ?to|from|%/i.test(saving) ? null : amountIn(saving),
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
  const drawn = [
    ...doc.querySelectorAll('input[name="items[0.base][asin]"], input#ASIN'),
  ]
    .map((input) => input.getAttribute("value"))
    .filter(Boolean);
  if (drawn.some((id) => id !== asin)) {
    return { state: "changed", code: "otherAsin" };
  }
  const title = cut(doc.querySelector("#productTitle, #title")?.textContent);
  if (!title) return { state: "changed", code: "noTitle" };

  const blocks = [
    ...doc.querySelectorAll(
      "#corePriceDisplay_mobile_feature_div, #corePriceDisplay_desktop_feature_div",
    ),
  ];
  const prices = blocks[0];
  // Every selling amount drawn there (the MRP and unit price are .a-text-price).
  const amounts = blocks.flatMap((block) => [
    ...block.querySelectorAll(
      ".a-price:not(.a-text-price), .priceToPay, .apexPriceToPay",
    ),
  ]);
  const drawnAmounts = new Set(amounts.map(drawnAmount));
  const shown =
    amounts.some((el) => el.matches(".priceToPay, .apexPriceToPay")) &&
    drawnAmounts.size === 1
      ? ([...drawnAmounts][0] ?? null)
      : null;
  // The page may repeat the price: in .a-offscreen (blank on mobile) and in the
  // add-to-cart form. A copy that differs or cannot be read means unknown.
  const sent = doc
    .querySelector('input[name="items[0.base][customerVisiblePrice][amount]"]')
    ?.getAttribute("value");
  const copies = [
    ...amounts
      .map((el) => el.querySelector(".a-offscreen")?.textContent?.trim())
      .filter((copy) => !!copy)
      .map(paise),
    ...(sent == null
      ? []
      : [/^\d+(\.\d+)?$/.test(sent) ? Math.round(Number(sent) * 100) : null]),
  ];
  const gone =
    !!doc.querySelector("#outOfStock") ||
    availabilityFromText(text(doc, "#availability") ?? "") === false;
  const buyable = !!doc.querySelector("#add-to-cart-button, #buy-now-button");
  // A price needs the page to name its own variant (which also shows that the
  // price block above is complete) and a buy button: without one, an
  // out-of-stock notice may simply not have loaded yet.
  const price =
    !gone &&
    drawn.length > 0 &&
    buyable &&
    copies.every((copy) => copy === shown)
      ? shown
      : null;
  if (price === null && !gone) return { state: "changed", code: "noPrice" };

  const rows = details(doc);
  const choices = variants(doc);
  const chosen = choices?.find((v) => v.key?.storeProductId === asin)?.options;
  const size = chosen?.size_name;
  const image = doc.querySelector("#main-image, #landingImage");
  const reviews = doc.querySelector("#averageCustomerReviews_feature_div");
  const basis = prices?.querySelector(".basisPrice");
  const strike = basis?.querySelector(".a-price");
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
    mrpPaise:
      strike && /M\.?R\.?P/.test(basis?.textContent ?? "")
        ? agreedAmount(strike)
        : null,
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
    // Delivery and offers sit above the buy button, so with it they are all there.
    delivery: delivery(
      pinOf(doc),
      buyable
        ? (text(
            doc,
            "#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE",
          )?.replace(/\s*\.?\s*(?:Order within|Details)\b.*$/i, "") ?? null)
        : null,
    ),
    extras: buyable ? extras(doc) : null,
  });
  return {
    state: "ok",
    at,
    data: { offers: [found], flags: [], cardsSeen: null },
  };
}
