// Flipkart.com search and product pages. Runs inside the store page, so core is
// imported for types only. Two layouts: cards drawn with a data-id (seen in a
// desktop browser), and page data in `window.__INITIAL_STATE__` (seen only as a
// server sent it to a phone). Class names are generated, so none is used.
// The product page is known from an old copy only.
import type { IsoTime, Offer, PageFlag, PageRead } from "@thriftto/core/shop";
import { availabilityFromSchema } from "./common.js";
import type { AmazonRead } from "./shop-amazon.js";

export type FlipkartRead = AmazonRead;

const HOSTS = ["flipkart.com", "www.flipkart.com"];
const PICTURES = ["rukminim1.flixcart.com", "rukminim2.flixcart.com"];
const PID = /^[A-Z0-9]{16}$/;
const MAX_ROWS = 200;
/** Elements in one card, and pieces of text after a product's heading. */
const MAX_NODES = 2000;
const MAX_CELLS = 400;
const MAX_STATE = 8_000_000;
const MAX_JSON = 200_000;

/** Page data: own, plain values only. A getter is never run. */
const own = (value: unknown, key: string | number): unknown =>
  value && typeof value === "object"
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;

const deep = (value: unknown, ...keys: string[]) =>
  keys.reduce<unknown>(own, value);

const list = (value: unknown, max: number): unknown[] =>
  Array.isArray(value)
    ? Array.from({ length: Math.min(value.length, max) }, (_, i) =>
        own(value, i),
      )
    : [];

/** One line without the marks core text refuses. */
function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .slice(0, 5000)
    .replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

/** Long prose is cut, never through a surrogate pair. */
const cut = (value: unknown) =>
  clean(value)
    ?.slice(0, 300)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim() || null;

/** What is seen of a text. A mark that draws nothing does not end a number. */
const drawn = (value: string | null | undefined) =>
  clean(
    value?.replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, "") ?? "",
  ) ?? "";

/** Indian or no grouping, at most two decimals: "1,23" and "1.5 lakh" are none. */
const AMOUNT = /^₹ ?((?:\d{1,2}(?:,\d{2})*,\d{3}|\d+)(?:\.\d{1,2})?)$/;

/** Rupees as a number. Zero and part paise are no price. */
function paise(value: unknown): number | null {
  if (typeof value !== "number" || !(value > 0)) return null;
  const amount = Math.round(value * 100);
  return Number.isSafeInteger(amount) && Math.abs(value * 100 - amount) < 1e-6
    ? amount
    : null;
}

function amount(cell: string | undefined): number | null {
  const digits = AMOUNT.exec(cell ?? "")?.[1];
  return digits ? paise(Number(digits.replaceAll(",", ""))) : null;
}

/** The one value of a list, or nothing when there are none or two. */
const only = <T>(values: readonly T[]): T | undefined =>
  new Set(values).size === 1 ? values[0] : undefined;

function parse(href: unknown, base?: URL): URL | undefined {
  if (typeof href !== "string" || href.length > 4096) return;
  try {
    return new URL(href, base);
  } catch {
    return;
  }
}

const plain = (url: URL, hosts: readonly string[]) =>
  url.protocol === "https:" &&
  hosts.includes(url.hostname) &&
  !url.username &&
  !url.password &&
  !url.port;

/** The shop itself, not its groceries, which have their own stock and prices. */
const ownMarket = (url: URL) =>
  url.searchParams
    .getAll("marketplace")
    .every((name) => name.toUpperCase() === "FLIPKART");

/** The product an address of the shop names. */
function pidOf(url: URL | undefined): string | undefined {
  if (!url || !plain(url, HOSTS) || !ownMarket(url)) return;
  if (!/\/p\/itm[0-9a-z]*\/?$/i.test(url.pathname)) return;
  const pid = only(url.searchParams.getAll("pid"))?.toUpperCase();
  return pid && PID.test(pid) ? pid : undefined;
}

function picture(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = parse(
    value
      .replace(/^http:/, "https:")
      .replace("{@width}", "612")
      .replace("{@height}", "612")
      .replace("{@quality}", "70"),
  );
  return url &&
    plain(url, PICTURES) &&
    (url.origin + url.pathname).length <= 2048 &&
    // A place still to be filled in.
    !/[{}]|%7[bd]|\.svgz?$/i.test(url.pathname)
    ? url.origin + url.pathname
    : null;
}

function rating(outOf5: unknown, count: unknown): Offer["rating"] {
  return typeof outOf5 === "number" && outOf5 > 0 && outOf5 <= 5
    ? {
        outOf5,
        count:
          typeof count === "number" && Number.isSafeInteger(count) && count >= 0
            ? count
            : null,
      }
    : null;
}

/** Everything a page does not say starts as null. */
function offer(
  pid: string,
  page: "search" | "product",
  method: Offer["seen"]["method"],
  time: IsoTime,
  title: string,
  read: Partial<Offer> & { brand?: string | null },
): Offer {
  const { brand, ...said } = read;
  const price = said.pricePaise ?? null;
  const mrp = said.mrpPaise ?? null;
  return {
    variantText: null,
    variants: null,
    imageUrl: null,
    attributes: {
      brand: brand && brand.length <= 128 ? brand : null,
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
    packText: null,
    inStock: null,
    seller: null,
    rating: null,
    delivery: null,
    extras: null,
    sponsored: null,
    withOffers: null,
    ...said,
    key: { store: "flipkart", storeProductId: pid, variantKey: "" },
    // As packages/core/src/links.ts writes it.
    url: `https://www.flipkart.com/product/p/itm?pid=${pid}`,
    title,
    pricePaise: price,
    // What a signed-out page shows has not been seen.
    audience: null,
    mrpPaise: price !== null && mrp !== null && mrp > price ? mrp : null,
    place: null,
    seen: { at: time, by: "this-phone", page, method },
  };
}

/** Pages that are not a store page. Words count only where no product is. */
function gate(
  doc: Document,
  url: URL,
  content: boolean,
): FlipkartRead | undefined {
  if (!plain(url, HOSTS)) return { state: "changed", code: "wrongHost" };
  if (/^\/(?:account\/)?login(?:\/|$)/.test(url.pathname))
    return { state: "needs-user", why: "sign-in" };
  if (!ownMarket(url)) return { state: "changed", code: "otherMarket" };
  if (content) return;
  const title = drawn(doc.querySelector("title")?.textContent);
  if (/^access denied/i.test(title)) return { state: "blocked" };
  if (/^(?:flipkart )?recaptcha\b|^are you a human\b/i.test(title))
    return { state: "needs-user", why: "check" };
}

/**
 * The texts under a node, each as its own element draws it: "₹111" and "₹222"
 * stay apart, and an amount with its digits in two elements is in two cells.
 */
function cellsOf(
  root: Node,
  max: number,
  skip: (node: Element) => boolean = () => false,
): string[] {
  const cells: string[] = [];
  let nodes = 0;
  const walk = (node: Node) => {
    if (cells.length >= max || nodes++ > MAX_NODES) return;
    if (/^(?:script|style|svg|noscript|template)$/i.test(node.nodeName)) return;
    const children = [...node.childNodes];
    // Words beside elements: one text, or a number could lose its rest.
    const mixed = children.some(
      (child) => child.nodeType === 3 && drawn(child.textContent),
    );
    if (mixed) cells.push(drawn(node.textContent));
    else
      for (const child of children)
        if (child.nodeType === 1 && !skip(child as Element)) walk(child);
  };
  walk(root);
  return cells.filter(Boolean);
}

const PERCENT = /^(\d{1,2})% off$/i;
/** The amount may be what is left after an offer. */
const OFFERED =
  /\bwith\b(?:(?!\bwith\b).)*?\b(?:offers?|coupons?)\b|\b(?:best|offer|effective) price\b|\bafter (?:\w+ )?(?:offers?|discounts?|cashback)\b|\bcoupons? applied\b/i;
/** Amounts that are clearly something else than a price. */
const OTHER_AMOUNT =
  /^(?:up ?to|extra|flat|save|get|bank offer|exchange|no cost emi|emi)\b[^%]*$|^₹ ?[\d,.]+ (?:off|delivery|cashback)\b[^%]*$/i;
const BOUND_BEFORE =
  /(?:\b(?:from|starting(?: at)?|up ?to|save|extra|flat|emi|exchange|delivery|m\.?r\.?p\.?)|₹|[-–—+]):?$/i;
const BOUND_AFTER =
  /^(?:[\d,.]|₹|[-–—+/%]|(?:onwards|off|per|lakh|crore|delivery|cashback|month|x)\b)/i;

type Less = NonNullable<Offer["withOffers"]>;
type Drawn = {
  price: number | null;
  mrp: number | null;
  /** What it costs with an offer. */
  less: Less[];
  /** Two amounts, or offer words that may mean this one: there is no price. */
  doubt: boolean;
};

/** Selling price and MRP, in either order, that the discount beside them confirms. */
function pairIn(cells: readonly string[]) {
  const amounts = cells.map(amount);
  for (const [i, first] of amounts.entries()) {
    const second = amounts[i + 1];
    if (!first || !second || first === second) continue;
    const [price, mrp] = first < second ? [first, second] : [second, first];
    // Rounded or cut off, whatever the shop does.
    const off = [cells[i - 1], cells[i + 2]].some((cell) => {
      const said = PERCENT.exec(cell ?? "")?.[1];
      return said && Math.abs((1 - price / mrp) * 100 - Number(said)) < 1;
    });
    if (off) return { price, mrp };
  }
}

/** The price a card draws. Whatever isn't understood leaves it out. */
function priceIn(all: readonly string[]): Drawn {
  const less: Less[] = [];
  let doubt = false;
  const cells = all.filter((cell, i) => {
    const after = all[i + 1] ?? "";
    const bare = amount(cell);
    // "₹99" and then "with bank offer", or both in one.
    const paired = bare && /^with\b/i.test(after) && OFFERED.test(after);
    const inside = amount(/^₹ ?[\d,.]*\d(?= with\b)/i.exec(cell)?.[0]);
    const text = paired ? `${cell} ${after}` : cell;
    const found = paired ? bare : OFFERED.test(cell) ? inside : null;
    if (found) less.push({ paise: found, text: cut(text) ?? "" });
    else if (
      OFFERED.test(cell) &&
      !(/^with\b/i.test(cell) && amount(all[i - 1]))
    )
      doubt = true;
    return !found;
  });
  const amounts = cells.filter((cell) => amount(cell));
  const strange = cells.some(
    (cell) => cell.includes("₹") && !amount(cell) && !OTHER_AMOUNT.test(cell),
  );
  const i = cells.findIndex((cell) => amount(cell));
  const alone =
    !cells.some((cell) => PERCENT.test(cell)) &&
    !BOUND_BEFORE.test(cells[i - 1] ?? "") &&
    !BOUND_AFTER.test(cells[i + 1] ?? "");
  const pair = amounts.length === 2 ? pairIn(cells) : undefined;
  return {
    price: strange ? null : (pair?.price ?? (alone ? amount(cells[i]) : null)),
    mrp: pair?.mrp ?? null,
    less,
    doubt: doubt || (amounts.length > 1 && !pair),
  };
}

type Row = { offer: Offer; less: Less[]; doubt: boolean; words: string };

/** One drawn card. */
function card(node: Element, url: URL, time: IsoTime): Row | undefined {
  const pid = node.getAttribute("data-id")?.toUpperCase() ?? "";
  const links = [...node.querySelectorAll('a[href*="/p/itm"]')].filter(
    (link) => pidOf(parse(link.getAttribute("href"), url)) === pid,
  );
  if (!links.length || node.querySelectorAll("*").length > MAX_NODES) return;
  const image = node.querySelector('img[alt]:not([alt=""])');
  const named = links.find((link) => cut(link.getAttribute("title")));
  const title =
    cut(named?.getAttribute("title")) ?? cut(image?.getAttribute("alt"));
  if (!title) return;
  // Not the name: it may hold any words.
  const cells = cellsOf(
    node,
    MAX_CELLS,
    (part) => part === named && !part.textContent?.includes("₹"),
  ).filter((cell) => cell !== title);
  const { price, mrp, less, doubt } = priceIn(cells);
  const stars = node.querySelector('[id^="productRating_"]');
  const outOf5 = drawn(stars?.textContent);
  const count = /^\(([\d,]{1,12})\)$/.exec(
    drawn(stars?.nextElementSibling?.textContent),
  )?.[1];
  // Two signs of an ad. They agreed on every card seen, so one is enough.
  const ad = node.querySelector(
    'svg[width="62"][height="18"], [data-tkid^="ADVIEW_"]',
  );
  const gone = cells.some((cell) =>
    /^(?:out of stock|sold out|currently unavailable|currently out of stock)$/i.test(
      cell,
    ),
  );
  return {
    offer: offer(pid, "search", "dom", time, title, {
      imageUrl: picture(image?.getAttribute("src")),
      pricePaise: price,
      mrpPaise: mrp,
      inStock: gone ? false : null,
      rating: /^[1-5](?:\.\d)?$/.test(outOf5)
        ? rating(Number(outOf5), count && Number(count.replaceAll(",", "")))
        : null,
      sponsored: ad ? true : null,
    }),
    less,
    doubt,
    words: [title, ...cells].join(" "),
  };
}

/** The page's data from its script, when the page has taken it off `window`. */
function scriptState(doc: Document): unknown {
  for (const script of doc.querySelectorAll("script:not([src])")) {
    const text = script.textContent ?? "";
    const start = /^\s*window\.__INITIAL_STATE__\s*=\s*(?=\{)/.exec(
      text.slice(0, 200),
    )?.[0].length;
    if (!start || text.length > MAX_STATE) continue;
    try {
      return JSON.parse(text.slice(start, text.lastIndexOf("}") + 1));
    } catch {
      return;
    }
  }
}

/** The only place that knows the way to the products in the page's data. */
function productsIn(state: unknown): unknown[] {
  const data = deep(state, "pageDataV4", "page", "data");
  const parts = data && typeof data === "object" ? Object.keys(data) : [];
  return [
    ...list(deep(state, "multiWidgetState", "widgetsData", "slots"), 200).map(
      (slot) => own(slot, "slotData"),
    ),
    ...parts.slice(0, 200).flatMap((key) => list(own(data, key), 200)),
  ]
    .flatMap((slot) =>
      list(deep(slot, "widget", "data", "products"), MAX_ROWS + 1),
    )
    .slice(0, MAX_ROWS);
}

/** The price the data names. All its parts must agree. */
function dataPrice(pricing: unknown) {
  const shown = paise(own(pricing, "displayPrice"));
  const struck = paise(own(pricing, "strikeOffPrice"));
  const prices = own(pricing, "prices");
  const parts = list(prices, 20).map((part) => ({
    value: paise(own(part, "value")),
    struck: own(part, "strikeOff") === true,
  }));
  const selling = parts.filter((part) => !part.struck);
  const agreed =
    prices === undefined ||
    (selling.length > 0 && selling.every((part) => part.value === shown));
  const old = parts.filter((part) => part.struck);
  return {
    price: shown,
    mrp:
      !old.length || old.some((part) => part.value === struck) ? struck : null,
    doubt: !agreed,
  };
}

/** One product of the page's data. */
function dataRow(item: unknown, url: URL, time: IsoTime): Row | undefined {
  const info = own(item, "productInfo");
  const value = own(info, "value");
  const pid = pidOf(parse(own(value, "baseUrl"), url));
  const titles = own(value, "titles");
  const name = clean(own(titles, "title"));
  if (!pid || !name) return;
  const brand = clean(own(titles, "superTitle"));
  const title = cut(
    brand && !name.toLowerCase().startsWith(brand.toLowerCase())
      ? `${brand} ${name}`
      : name,
  );
  if (!title) return;
  const { price, mrp, doubt } = dataPrice(own(value, "pricing"));
  const stock = deep(value, "availability", "displayState");
  const stars = own(value, "rating");
  const image = list(deep(value, "media", "images"), 1)[0];
  return {
    offer: offer(pid, "search", "embedded", time, title, {
      imageUrl: picture(own(image, "url")),
      pricePaise: price,
      mrpPaise: mrp,
      inStock:
        stock === "IN_STOCK" ? true : stock === "OUT_OF_STOCK" ? false : null,
      rating: rating(own(stars, "average"), own(stars, "count")),
      sponsored: [item, info, value].some((part) => own(part, "adInfo"))
        ? true
        : null,
    }),
    less: [],
    doubt,
    words: [title, clean(own(titles, "subtitle"))].join(" "),
  };
}

/** Words that say nothing of what is looked for. */
const EMPTY_WORDS = new Set(
  (
    "a an and at below best buy by for from in latest new of offer offers on " +
    "online or pack price sale set the to under with " +
    "boy boys girl girls kid kids man men mens woman women womens"
  ).split(" "),
);
const wordsOf = (text: string): string[] =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/**
 * Whether a product's own text fits the words asked for: at least half of the
 * telling ones. Flipkart answers words nobody sells with goods that have nothing
 * to do with them, and says nothing of it. A word of four letters or more may be
 * part of another ("phone" in "iPhone") or written apart ("tshirt", "T-shirt"); a
 * shorter one or a number may not.
 * shortcut: a kind of goods that names leave out ("mobile") finds nothing, until a
 * real page shows where Flipkart says the kind.
 */
function fitter(asked: string) {
  const all = [...new Set(wordsOf(asked))].slice(0, 20);
  const named = all.filter((word) => !EMPTY_WORDS.has(word));
  const telling = named.filter((word) => /\p{L}/u.test(word));
  const words = telling.length ? telling : named.length ? named : all;
  return (text: string) => {
    const parts = wordsOf(text);
    const hits = words.filter((word) => {
      const stem = word.replace(/(?<=ss|sh|ch|x)es$|(?<=[^s]{3}[^s])s$/, "");
      return stem.length < 4 || /^\d+$/.test(word)
        ? parts.includes(word)
        : parts.some(
            (part, i) =>
              part.includes(stem) ||
              (part.length < stem.length &&
                parts
                  .slice(i, i + 4)
                  .join("")
                  .startsWith(stem)),
          );
    });
    return hits.length > 0 && hits.length * 2 >= words.length;
  };
}

/** The same product more than once, as an ad and as a result: one row. */
function merge(same: readonly Row[]) {
  const priced = same.filter((row) => row.offer.pricePaise !== null);
  const [best] = priced.length ? priced : same;
  if (!best) return;
  const gone = same.some((row) => row.offer.inStock === false);
  const less = same.flatMap((row) => row.less);
  // An offer on one card counts for the product: its amount is no plain price.
  const clash =
    new Set(priced.map((row) => row.offer.pricePaise)).size > 1 ||
    same.some((row) => row.doubt) ||
    less.some(
      ({ paise }) =>
        best.offer.pricePaise !== null && paise >= best.offer.pricePaise,
    );
  return {
    clash,
    offer: {
      ...best.offer,
      ...((clash || gone) && { pricePaise: null, mrpPaise: null }),
      ...(gone && { inStock: false }),
      withOffers:
        gone || only(less.map((one) => one.paise)) === undefined
          ? null
          : (less[0] ?? null),
      sponsored: same.some((row) => row.offer.sponsored) ? true : null,
    } satisfies Offer,
  };
}

const NONE = /^(?:sorry[,.!]? )?no (?:results?|products?) found\b/i;

/** `state` is the page's `window.__INITIAL_STATE__`. */
export function readFlipkartSearch(
  doc: Document,
  url: URL,
  time: IsoTime,
  state?: unknown,
): FlipkartRead {
  const isCard = (node: Element) =>
    PID.test(node.getAttribute("data-id")?.toUpperCase() ?? "");
  const cards = [...doc.querySelectorAll("[data-id]")]
    .filter(isCard)
    .slice(0, MAX_ROWS);
  const onWindow = productsIn(state);
  const items = onWindow.length ? onWindow : productsIn(scriptState(doc));
  const stopped = gate(doc, url, cards.length + items.length > 0);
  if (stopped) return stopped;
  const asked = url.searchParams.get("q")?.trim();
  if (url.pathname !== "/search" || !asked)
    return { state: "changed", code: "notSearch" };
  // The page of a search without results has not been seen, and goods may follow
  // such words. They are never read as results, nor as "empty".
  if (cellsOf(doc.body, MAX_CELLS, isCard).some((cell) => NONE.test(cell)))
    return { state: "changed", code: "looksEmpty" };

  const rows = [
    ...items.map((item) => dataRow(item, url, time)),
    ...cards.map((node) => card(node, url, time)),
  ];
  const byPid = new Map<string, Row[]>();
  for (const row of rows) {
    if (!row) continue;
    const pid = row.offer.key.storeProductId;
    byPid.set(pid, [...(byPid.get(pid) ?? []), row]);
  }
  if (!byPid.size) return { state: "changed", code: "noCards" };
  const fits = fitter(asked);
  const offers: Offer[] = [];
  const flags: PageFlag[] = [];
  for (const [pid, same] of byPid) {
    const row = merge(same);
    if (!row) continue;
    if (!same.some(({ words }) => fits(words))) {
      flags.push({ code: "notProduct", detail: `${pid}: not what was asked` });
      continue;
    }
    offers.push(row.offer);
    if (row.clash)
      flags.push({ code: "priceAmbiguous", detail: `${pid}: two prices` });
  }
  const unread = rows.filter((row) => !row).length;
  if (unread)
    flags.push({ code: "missingProductId", detail: `${unread} cards unread` });
  if (!offers.length) return { state: "changed", code: "unrelated" };
  // No price anywhere is believable only when every row says it is gone.
  if (
    offers.every((row) => row.pricePaise === null) &&
    offers.some((row) => row.inStock !== false)
  )
    return { state: "changed", code: "noPrices" };
  return {
    state: "ok",
    at: time,
    data: { offers, flags, cardsSeen: byPid.size + unread },
  };
}

/** The ld+json objects that call themselves a product. */
function schemas(doc: Document): unknown[] {
  const found: unknown[] = [];
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  for (const script of [...scripts].slice(0, 20)) {
    const json = script.textContent ?? "";
    if (json.length > MAX_JSON) continue;
    try {
      const data: unknown = JSON.parse(json);
      for (const item of Array.isArray(data) ? list(data, 50) : [data])
        for (const node of [item, ...list(own(item, "@graph"), 50)])
          if (own(node, "@type") === "Product") found.push(node);
    } catch {
      // One broken block does not spoil the others.
    }
  }
  return found;
}

/** The first price drawn after the product's heading, with its MRP. */
function headPrice(doc: Document) {
  const cells: string[] = [];
  let node: Element | null = doc.querySelector("h1");
  for (; node && node !== doc.body; node = node.parentElement)
    for (let next = node.nextElementSibling; next; ) {
      cells.push(...cellsOf(next, MAX_CELLS - cells.length));
      next = next.nextElementSibling;
    }
  const i = cells.findIndex((cell) => amount(cell));
  if (i < 0) return;
  // The first amount with the pieces beside it. Other goods follow further down.
  const from = Math.max(0, i - 1);
  const alone =
    !BOUND_BEFORE.test(cells[i - 1] ?? "") &&
    !BOUND_AFTER.test(cells[i + 1] ?? "");
  return {
    price: alone ? amount(cells[i]) : null,
    mrp: null,
    ...pairIn(cells.slice(from, i + 3)),
    offered: OFFERED.test(cells.slice(from, i + 4).join(" ")),
  };
}

export function readFlipkartProduct(
  doc: Document,
  url: URL,
  time: IsoTime,
): FlipkartRead {
  const items = schemas(doc);
  const stopped = gate(doc, url, items.length > 0);
  if (stopped) return stopped;
  const pid = pidOf(url);
  if (!pid) return { state: "changed", code: "notProduct" };
  if (!items.length) return { state: "changed", code: "noProduct" };
  const mine = items.filter((item) => {
    const sku = own(item, "sku");
    return typeof sku === "string" && sku.toUpperCase() === pid;
  });
  if (!mine.length) return { state: "changed", code: "otherSku" };
  const [item] = mine;
  const title = cut(own(item, "name"));
  if (!title) return { state: "changed", code: "noTitle" };

  const sold = mine.flatMap((one) => {
    const offers = own(one, "offers");
    return Array.isArray(offers) ? list(offers, 50) : [offers];
  });
  const stock = only(
    sold.map((one) => {
      const said = own(one, "availability");
      return typeof said === "string"
        ? availabilityFromSchema(said)
        : undefined;
    }),
  );
  const stated = only(
    sold.map((one) => {
      const price = own(one, "price");
      if (own(one, "priceCurrency") !== "INR") return null;
      return typeof price === "string" ? amount(`₹${price}`) : paise(price);
    }),
  );
  // The data and the screen must name the same amount.
  const shown = headPrice(doc);
  const flags: PageFlag[] = [];
  let price: number | null = null;
  if (stock !== false) {
    if (!stated || !shown?.price) return { state: "changed", code: "noPrice" };
    if (stated === shown.price && !shown.offered) price = stated;
    else flags.push({ code: "priceAmbiguous", detail: `${pid}: two prices` });
  }
  const image = own(item, "image");
  const rated = own(item, "aggregateRating");
  const count = own(rated, "ratingCount") ?? own(rated, "reviewCount");
  const number = (value: unknown) =>
    typeof value === "string" && /^\d{1,12}(?:\.\d+)?$/.test(value)
      ? Number(value)
      : value;
  const data: PageRead = {
    offers: [
      offer(pid, "product", "jsonld", time, title, {
        brand: clean(deep(item, "brand", "name")),
        imageUrl: picture(Array.isArray(image) ? own(image, 0) : image),
        pricePaise: price,
        mrpPaise: price === null ? null : (shown?.mrp ?? null),
        inStock: stock ?? null,
        rating: rating(number(own(rated, "ratingValue")), number(count)),
      }),
    ],
    flags,
    cardsSeen: null,
  };
  return { state: "ok", at: time, data };
}
