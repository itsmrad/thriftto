// Meesho search and product pages. Runs inside the store page, so core is
// imported for types only. A search page is read as drawn: its __NEXT_DATA__
// holds no products. Class names are generated, so none is used.
import type { IsoTime, Offer, PageFlag, PageRead } from "@thriftto/core/shop";
import { availabilityFromSchema } from "./common.js";
import type { AmazonRead } from "./shop-amazon.js";

export type MeeshoRead = AmazonRead;

const HOSTS = ["meesho.com", "www.meesho.com"];
const PRODUCT_PATH = /^\/[^/]+\/p\/([a-z0-9]{4,20})\/?$/i;
const MAX_LINKS = 400;
const MAX_JSON = 200_000;

/** One line without the marks core text refuses. */
function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

function cut(value: unknown, max = 300): string | null {
  return (
    clean(value)
      ?.slice(0, max)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trim() || null
  );
}

/** Indian or no grouping, at most two decimals. */
const DIGITS = /^(?:\d{1,2}(?:,\d{2})*,\d{3}|\d+)(?:\.\d{1,2})?$/;

/** A whole amount of rupees. Zero is a misread. */
function paise(digits: unknown): number | null {
  if (typeof digits !== "string" || !DIGITS.test(digits)) return null;
  const amount = Math.round(Number(digits.replaceAll(",", "")) * 100);
  return amount > 0 && Number.isSafeInteger(amount) ? amount : null;
}

function picture(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "images.meesho.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.origin + url.pathname).length <= 2048 &&
      !/\.svgz?$/i.test(url.pathname)
      ? url.origin + url.pathname
      : null;
  } catch {
    return null;
  }
}

/** Everything a page does not say is null. No ad mark has been seen. */
function offer(
  code: string,
  page: "search" | "product",
  at: IsoTime,
  title: string,
  read: Partial<Offer>,
): Offer {
  return {
    variantText: null,
    variants: null,
    imageUrl: null,
    packText: null,
    pricePaise: null,
    inStock: null,
    seller: null,
    rating: null,
    withOffers: null,
    ...read,
    key: { store: "meesho", storeProductId: code, variantKey: "" },
    url: `https://www.meesho.com/s/p/${code}`,
    title,
    attributes: {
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
    },
    audience: null,
    mrpPaise: null,
    delivery: null,
    extras: null,
    sponsored: null,
    place: null,
    seen: {
      at,
      by: "this-phone",
      page,
      method: page === "search" ? "dom" : "jsonld",
    },
  };
}

/** Pages that are not a store page. Markup counts only where no product is. */
function gate(
  doc: Document,
  url: URL,
  content: boolean,
): MeeshoRead | undefined {
  if (url.protocol !== "https:" || !HOSTS.includes(url.hostname))
    return { state: "changed", code: "wrongHost" };
  if (/^\/(?:auth|login)(?:\/|$)/.test(url.pathname))
    return { state: "needs-user", why: "sign-in" };
  if (content) return;
  if (doc.querySelector("#sec-if-cpt-container, #sec-cpt-if"))
    return { state: "needs-user", why: "check" };
  if (/access denied/i.test(doc.querySelector("title")?.textContent ?? ""))
    return { state: "blocked" };
}

/** The elements that hold a rupee amount, each as small as it can be. */
function rupeeLines(card: Element): Element[] {
  const lines = new Set<Element>();
  for (const node of [card, ...card.querySelectorAll("*")]) {
    const marked = [...node.childNodes].some(
      (child) => child.nodeType === 3 && child.textContent?.includes("₹"),
    );
    if (!marked) continue;
    let line = node;
    // "<span>₹</span>123": the sign alone names no amount.
    while (
      line !== card &&
      line.parentElement &&
      !/\d/.test(line.textContent ?? "")
    )
      line = line.parentElement;
    lines.add(line);
  }
  return [...lines];
}

const isRow = (node: Node) => (node as Partial<Element>).matches?.("div,p");

/** A node's words without the marks that draw nothing: none of them ends a number. */
const drawnText = (node: Node) =>
  clean(
    node.textContent?.replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, ""),
  ) ?? "";

/** A line's text, or nothing when its number goes on past it on the same row. */
function amountText(line: Element, stop: Element | null) {
  const said = drawnText(line);
  for (let box: Node | null = line; box && box !== stop; box = box.parentNode) {
    let next = box.nextSibling;
    while (next && !isRow(next) && (next.nodeType === 8 || !drawnText(next)))
      next = next.nextSibling;
    if (next)
      return !isRow(next) && /^[\d,.]/.test(drawnText(next)) ? "" : said;
    if (isRow(box)) break;
  }
  return said;
}

/**
 * Words that make the amount something other than the plain price.
 * "bound" ones, such as "From", make it no price at all, offer or not.
 */
function qualified(line: Element, card: Element): boolean | "bound" {
  // The rest of its own row: "20% off", "with 1 offer".
  const row = line === card ? card : (line.parentElement ?? card);
  const rest = (row.textContent ?? "").replace(line.textContent ?? "", " ");
  // The words just before and after, past wrappers that hold nothing else.
  let box = line;
  while (
    box !== card &&
    box.parentElement &&
    box.parentElement !== card &&
    clean(box.parentElement.textContent) === clean(box.textContent)
  )
    box = box.parentElement;
  // All of one side: "Starting at" may be two elements.
  const beside = (step: "previousSibling" | "nextSibling") => {
    const said: string[] = [];
    for (let node = box[step]; node; node = node[step])
      said.push(allText(node));
    if (step === "previousSibling") said.reverse();
    return clean(said.join(" ")) ?? "";
  };
  const after = beside("nextSibling");
  if (
    /(?:\bfrom|\bstarting(?: at| from)?|\bup ?to|\bsave)$/i.test(
      beside("previousSibling"),
    ) ||
    /^(?:onwards|off\b|lakh)/i.test(after)
  )
    return "bound";
  return /%|\boff\b|\bwith\b|\boffers?\b/i.test(rest) || /^with\b/i.test(after);
}

const leaves = (root: Element) =>
  [...root.querySelectorAll("*")]
    .filter((node) => !node.firstElementChild)
    .map((node) => clean(node.textContent) ?? "");

/** The product's own rating. The supplier's, beside "Supplier", is not it. */
function ownRating(card: Element): Offer["rating"] {
  for (const badge of card.querySelectorAll("[label]")) {
    const stars = badge.getAttribute("label") ?? "";
    const words = badge.parentElement ? leaves(badge.parentElement) : [];
    const count = words.flatMap(
      (w) => /^\(?([\d,]{1,12}) reviews?\)?$/i.exec(w)?.[1] ?? [],
    )[0];
    if (
      !/^(?:[1-4](?:\.\d)?|5(?:\.0)?)$/.test(stars) ||
      !badge.querySelector('img[src$="/star.svg"]') ||
      !count ||
      words.some((w) => /supplier/i.test(w))
    )
      continue;
    return { outOf5: Number(stars), count: Number(count.replaceAll(",", "")) };
  }
  return null;
}

/** Everything taken from one card's elements. */
function parts(card: Element) {
  // Not an icon: the star beside a rating has an alt too.
  const image = [...card.querySelectorAll('img[alt]:not([alt=""])')].find(
    (img) => !/\.svg$/i.test(img.getAttribute("src") ?? ""),
  );
  return {
    name: cut(image?.getAttribute("alt")),
    imageUrl:
      picture(image?.getAttribute("src")) ??
      picture(image?.getAttribute("data-src")),
    money: rupeeLines(card).map((line) => ({
      text: amountText(line, card),
      qualified: qualified(line, card),
    })),
    rating: ownRating(card),
    leaves: leaves(card),
  };
}

/** The one value of a list, or nothing when there are none or two. */
function only<T>(values: T[]): T | undefined {
  return new Set(values).size === 1 ? values[0] : undefined;
}

// "₹300 with 1 Special Offer", "Best price ₹300": never the price.
const OFFER_LINE =
  /^(?:best price:? ?₹ ?([\d,.]+)|₹ ?([\d,.]+) with\b.*\b(?:offers?|coupons?)\b.*)$/i;
// Anywhere near a price, these mean it is not proven plain. Free delivery is none.
// The search after "with" stops at the next one, so a hostile page costs one pass.
const OFFER_WORDS =
  /\bwith\b(?:(?!\bwith\b).)*?\boffers?\b|\bspecial offers?\b|\boff\b|\bcoupons?\b|\bbest price\b/i;

/** Text under a node, elements kept apart; no comments, nor `skip` (the card's name). */
const allText = (node: Node, skip?: string): string =>
  node.nodeType === 8 || (skip && clean(node.textContent) === skip)
    ? ""
    : node.firstChild
      ? [...node.childNodes].map((child) => allText(child, skip)).join(" ")
      : (node.textContent ?? "");

/** The amount the words call the price with an offer. */
function withOffer(lines: string[], all: string): Offer["withOffers"] {
  const claim = /\bwith (?:\d+ )?(?:special )?(?:offers?|coupons?)\b/i.exec(
    all,
  )?.[0];
  const named = lines.filter((line) => OFFER_LINE.test(line));
  let text = only(named);
  if (!named.length && lines.length === 1) {
    if (claim) text = `${lines[0]} ${claim}`;
    else if (/\bbest price\b/i.test(all)) text = `Best price ${lines[0]}`;
  }
  const found = OFFER_LINE.exec(text || "");
  const less = paise(found?.[1] ?? found?.[2]);
  return text && less ? { paise: less, text: cut(text) ?? "" } : null;
}

function card(code: string, node: Element, at: IsoTime) {
  const { name, imageUrl, money, rating, leaves: words } = parts(node);
  if (!name) return;
  const amounts = money.map((line) =>
    line.qualified ? null : paise(/^₹ ?(.+)$/.exec(line.text)?.[1]),
  );
  const gone = words.some((word) => /^(?:out of stock|sold out)$/i.test(word));
  // One amount on the card, and nothing that says it is another kind.
  const all = clean(allText(node, name)) ?? "";
  const price =
    !gone && !OFFER_WORDS.test(all) && amounts.length === 1
      ? (amounts[0] ?? null)
      : null;
  const row = offer(code, "search", at, name, {
    imageUrl,
    pricePaise: price,
    inStock: gone ? false : null,
    rating,
    withOffers: gone
      ? null
      : withOffer(
          money.map((line) => (line.qualified === "bound" ? "" : line.text)),
          all,
        ),
  });
  // "Two prices" leaves out the lines that only name an offer.
  const plain = money.filter((line) => !OFFER_LINE.test(line.text));
  return { row, twoPrices: plain.length > 1, offered: OFFER_WORDS.test(all) };
}

export function readMeeshoSearch(
  doc: Document,
  url: URL,
  at: IsoTime,
): MeeshoRead {
  const links: [string, Element][] = [];
  for (const node of doc.querySelectorAll('a[href*="/p/"]')) {
    if (links.length === MAX_LINKS) break;
    try {
      const to = new URL(node.getAttribute("href") ?? "", url);
      const code = PRODUCT_PATH.exec(to.pathname)?.[1]?.toLowerCase();
      if (code && to.protocol === "https:" && HOSTS.includes(to.hostname))
        links.push([code, node]);
    } catch {
      // A broken link is not a card.
    }
  }
  const stopped = gate(doc, url, links.length > 0);
  if (stopped) return stopped;
  if (url.pathname !== "/search")
    return { state: "changed", code: "notSearch" };
  // What a page with no result shows has not been seen, and it may be followed
  // by suggestions. Such wording is never read as results, nor as "empty".
  const none = [...doc.querySelectorAll("h1,h2,h3,h4,h5,h6,p,span")].some(
    (node) =>
      /^(?:sorry[,.!]? )?no (?:results?|products?)\b/i.test(
        clean(node.textContent) ?? "",
      ),
  );
  if (none) return { state: "changed", code: "looksEmpty" };

  const byCode = new Map<string, NonNullable<ReturnType<typeof card>>[]>();
  const nameless = new Set<string>();
  for (const [code, node] of links) {
    const read = card(code, node, at);
    if (read) byCode.set(code, [...(byCode.get(code) ?? []), read]);
    else nameless.add(code);
  }
  const rows: Offer[] = [];
  const flags: PageFlag[] = [];
  for (const [code, same] of byCode) {
    const priced = same.filter((c) => c.row.pricePaise !== null);
    const clash =
      same.some((c) => c.twoPrices) ||
      new Set(priced.map((c) => c.row.pricePaise)).size > 1;
    const best = (priced[0] ?? same[0])?.row;
    if (!best) continue;
    // Offer words on one card: the other's amount may be the price with it.
    const offered = same.some((c) => c.offered);
    const less = same.flatMap((c) => c.row.withOffers ?? []);
    rows.push({
      ...best,
      pricePaise: clash || offered ? null : best.pricePaise,
      withOffers:
        only(less.map((o) => o.paise)) === undefined ? null : (less[0] ?? null),
    });
    if (clash)
      flags.push({ code: "priceAmbiguous", detail: `${code}: two prices` });
  }
  for (const code of nameless) {
    if (!byCode.has(code))
      flags.push({
        code: "missingProductId",
        detail: `${code}: card has no name`,
      });
  }
  if (!rows.length) return { state: "changed", code: "noCards" };
  // No price anywhere is believable only when every card says it is gone.
  if (
    rows.every((row) => row.pricePaise === null) &&
    rows.some((row) => row.inStock !== false)
  )
    return { state: "changed", code: "noPrices" };
  return {
    state: "ok",
    at,
    data: { offers: rows, flags, cardsSeen: byCode.size + flags.length },
  };
}

/** An own property of page data, never an inherited one. */
function own(value: unknown, key: string): unknown {
  return value && typeof value === "object" && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value.slice(0, 50) : value ? [value] : [];

/** The ld+json objects that call themselves a product. */
function products(doc: Document): unknown[] {
  const found: unknown[] = [];
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  for (const script of [...scripts].slice(0, 20)) {
    const json = script.textContent ?? "";
    if (json.length > MAX_JSON) continue;
    try {
      // An own "toString" or "valueOf" would make reading a value throw.
      const data = JSON.parse(json, (key, value) =>
        key === "toString" || key === "valueOf" ? undefined : value,
      );
      for (const item of list(data)) {
        for (const node of [item, ...list(own(item, "@graph"))]) {
          if (list(own(node, "@type")).includes("Product")) found.push(node);
        }
      }
    } catch {
      // One broken block does not spoil the others.
    }
  }
  return found;
}

/** A rupee price from data: a number, or plain digits. */
function dataPaise(offer: unknown): number | null {
  if (own(offer, "priceCurrency") !== "INR") return null;
  const price = own(offer, "price");
  return paise(typeof price === "number" ? String(price) : price);
}

/** The one amount drawn right after the product's heading. */
function drawnPrice(doc: Document) {
  let node = doc.querySelector("h1")?.nextElementSibling;
  // Words drawn between the heading and the price count too.
  let before = "";
  while (node && !node.textContent?.includes("₹")) {
    before += ` ${allText(node)}`;
    node = node.nextElementSibling;
  }
  const lines = node ? rupeeLines(node) : [];
  const all = node ? (clean(`${before} ${allText(node)}`) ?? "") : "";
  const offering = OFFER_WORDS.test(all);
  const [line, ...more] = lines;
  return {
    paise:
      node && line && !offering && !more.length && !qualified(line, node)
        ? paise(/^₹ ?(.+)$/.exec(amountText(line, node.parentElement))?.[1])
        : null,
    offering,
    withOffers: withOffer(
      lines.map((l) =>
        qualified(l, node as Element) === "bound"
          ? ""
          : amountText(l, (node as Element).parentElement),
      ),
      all,
    ),
  };
}

/** The size chips under "Select Size". Which are sold out has not been seen. */
function sizes(doc: Document): Offer["variants"] {
  const head = [...doc.querySelectorAll("h6")].find(
    (h) => clean(h.textContent) === "Select Size",
  );
  const box = head?.nextElementSibling;
  if (!box) return null;
  const found = new Set(
    leaves(box).filter((size) => size && size.length <= 24),
  );
  return found.size && found.size <= 40
    ? [...found].map((size) => ({
        key: null,
        options: { size },
        inStock: null,
      }))
    : null;
}

function productRow(
  code: string,
  item: unknown,
  at: IsoTime,
  drawn: ReturnType<typeof drawnPrice>,
  variants: Offer["variants"],
): Offer | undefined {
  const title = cut(own(item, "name"));
  if (!title) return;
  const offers = list(own(item, "offers"));
  const stock = only(
    offers.map((o) => availabilityFromSchema(own(o, "availability"))),
  );
  // The data and the screen must name the same amount.
  const sent = only(offers.map(dataPaise)) ?? null;
  const price = stock !== false && sent === drawn.paise ? sent : null;
  const rated = own(item, "aggregateRating");
  const outOf5 = Number(own(rated, "ratingValue"));
  const count = Number(own(rated, "ratingCount") ?? Number.NaN);
  // The page's "brand" is the seller.
  const seller = clean(own(own(item, "brand"), "name"));
  return offer(code, "product", at, title, {
    imageUrl: picture(list(own(item, "image"))[0]),
    pricePaise: price,
    withOffers: stock === false ? null : drawn.withOffers,
    inStock: stock ?? null,
    variants,
    seller: seller && seller.length <= 128 ? seller : null,
    rating:
      outOf5 > 0 && outOf5 <= 5 && Number(own(rated, "bestRating") ?? 5) === 5
        ? {
            outOf5,
            count: Number.isSafeInteger(count) && count >= 0 ? count : null,
          }
        : null,
  });
}

export function readMeeshoProduct(
  doc: Document,
  url: URL,
  at: IsoTime,
): MeeshoRead {
  const items = products(doc);
  const stopped = gate(doc, url, items.length > 0);
  if (stopped) return stopped;
  const code = PRODUCT_PATH.exec(url.pathname)?.[1]?.toLowerCase();
  if (!code) return { state: "changed", code: "notProduct" };
  if (!items.length) return { state: "changed", code: "noProduct" };
  // After a tap inside the page another product's data may still be there.
  const mine = items.filter(
    (item) => String(own(item, "sku")).toLowerCase() === code,
  );
  if (!mine.length) return { state: "changed", code: "otherSku" };
  const drawn = drawnPrice(doc);
  const variants = sizes(doc);
  const rows = mine.map((item) => productRow(code, item, at, drawn, variants));
  const [row] = rows;
  if (!row) return { state: "changed", code: "noTitle" };
  const agreed = rows.every(
    (r) => r?.pricePaise === row.pricePaise && r.inStock === row.inStock,
  );
  if (
    !agreed ||
    (row.pricePaise === null && row.inStock !== false && !drawn.offering)
  )
    return { state: "changed", code: "noPrice" };
  const data: PageRead = { offers: [row], flags: [], cardsSeen: null };
  return { state: "ok", at, data };
}
