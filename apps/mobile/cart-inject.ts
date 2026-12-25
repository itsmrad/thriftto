import {
  bigbasketCounter,
  bigbasketQuickCard,
  bigbasketUntimed,
  blinkitSearchCards,
  hostProvider,
  instamartSearchCards,
  isCounter,
  nowAddLabel,
  nowInBasket,
  nowSellingPrice,
  nowSizeText,
  packText,
  parseInr,
  parseUrl,
  productIdFromUrl,
  SAYS_NO,
} from "@thriftto/capture";
import { askingSheets, overlaid } from "./address-search";
import { bigbasketSpellings, ELSEWHERE } from "./bridge";
import { type Look, MAX_STEPS, safeNodes } from "./cart-diagnostic";
import {
  dialogs,
  fills,
  lookPast,
  pageLayers,
  pressable,
  unread,
} from "./cover";
import type { ListingMap } from "./listing";
import { lookAway, SURE_MS } from "./location-inject";
import {
  bigbasketListed,
  pageState,
  placeComes,
  secondList,
  watchLists,
} from "./page-state";
import { sensitivePath } from "./paths";
import { refuses, saying } from "./press";
import { parserFor } from "./store-parser";

type CartWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoCart?: unknown;
  __thrifttoConfirmed?: () => void;
  __thrifttoUntapped?: string;
};

/** shortcut: ADD and + controls are found by visible label text; unverified on every store until a phone test. */
const ADD =
  /^(?:add|add to cart|add to basket|add to bag|add item|add item to cart)$/i;
/** Words that mean several pieces: "Pack of 2", "x 2". */
const PIECES = /(?:\b(?:pack|combo|set)\s+of|\bx|×)\s*(?!1\b)[1-9]/i;
/** Words that name an amount, whether packText can tell the size from them or not. */
const AMOUNT =
  /\d\s*(?:ml|millilit(?:re|er)s?|l|ltrs?|lit(?:re|er)s?|g|gms?|grams?|kgs?|kilograms?|pcs?|pieces?|packs?|units?)\b/i;
const PLUS =
  /^(?:\+|increase(?: item)?(?: quantity)?|increment(?: quantity)?|add one(?: more)?|plus|add one item)$/i;
const MINUS =
  /^(?:[-−–]|decrease(?: quantity)?|decrement|remove(?: one| item| from cart)?|minus)$/i;
const CONTROLS = 'button,[role="button"]';
const SETTLE_MS = 8000;
const CONFIRM_MS = 6000;
/** A new quantity must stand still for this long. */
const HOLD_MS = 1500;
/** Instamart shows placeholders for up to a minute and more. The app gives the page 120 s, so a tap still has time. */
const SLOW_MS = 90_000;
/**
 * BigBasket's first cards may say hours. Its search page asks for them again about 5 s after its document, and has the
 * minutes 1.5 s later: our card is waited for until then, as in the search.
 */
const REFRESH_MS = 12_000;
/** As in the search: until the second list is there, or while the page says no time at all, it isn't finished. */
const UNTIMED_MS = 25_000;
/** BigBasket's products came up to 26 s after its page. The app gives these pages 120 s as well. */
const LATE_MS = 30_000;
/**
 * A store can draw "Add" first and hear later what its own basket holds. So our card must say the same for this long
 * before the press: its page has loaded, and this is time for another answer or two. A new amount or a new button
 * starts it again. Only time in which the page ran counts: a look after a pause counts for LOOK_MS at most, and after
 * STALL_MS without a look the page may hear old answers only now, so it starts again.
 */
const STEADY_MS = 2000;
const LOOK_MS = 500;
const LOOK_EVERY_MS = 250;
const STALL_MS = 1500;
/** A bar with a value says how far something is, such as free delivery, not that the page loads. */
const BUSY =
  '[role="progressbar"]:not([aria-valuenow]),[class*="skeleton" i],[class*="shimmer" i],[class*="spinner" i]';
const BASKET =
  '[data-testid="cart-bar"],[data-testid="cart-button"],a[href^="/cart"],a[href^="/viewcart"],a[href="/instamart/cart"],a[href^="/basket"]';
/** Zepto's products are waited for as long as in its search (settleMs). */
const ZEPTO_MS = 13_000;
const CARDS =
  '[data-testid="item-collection-card-full"],[data-testid="buttonpair-add"]';

const view = window as CartWindow;
const params = view.__thrifttoCart as
  | {
      productId: string;
      label?: string;
      pack: string;
      quantity: number;
      priceInr: string;
      searchOnly?: true;
    }
  | undefined;
const paise = (inr: string) => Math.round(Number(inr) * 100);
let added = 0;
const url = new URL(location.href);
/** BigBasket's page may write its search's address in another way meanwhile. It is still the same search. */
const spellings = bigbasketSpellings(url.href);
const sameAddress = () =>
  location.href === url.href || spellings.includes(location.href);
/** Opened like this, BigBasket's page asks for its cards once more and then draws them anew. */
const refetches =
  spellings.length > 0 && url.searchParams.get("sorted_on") === "relevance";
if (refetches) watchLists();
const blinkit =
  url.hostname === "blinkit.com" || url.hostname === "www.blinkit.com";
const originalDocument = document;
function active() {
  return (
    document === originalDocument &&
    sameAddress() &&
    !sensitivePath(location.href)
  );
}

function post(message: Record<string, unknown>, before = "") {
  view.ReactNativeWebView?.postMessage(
    before + JSON.stringify({ type: "thriftto-cart", ...message }),
  );
}
/** Goes only with an answer that ends the script before its first tap. The page can't know it earlier. */
const untapped = view.__thrifttoUntapped ?? "";
/** `tapped`: something was pressed that nobody confirmed, so the line isn't free to try again. */
const postAway = (tapped = false) =>
  post(
    {
      status: "failed",
      reason: tapped ? "not_confirmed" : "another_place",
      added,
    },
    ELSEWHERE,
  );

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until<T>(
  check: () => T | undefined,
  ms: number,
  paused = () => 0,
) {
  const started = Date.now();
  for (;;) {
    if (!active()) return;
    // Read the clock first, so the last check always sees the full wait.
    const now = Date.now();
    const value = check();
    if (value !== undefined || now - started - paused() >= ms) return value;
    await sleep(LOOK_EVERY_MS);
  }
}

function label(el: Element) {
  return (el.getAttribute("aria-label") || el.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * After our press in BigBasket's list: its advert for its app.
 * Seen 16 Dec 2026: the advert marks the whole page behind it as hidden, where the store's own count still stands.
 * Any other window on the page, also one behind the advert, may be about our press, so then nothing is read there.
 */
function appAdvert() {
  if (!params?.label || hostProvider(url) !== "bigbasket") return;
  const [first, second] = [
    ...document.querySelectorAll(`${dialogs},[role="alertdialog"]`),
  ].filter(onScreen);
  const text = first?.textContent ?? "";
  return !second &&
    /\bget the bigbasket app/i.test(text) &&
    /continue with web/i.test(text)
    ? first
    : undefined;
}

const all = (box: Element) => [box, ...box.querySelectorAll("*")];

/**
 * One empty box that dims the page counts as the advert's own. It isn't, if it lies in the page itself, or if the
 * advert or another box dims the page already: then something waits there that we can't read.
 */
function foreignVeil(advert: Element, button: Element) {
  const layers = pageLayers();
  const own = layers.find((layer) => layer.contains(advert)) ?? advert;
  const veils = layers.filter(
    (layer) =>
      !/\p{L}/u.test(layer.textContent ?? "") &&
      !layer.contains(advert) &&
      !advert.contains(layer),
  );
  return (
    veils.length > 1 ||
    veils.some((veil) => {
      if (
        all(own).some(fills) ||
        veil.textContent?.trim() ||
        all(veil).some(
          (el) => !el.matches("div,span") || el.hasAttribute("aria-label"),
        )
      )
        return true;
      let up: Element | null = veil;
      while (up && !up.contains(button)) up = up.parentElement;
      return !up?.contains(advert);
    })
  );
}

function visible(el: Element) {
  if (el.closest("[hidden]") || unread(el)) return false;
  const box = el.getBoundingClientRect();
  if (!box.width || !box.height) return false;
  const style = getComputedStyle(el);
  return (
    style.visibility !== "hidden" &&
    style.display !== "none" &&
    !(el as HTMLButtonElement).disabled &&
    el.getAttribute("aria-disabled") !== "true"
  );
}

/** Drawn for the eye, also when screen readers are told to skip it, as they are for most spinners. */
function onScreen(el: Element) {
  const box = el.getBoundingClientRect();
  if (!box.width || !box.height || el.closest("[hidden]")) return false;
  const { visibility, display } = getComputedStyle(el);
  if (visibility === "hidden" || display === "none") return false;
  for (let up: Element | null = el; up; up = up.parentElement)
    if (getComputedStyle(up).opacity === "0") return false;
  return true;
}

/** The cards of a product that is known by its name and size only. Different products can share both. */
function searchCards(id: string) {
  if (
    url.origin === "https://www.swiggy.com" &&
    url.pathname === "/instamart/search" &&
    location.href === url.href
  )
    return instamartSearchCards(document, id);
  if (
    url.origin !== "https://blinkit.com" ||
    !/^\/s\/?$/.test(url.pathname) ||
    location.href !== url.href
  )
    return [];
  return blinkitSearchCards(document, url, id);
}

const agreed = (card: { priceInr?: string | undefined }) =>
  card.priceInr !== undefined &&
  paise(card.priceInr) === paise(params?.priceInr ?? "");

/** Among several, only the price the user agreed to tells which one is meant. */
function searchCard(id: string) {
  const cards = searchCards(id);
  const [card, other] = cards.length > 1 ? cards.filter(agreed) : cards;
  return card?.priceInr && !other
    ? { element: card.element, priceInr: card.priceInr }
    : undefined;
}

/** Why none of several cards with the same name and size was the one. */
function unclear(id: string) {
  const cards = searchCards(id);
  if (cards.length < 2) return;
  const same = cards.filter(agreed).length;
  if (same)
    return same > 1
      ? { status: "failed", reason: "two_alike", added: 0 }
      : undefined;
  const [lowest] = cards
    .filter(({ element }) => !UNAVAILABLE.test(element.textContent ?? ""))
    .flatMap(({ priceInr }) => priceInr ?? [])
    .sort((a, b) => paise(a) - paise(b));
  return lowest && { status: "price_changed", added: 0, priceInr: lowest };
}

const IDS = ["data-product-id", "data-variant-id", "data-pvid"];
const PRODUCT = IDS.map((attr) => `[${attr}]`).join(",");

function matchingCards(id: string) {
  return [...document.querySelectorAll(PRODUCT)].filter((el) =>
    IDS.some((attr) => el.getAttribute(attr) === id),
  );
}

function productCard(id: string) {
  const rows = parserFor(url)?.(document, url).filter(
    (row) => row.productId === id,
  );
  const row = rows?.[0];
  if (
    !row ||
    rows?.length !== 1 ||
    !row.available ||
    productIdFromUrl(row.provider, url.href) !== id
  )
    return;
  const cards = matchingCards(id);
  if (
    !cards.length &&
    blinkit &&
    productIdFromUrl(
      "blinkit",
      document.querySelector('link[rel="canonical"]')?.getAttribute("href") ??
        "",
    ) === id
  ) {
    for (const node of document.querySelectorAll("div[data-pf]")) {
      if (
        node.childElementCount ||
        !/\binclusive of all taxes\b/i.test(label(node))
      )
        continue;
      const panel = node.parentElement?.parentElement?.parentElement;
      if (
        panel?.matches("div[data-pf]") &&
        !panel.closest('a,[role="button"],article')
      )
        cards.push(panel);
    }
  }
  const element = cards[0];
  if (
    !element ||
    cards.length !== 1 ||
    element.querySelector(`${PRODUCT},a[href],article,section,form`) ||
    element.parentElement?.closest(PRODUCT) ||
    IDS.some(
      (attr) => element.hasAttribute(attr) && element.getAttribute(attr) !== id,
    )
  )
    return;
  const fields = [...element.querySelectorAll("*")].filter(
    (el) => !el.childElementCount,
  );
  const prices = fields.filter((el) => el.textContent?.includes("₹"));
  const packs = fields.filter((el) => packText(el.textContent));
  const price = prices[0];
  const pack = packs[0];
  if (
    prices.length !== 1 ||
    !price ||
    !visible(price) ||
    paise(parseInr(price.textContent) ?? "") !== paise(row.priceInr) ||
    packs.length !== 1 ||
    !pack ||
    !visible(pack) ||
    packText(pack.textContent) !== row.pack ||
    row.pack !== params?.pack
  )
    return;
  return { element, priceInr: row.priceInr };
}

function cartControl() {
  const bars = [
    ...document.querySelectorAll(
      '[data-testid="cart-bar"],[data-testid="cart-button"],a[href="/cart"],a[href^="/viewcart?"],a[href="/instamart/cart"],[role="button"],button',
    ),
  ].filter(
    (el) =>
      /\b(?:view |my )?cart\b/i.test(label(el)) &&
      !ADD.test(label(el)) &&
      !MINUS.test(label(el)) &&
      !el.closest("form,article,[data-product-id],[data-pvid]") &&
      visible(el),
  );
  return bars.length === 1 ? bars[0] : undefined;
}

function cartBar() {
  const bar = cartControl();
  if (!bar) return;
  const text = /\b\d+\s+items?\b/i.test(label(bar))
    ? label(bar)
    : (bar.textContent ?? "");
  if (!/\b\d+\s+items?\b/i.test(text)) return;
  const amounts = text.match(/₹\s*[\d,.]+/g);
  const total = amounts?.length === 1 && parseInr(amounts[0]);
  if (total)
    return {
      count: Number(/\b(\d+)\s+items?\b/i.exec(text)?.[1]),
      total: paise(total),
    };
}

/** For the development log: what the looks after the press found, in our own words, and after how many ms that changed. */
const steps: [number, Look, Look][] = [];
let pressedAt = 0;
/** Why the last look read no quantity on our listing card, and that card, which may have been drawn anew. */
let lost: Look | undefined;
let lookedAt: Element | undefined;
function lose(word: Look): undefined {
  if (__DEV__) lost = word;
}
function note(card: Look, page: Look) {
  const last = steps[steps.length - 1];
  if (last?.[1] === card && last[2] === page) return;
  // The first ones and the newest are kept.
  if (steps.length === MAX_STEPS) steps.pop();
  steps.push([Date.now() - pressedAt, card, page]);
}

function trace(phase: "before" | "after", card: Element | undefined) {
  if (!active()) return;
  try {
    const nodes = (root: Element | undefined) => {
      if (!root?.isConnected) return [];
      const controls = [
        ...root.querySelectorAll(
          "button,input,[role=button],[role=spinbutton],[aria-valuenow],output,[aria-label]",
        ),
      ];
      const numbers = [...root.querySelectorAll("span,div")].filter(
        (el) =>
          !el.childElementCount &&
          /^\d{1,2}$/.test(el.textContent?.trim() ?? ""),
      );
      return safeNodes(
        [root, ...controls, ...numbers]
          .filter(visible)
          .slice(0, 8)
          .map((el) => [
            el.localName,
            el.getAttribute("role"),
            el.getAttribute("aria-label"),
            el.getAttribute("aria-valuenow") ??
              (el === root && root === card
                ? ""
                : (el.textContent ?? "").replace(/₹\s*[\d,.]+/g, "").trim()),
          ]),
      );
    };
    view.ReactNativeWebView?.postMessage(
      JSON.stringify({
        type: "thriftto-cart-trace",
        phase,
        card: nodes(card),
        bar: nodes(cartControl()),
        ...(phase === "after" ? { steps } : {}),
      }),
    );
  } catch {}
}

function traceTarget(id: string, phase: "before" | "after", element?: Element) {
  if (!active()) return;
  try {
    const cards = matchingCards(id);
    const current = element?.isConnected
      ? element
      : cards.length === 1
        ? cards[0]
        : undefined;
    if (current || cards.length || params?.searchOnly)
      return trace(phase, current);
    const provider = hostProvider(url);
    const canonical = document
      .querySelector('link[rel="canonical"]')
      ?.getAttribute("href");
    if (
      !provider ||
      !canonical ||
      productIdFromUrl(provider, canonical) !== id ||
      productIdFromUrl(provider, url.href) !== id
    )
      return trace(phase, undefined);
    const controls = [...document.querySelectorAll(CONTROLS)].filter(
      (el) =>
        !el.closest("a,form,article,[hidden]") &&
        visible(el) &&
        ADD.test(label(el)),
    );
    trace(
      phase,
      controls.length === 1
        ? (controls[0]?.parentElement ?? undefined)
        : undefined,
    );
  } catch {}
}

function stepperCount(node: Element) {
  if (!visible(node)) return;
  const value =
    (node.matches('[role="spinbutton"]')
      ? node.getAttribute("aria-valuenow")
      : undefined) ??
    /^(?:qty|quantity|items? in cart)\s*:?\s*(\d{1,2})$/i.exec(
      node.getAttribute("aria-label") ?? "",
    )?.[1] ??
    (!node.childElementCount ? node.textContent?.trim() : undefined);
  if (value && /^\d{1,2}$/.test(value)) return Number(value);
}

let selectedCard: HTMLElement | undefined;
/** The last look found our card ready, but without the store's quick mark. */
let unmarked = false;
/** The search's own sign, on the card itself. BigBasket's reader must not have a later time for the product, either. */
const markedQuick = (card: Element, id: string) =>
  hostProvider(url) === "jiomart"
    ? !!card.querySelector(".productCard__cardWrapper.quickDelivery")
    : bigbasketQuickCard(card) &&
      !!parserFor(url)?.(document, url).some(
        (row) => row.productId === id && row.quickService,
      );

/** How often a card says "Sponsored" in a line of its own, as Amazon Now's adverts do. */
const adverts = (card: Element) =>
  [card, ...card.querySelectorAll("*")]
    .flatMap((el) => [...el.childNodes])
    .filter(
      (node) =>
        node.nodeType === 3 &&
        /^\s*sponsored\s*$/i.test(node.textContent ?? ""),
    ).length;

/** `kept`: only a product that Amazon Now's basket already holds. */
function scopedListing(id: string, readback: boolean, kept = false) {
  unmarked = false;
  if (!params?.label) return;
  const provider = hostProvider(url);
  if (params.quantity !== 1 && provider !== "jiomart") return;
  let cards: HTMLElement[];
  if (provider === "bigbasket" && /^\/ps\/?$/.test(url.pathname)) {
    cards = [
      ...document.querySelectorAll<HTMLElement>('li,article,[role="listitem"]'),
    ].filter((card) => {
      const ids = new Set(
        [...card.querySelectorAll<HTMLAnchorElement>("a[href]")]
          .map((link) => {
            const href = parseUrl(link.getAttribute("href") ?? "", url);
            return (
              href?.origin === url.origin &&
              productIdFromUrl("bigbasket", href.href)
            );
          })
          .filter(Boolean),
      );
      return ids.size === 1 && ids.has(id);
    });
  } else if (provider === "jiomart" && url.pathname === "/products") {
    cards = [
      ...document.querySelectorAll<HTMLElement>(
        ".product-listing__searchResultGrid [data-product-slug]",
      ),
    ].filter((card) => {
      const slug = card.getAttribute("data-product-slug");
      return (
        slug &&
        /^[a-z0-9-]+$/.test(slug) &&
        productIdFromUrl("jiomart", `${url.origin}/product/${slug}`) === id
      );
    });
    // The same product can stand in the list for later days, too.
    const quick = cards.filter((card) => markedQuick(card, id));
    if (quick.length) cards = quick;
  } else if (
    provider === "amazon-now" &&
    url.pathname === "/tez/browse/search"
  ) {
    const all = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-csa-c-search-result-count] div[role="button"]',
      ),
    ];
    /** Our product's card without an Add, as it is once the basket holds it. */
    const counted = all.filter(
      (card) =>
        !card.querySelector(
          'button[data-csa-c-content-id^="AsinFaceout-AddToCart-"]',
        ) &&
        ((readback && card === selectedCard) ||
          card.querySelector(
            `button[data-csa-c-content-id^="AsinFaceout-"][data-csa-c-content-id$="-${id}"]`,
          )),
    );
    // Before the press nothing is added then, whatever stands on its other card: `kept` reads the number.
    if (counted.length && !readback && !kept) return;
    if (kept)
      cards = all.filter(
        (card) => nowInBasket(card, params?.label ?? "") === id,
      );
    else
      cards = counted.length
        ? counted
        : all.filter((card) =>
            card.querySelector(
              `button[data-csa-c-content-id="AsinFaceout-AddToCart-${id}"]`,
            ),
          );
  } else return;
  const element = cards[0];
  if (__DEV__) lookedAt = element;
  // Amazon Now shows a product as an advert beside its normal card, too.
  if (
    !element ||
    (cards.length > 1 &&
      (provider !== "amazon-now" ||
        cards.filter((card) => !adverts(card)).length > 1))
  )
    return lose(element ? "two_cards" : "no_card");
  const found = [];
  for (const card of cards) {
    const read = scopedCard(card, id, provider, readback, kept);
    if (!read) return;
    found.push(read);
  }
  const [first] = found;
  if (
    !first ||
    found.some(
      (card) =>
        card.count !== first.count ||
        paise(card.priceInr) !== paise(first.priceInr),
    )
  )
    return lose("two_cards");
  const chosen = found.find((card) => !adverts(card.element)) ?? first;
  if (!readback && !kept) selectedCard = chosen.element;
  return chosen;
}

function scopedCard(
  element: HTMLElement,
  id: string,
  provider: "bigbasket" | "jiomart" | "amazon-now",
  readback: boolean,
  kept: boolean,
) {
  if (!params?.label) return;
  if (!visible(element)) return lose("card_hidden");
  if (
    element.closest(
      "form,dialog,[role=dialog],[aria-modal=true],[aria-disabled=true]",
    ) ||
    element.querySelector(
      "form,dialog,[role=dialog],[aria-label='Sponsored' i],[aria-label='Ad' i]",
    )
  )
    return lose("card_in_sheet");
  const said = element.textContent ?? "";
  if (
    /advertisement|unavailable|sold out|out of stock|notify me|checkout|payment|buy now/i.test(
      said,
    ) ||
    (said.match(/sponsored/gi)?.length ?? 0) !==
      (provider === "amazon-now" ? adverts(element) : 0)
  )
    return lose("card_words");
  const fields = [...element.querySelectorAll<HTMLElement>("*")].filter(
    visible,
  );
  const text = (el: Element) =>
    (el.textContent ?? "").trim().replace(/\s+/g, " ");
  // BigBasket and JioMart number every flavour and pack: the id in the card's link is the product.
  // The name there can differ from the one we saved, by a space, the brand or the pack.
  if (
    provider === "amazon-now" &&
    !fields.some(
      (el) =>
        (!el.childElementCount && text(el) === params.label) ||
        (el.matches("img") && el.getAttribute("alt") === params.label),
    )
  )
    return;
  const listing =
    provider === "bigbasket"
      ? (
          globalThis as { __thrifttoListing?: ListingMap }
        ).__thrifttoListing?.get(id)
      : undefined;
  if (
    listing &&
    (listing.store !== provider ||
      listing.available === false ||
      listing.pack !== params.pack)
  )
    return lose("listing_differs");
  const title = params.label;
  const sizeText =
    provider === "amazon-now" ? nowSizeText(element, title) : text;
  const sizes = new Set(
    fields
      .filter((el) => !el.childElementCount)
      .map((el) => packText(sizeText(el)))
      .filter(Boolean),
  );
  // A size beside "Pack of 2" is one piece only, unless the name says the same. Leaves only: joined text can't be trusted.
  if (
    provider === "amazon-now" &&
    fields.some((el) => {
      const line = sizeText(el).trim().replace(/\s+/g, " ");
      return (
        !el.childElementCount &&
        PIECES.test(line) &&
        !packText(line) &&
        !title.toLowerCase().includes(line.toLowerCase())
      );
    })
  )
    return lose("pack_differs");
  // As the search does: a card that shows no size has it in its name, which can be the photo's text only.
  // Not while the card names another amount, or one we can't read: "Pack of 2" is not the one piece we saved.
  if (provider === "amazon-now" && !sizes.size) {
    const named = packText(title);
    if (
      named &&
      !fields.some((el) => {
        const line = sizeText(el);
        return (
          (PIECES.test(line) || AMOUNT.test(line)) && packText(line) !== named
        );
      })
    )
      sizes.add(named);
  }
  if (sizes.size ? sizes.size !== 1 || !sizes.has(params.pack) : !listing)
    return lose("pack_differs");
  const selling =
    provider === "amazon-now" ? nowSellingPrice(element) : undefined;
  const prices = fields.filter((el) => {
    if (provider === "jiomart" && !el.matches(".PriceContainer__currentPrice"))
      return false;
    if (provider === "amazon-now") return el === selling;
    if (
      provider === "bigbasket" &&
      (el.childElementCount || el.matches('[data-testid*="mrp" i]'))
    )
      return false;
    return (
      !el.closest("s,del,strike") &&
      !getComputedStyle(el).textDecorationLine?.includes("line-through") &&
      /^₹/.test(text(el)) &&
      !!parseInr(text(el))
    );
  });
  const priceInr =
    prices.length === 1 && prices[0] && parseInr(text(prices[0]));
  if (!priceInr || (listing && paise(listing.priceInr) !== paise(priceInr)))
    return lose(
      priceInr
        ? "price_differs"
        : prices.length > 1
          ? "two_prices"
          : "no_price",
    );
  const buttons = fields.filter((el) => el.matches("button"));
  if (kept) {
    const [button, more] = buttons;
    let box: Element | null | undefined = button;
    while (box && more && !box.contains(more)) box = box.parentElement;
    // The number between its two buttons: a price can be a bare number, too.
    const numbers = fields.flatMap((el) =>
      box?.contains(el) ? (stepperCount(el) ?? []) : [],
    );
    const [count] = numbers;
    return button && more && count && numbers.length === 1
      ? { element, button, count, priceInr, minus: undefined }
      : undefined;
  }
  const adds = buttons.filter((el) =>
    provider === "amazon-now"
      ? nowAddLabel(label(el), title)
      : ADD.test(label(el)) ||
        // Found, so that it can be told. It is never pressed.
        (asksSize(el) && ADD.test(label(el).replace(OPTIONS, ""))),
  );
  // Any button that asks for the size comes first, whatever stands beside it: no number and no Add there is surely ours.
  const sized = readback ? undefined : buttons.find(asksSize);
  const button = sized ?? adds[0];
  // What BigBasket's basket holds before our press is told, and nothing is pressed then.
  if (provider === "bigbasket" && !readback && !button) {
    const counter = bigbasketCounter(element, id);
    const number = fields.find((el) => el === counter);
    const count = number && stepperCount(number);
    if (count)
      return { element, button: number, count, priceInr, minus: undefined };
  }
  // At JioMart a piece that is there before our press is read as well, so that it can be told.
  if (!readback && (button || provider !== "jiomart")) {
    if (
      !button ||
      (!sized &&
        (adds.length !== 1 ||
          (provider === "amazon-now" && buttons.length !== 1) ||
          button.closest("a[href],[disabled],[aria-disabled=true]") ||
          (provider === "amazon-now" &&
            button.getAttribute("data-csa-c-content-id") !==
              `AsinFaceout-AddToCart-${id}`) ||
          buttons.some((el) => PLUS.test(label(el)) || MINUS.test(label(el)))))
    )
      return;
    if (provider !== "amazon-now" && !markedQuick(element, id)) {
      unmarked = true;
      return;
    }
    return { element, button, count: 0, priceInr, minus: undefined };
  }
  if (adds.length) return lose("add_there");
  if (__DEV__) {
    const counts = fields.map(stepperCount).filter((n) => n !== undefined);
    lose(
      counts.includes(1)
        ? "no_controls"
        : counts.length
          ? "other_number"
          : "no_number",
    );
  }
  // Our one piece leaves a 1; further ones, at JioMart, are pressed on the plus beside the number.
  // Before the press any number but 0 is what the basket holds already.
  for (const count of fields) {
    const number = stepperCount(count);
    if (!number || (readback && params.quantity === 1 && number !== 1))
      continue;
    let box = count.parentElement;
    for (
      let i = 0;
      box && element.contains(box) && i < 3;
      i++, box = box.parentElement
    ) {
      const controls = [...box.querySelectorAll("button")].filter(
        (el) => !el.contains(count),
      );
      const named =
        provider === "amazon-now" &&
        controls.some((el) => label(el) === `Remove one ${title} from cart`) &&
        controls.some((el) => label(el) === `Add one more ${title} to cart`);
      if (__DEV__ && controls.length === 2)
        lose(
          !controls.every(visible)
            ? "controls_off"
            : [...box.querySelectorAll("*")].filter(
                  (el) => stepperCount(el) !== undefined,
                ).length > 1
              ? "two_numbers"
              : controls.some(label)
                ? "controls_other"
                : "controls_unnamed",
        );
      if (
        controls.length === 2 &&
        controls.every(visible) &&
        [...box.querySelectorAll("*")].filter(
          (el) => stepperCount(el) !== undefined,
        ).length === 1 &&
        (named ||
          (controls.some((el) => MINUS.test(label(el))) &&
            controls.some((el) => PLUS.test(label(el)))))
      )
        return {
          element,
          button:
            (params.quantity !== 1 &&
              controls.find((el) => PLUS.test(label(el)))) ||
            count,
          count: number,
          priceInr,
          minus: undefined,
        };
    }
  }
}

/** At Zepto also by the words that its search goes by: it tells the two prices apart where no line may be computed. */
const struck = (el: Element) =>
  !!el.closest("del,s,strike") ||
  !!getComputedStyle(el).textDecorationLine?.includes("line-through") ||
  (hostProvider(url) === "zepto" &&
    /mrp|line-through/i.test(
      `${el.id} ${el.getAttribute("class")} ${el.getAttribute("style")}`,
    ));

/** A price to pay on a listing card: not struck out, and not what only Flipkart's "XtraSaver" offers it for. */
function payable(el: Element) {
  if (!el.textContent?.includes("₹") || struck(el)) return false;
  let box: Element | null = el;
  while (box && box.textContent?.trim() === el.textContent.trim())
    box = box.parentElement;
  return !/^₹[\d,.\s]+XtraSaver$/i.test(box?.textContent?.trim() ?? "");
}

/** Zepto shows in a badge what a product saves: "₹4", exactly the struck price less the one beside it, or "₹4 OFF". */
function withoutSaving(prices: HTMLElement[], old: HTMLElement[]) {
  const text = (el: Element) => el.textContent?.trim() ?? "";
  const left = prices.filter((el) => !/^₹\s*[\d,.]+\s*off$/i.test(text(el)));
  const pairs = left.flatMap((price) =>
    old
      .filter((el) => price.parentElement?.contains(el))
      .map((el) => ({ price, old: el })),
  );
  const [pair] = pairs;
  if (!pair || pairs.length !== 1) return left;
  const saving =
    paise(parseInr(text(pair.old)) ?? "") -
    paise(parseInr(text(pair.price)) ?? "");
  // The badge can stand beside the struck price instead: then the "saving" is the price the user agreed to, and the other isn't.
  const agreed = paise(params?.priceInr ?? "");
  if (saving === agreed && paise(parseInr(text(pair.price)) ?? "") !== agreed)
    return left;
  return left.filter(
    (el) => el === pair.price || paise(parseInr(text(el)) ?? "") !== saving,
  );
}

/**
 * The card of a Minutes link, which can hold only the name while pack, price and "Add" stand beside it: the link or the
 * box right round it, as in the search's reader, with a price and an "Add" or a counter. A bigger box can hold another
 * thing's "Add". With another link in it, or as the whole page, it is no card either.
 */
function minutesCard(link: HTMLElement) {
  for (
    let box: HTMLElement | null = link;
    box &&
    box !== document.body &&
    (box === link || box === link.parentElement) &&
    [...box.querySelectorAll("a[href]")].every((el) => el === link);
    box = box.parentElement
  ) {
    const fields = [...box.querySelectorAll("*")].filter(
      (el) => !el.childElementCount && visible(el),
    );
    if (
      fields.some(payable) &&
      fields.some((el) => ADD.test(label(el)) || stepperCount(el) !== undefined)
    )
      return box;
  }
}

const UNWANTED =
  /\b(ad|sponsored|advertisement|unavailable|sold out|out of stock|notify me|checkout|payment|buy now)\b/i;

/** Zepto's sign on a card that is an advert. */
const ADVERT = '[data-slot-id="SponsorTag"],img[alt="Ad icon.png" i]';

/**
 * Zepto shows a product twice, as an advert and as a normal card (seen 25 Dec 2026). Every card of it that shows a price
 * must be read and tell the same name, pack and price, else nothing is pressed. A counter on any of them is the
 * product's; several must agree, and count once.
 */
function listingTarget(id: string, readback: boolean) {
  const provider = hostProvider(url);
  if (
    !params?.label ||
    (params.quantity !== 1 && provider !== "zepto") ||
    (provider !== "zepto" && provider !== "flipkart-minutes") ||
    (url.pathname !== "/search" &&
      !(provider === "flipkart-minutes" && url.pathname === "/hyperlocal/pr"))
  )
    return;
  const links = [
    ...document.querySelectorAll<HTMLAnchorElement>("a[href]"),
  ].filter((link) => {
    const href = parseUrl(link.getAttribute("href") ?? "", url);
    return (
      href?.origin === url.origin &&
      productIdFromUrl(provider, href.href) === id
    );
  });
  if (links.length > 1 && provider !== "zepto") return;
  const found = [];
  for (const link of links) {
    const card = listingCard(link, provider);
    if (card) found.push({ ...card, advert: !!link.querySelector(ADVERT) });
    else if (
      links.length === 1 ||
      [...link.querySelectorAll("*")].some(
        (el) =>
          !el.childElementCount && el.textContent?.includes("₹") && visible(el),
      )
    )
      return;
  }
  const [first] = found;
  if (
    !first ||
    found.some((card) => paise(card.priceInr) !== paise(first.priceInr))
  )
    return;
  const counted = found.filter((card) => card.count);
  const count = counted[0]?.count ?? 0;
  if (
    counted.some((card) => card.count !== count) ||
    // Our one piece leaves a 1 and nothing else; further ones are pressed on the plus beside the number.
    // Before the press any number but 0 is what the basket holds already.
    (readback && (!count || (params.quantity === 1 && count !== 1)))
  )
    return;
  const cards = counted.length ? counted : found;
  return cards.find((card) => !card.advert) ?? cards[0];
}

function listingCard(
  link: HTMLAnchorElement,
  provider: "zepto" | "flipkart-minutes",
) {
  if (!params?.label) return;
  const card = provider === "zepto" ? link : minutesCard(link);
  if (
    !card ||
    card.closest(
      "form,dialog,[role=dialog],[aria-modal=true],[inert],[hidden],[aria-disabled=true]",
    ) ||
    [...card.querySelectorAll("a[href],form,article")].some(
      (el) => el !== link,
    ) ||
    (provider === "zepto" && !card.matches('[data-testid="product-card"]'))
  )
    return;
  const text = card.textContent ?? "";
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]+/gu, " ")
      .trim();
  const title = normalize(params.label);
  if (
    !title ||
    normalize(text).split(title).length !== 2 ||
    UNWANTED.test(text) ||
    // "AD" and "13% Off" are two words on the page and one in its text.
    (provider !== "zepto" &&
      [...card.querySelectorAll("*")].some((el) =>
        [...el.childNodes].some(
          (node) =>
            node.nodeType === 3 && UNWANTED.test(node.textContent ?? ""),
        ),
      )) ||
    card.querySelector('[aria-label="Sponsored" i],[aria-label="Ad" i]')
  )
    return;
  const fields = [...card.querySelectorAll<HTMLElement>("*")].filter(
    (el) => !el.childElementCount && visible(el),
  );
  const titles = fields.filter(
    (el) => normalize(el.textContent ?? "") === title,
  );
  if (!titles.length && provider === "zepto")
    titles.push(
      ...fields.filter(
        (el) =>
          el.matches("img[alt]") &&
          normalize(el.getAttribute("alt") ?? "") === title,
      ),
    );
  const packs = fields.filter((el) => packText(el.textContent));
  let prices = fields.filter(payable);
  if (provider === "zepto")
    prices = withoutSaving(
      prices,
      fields.filter((el) => el.textContent?.includes("₹") && struck(el)),
    );
  const price = prices[0];
  const priceInr = price && parseInr(price.textContent);
  const pack = packs[0];
  if (
    titles.length !== 1 ||
    packs.length !== 1 ||
    !pack ||
    packText(pack.textContent) !== params.pack ||
    prices.length !== 1 ||
    !priceInr ||
    !price
  )
    return;
  const adds = fields.filter((el) => ADD.test(label(el)));
  const counts = fields.filter((el) => stepperCount(el) !== undefined);
  const button = adds.length ? adds[0] : counts[0];
  if (!button || button.closest("[aria-disabled=true],[disabled]")) return;
  let element: HTMLElement | null = titles[0] ?? null;
  while (
    element &&
    card.contains(element) &&
    !(
      element.contains(price) &&
      element.contains(pack) &&
      element.contains(button)
    )
  )
    element = element.parentElement;
  if (!element || !card.contains(element)) return;
  if (adds.length) {
    if (
      adds.length !== 1 ||
      counts.length ||
      !button.matches(provider === "zepto" ? "button" : "div")
    )
      return;
    return { element, button, count: 0, priceInr, minus: undefined };
  }
  const count = stepperCount(button);
  if (counts.length !== 1 || !count) return;
  let group = button.parentElement;
  for (
    let depth = 0;
    group && depth < 3 && element.contains(group);
    depth++, group = group.parentElement
  ) {
    if (group.textContent?.trim() !== `${count}`) return;
    const icons = group.querySelectorAll("svg");
    const controls = [...group.querySelectorAll("button")];
    const plus = controls.find((el) => PLUS.test(label(el)));
    if (
      provider === "zepto"
        ? controls.length === 2 &&
          controls.every(visible) &&
          controls.some((el) => MINUS.test(label(el))) &&
          plus
        : group.children.length === 3 &&
          icons.length === 2 &&
          [...icons].every(visible)
    )
      return {
        element,
        button: params.quantity === 1 || !plus ? button : plus,
        count,
        priceInr,
        minus: undefined,
      };
  }
}

const itemCard = (id: string) =>
  params?.searchOnly ? searchCard(id) : productCard(id);
const UNAVAILABLE =
  /out of stock|sold out|unavailable|not available|notify me/i;

const NAMES = ["aria-label", "aria-labelledby", "title", "alt"];

/**
 * Blinkit's counter: one number between two buttons with pictures and no name (seen 25 Dec 2026). The plus is the one
 * right of the number, and only if the page's order and the screen say so. Anything else in the box: no counter.
 */
function pictureCounter(box: HTMLElement) {
  const parts = [...box.querySelectorAll<HTMLElement>("*")];
  const [number, another] = parts.filter(
    (el) => stepperCount(el) !== undefined,
  );
  const [minus, plus, extra] = parts.filter((el) =>
    el.matches(`${CONTROLS},a,input,select`),
  );
  const count = number && stepperCount(number);
  if (!count || another || !minus || !plus || extra) return;
  if (
    label(box) !== `${count}` ||
    ![minus, plus].every(
      (el) =>
        el.matches("button") &&
        visible(el) &&
        !el.textContent?.trim() &&
        ![el, ...el.querySelectorAll("*")].some((part) =>
          NAMES.some((name) => part.getAttribute(name)?.trim()),
        ),
    ) ||
    parts.indexOf(minus) > parts.indexOf(number) ||
    parts.indexOf(plus) < parts.indexOf(number)
  )
    return;
  const [left, middle, right] = [minus, number, plus].map((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return { left, top, right: left + width, bottom: top + height };
  });
  if (!left || !middle || !right) return;
  const x = (middle.left + middle.right) / 2;
  const y = (middle.top + middle.bottom) / 2;
  const beside = [left, right].every(
    ({ top, bottom }) => top < y && y < bottom,
  );
  return beside && left.right <= x && x <= right.left
    ? { plus, count }
    : undefined;
}

function target(id: string, readback = false) {
  if (!active()) return;
  if (params?.label && !params.searchOnly)
    return listingTarget(id, readback) ?? scopedListing(id, readback);
  const card = itemCard(id);
  if (!card) return;
  const { element, priceInr } = card;
  const text = element.textContent ?? "";
  if (UNAVAILABLE.test(text) || /sponsored|\bmrp\b/i.test(text)) return;
  const buttons = [...element.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (el) => ADD.test(label(el)) || PLUS.test(label(el)),
  );
  const minusOnly = readback && !buttons.length;
  if (minusOnly)
    buttons.push(
      ...[...element.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) =>
        MINUS.test(label(el)),
      ),
    );
  // One piece needs no plus: it is only read back, below.
  if (blinkit && !buttons.length && (params?.quantity ?? 1) > 1) {
    const [box, other] =
      element.querySelectorAll<HTMLElement>('div[role="button"]');
    const counter =
      box && !other && visible(box) ? pictureCounter(box) : undefined;
    if (counter) {
      const { plus, count } = counter;
      return { element, button: plus, count, priceInr, minus: undefined };
    }
  }
  if (blinkit && readback && !buttons.length) {
    const steppers =
      element.querySelectorAll<HTMLElement>('div[role="button"]');
    const box = steppers[0];
    if (!box || steppers.length !== 1 || !visible(box)) return;
    const icons = box.querySelectorAll("button");
    const count = Number(label(box));
    if (
      icons.length === 2 &&
      [...icons].every((icon) => visible(icon) && !label(icon)) &&
      /^[1-9]\d?$/.test(label(box)) &&
      [...box.querySelectorAll("*")].filter((el) => stepperCount(el) === count)
        .length === 1
    )
      return { element, button: box, count, priceInr, minus: undefined };
    return;
  }
  const button = buttons[0];
  if (
    buttons.length !== 1 ||
    !button ||
    !visible(button) ||
    button.closest(
      "a[href], [hidden], [aria-hidden=true], [inert], [aria-disabled=true]",
    )
  )
    return;
  let box = button.parentElement;
  for (
    let depth = 0;
    box && depth < 4 && element.contains(box);
    depth++, box = box.parentElement
  ) {
    const counts = [...box.querySelectorAll("*")]
      .map(stepperCount)
      .filter((count) => count !== undefined);
    if (ADD.test(label(button))) {
      if (
        !counts.length &&
        (params?.searchOnly || box === element || box.parentElement === element)
      )
        return { element, button, count: 0, priceInr, minus: undefined };
      return;
    }
    if (!counts.length) continue;
    const count = counts[0] ?? 0;
    const minus = [...box.querySelectorAll<HTMLElement>(CONTROLS)].filter(
      (el) =>
        MINUS.test(label(el)) &&
        visible(el) &&
        !el.closest("a[href],[aria-disabled=true]"),
    );
    if (
      counts.length !== 1 ||
      count < 1 ||
      count > 99 ||
      minus.length > 1 ||
      (depth > 0 && minus.length !== 1)
    )
      return;
    return { element, button, count, priceInr, minus: minus[0] };
  }
}

/**
 * A product that the store's basket already holds, on the cards that the search reads as such: Amazon Now's and
 * Blinkit's with pictures for signs. Asked only before the first press, and only for the number: no button here is pressed.
 */
function alreadyThere(id: string) {
  if (!active()) return;
  if (hostProvider(url) === "amazon-now")
    return params?.label ? scopedListing(id, false, true) : undefined;
  const card = blinkit ? itemCard(id) : undefined;
  const text = card?.element.textContent ?? "";
  if (!card || SAYS_NO.test(text) || /sponsored|\bmrp\b/i.test(text)) return;
  const [counter, other] = [
    ...card.element.querySelectorAll<HTMLElement>("*"),
  ].filter((el) => visible(el) && isCounter(el));
  const count = Number(counter?.children[1]?.textContent);
  // A number to choose beside an Add is not in the basket yet.
  const add = [...card.element.querySelectorAll(CONTROLS)].some(
    (el) => ADD.test(label(el)) && !counter?.contains(el),
  );
  return counter && count && !other && !add
    ? { ...card, button: counter, count, minus: undefined }
    : undefined;
}

const MESSAGES =
  '[role="alert"],[role="status"],[aria-live],[role="dialog"],[aria-modal="true"],dialog[open],[data-testid*="sheet" i],[class*="toast" i],[class*="snackbar" i]';

/** The visible elements with text of their own, in the store's messages and in the card. */
function notices(card: Element) {
  const messages = [...document.querySelectorAll<HTMLElement>(MESSAGES)].filter(
    visible,
  );
  if (card.isConnected) messages.push(card as HTMLElement);
  return messages
    .flatMap((root) => [root, ...root.querySelectorAll("*")])
    .filter(
      (el) =>
        [...el.childNodes].some(
          (node) => node.nodeType === 3 && node.textContent?.trim(),
        ) && visible(el),
    );
}

/** "couldn't", "couldn’t", "couldnt" and "could not" all read as "could not". */
const words = (els: readonly Element[]) =>
  els
    .map((el) => el.textContent)
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(
      /\b(can|could|did|do|does|was|were|is|are|has|have)(?:n?['’‘ʼ`´]?t| ?not)\b/gi,
      "$1 not",
    )
    .trim();

/** Whole messages that refuse the tapped item. Any other word may be about another item or an add that worked. */
const REFUSALS = [
  [
    "not_deliverable",
    /^(?:sorry, )?(?:(?:(?:this (?:item|product) is )?not (?:deliverable|serviceable|available)|(?:this (?:item|product) can not be|we (?:can|do) not) deliver(?:ed)?(?: this (?:item|product))?)(?: here| (?:to|at|in|for) (?:this|your|the selected) (?:address|location|area|pin ?code)))[.!]?$/i,
  ],
  [
    "quantity_limit",
    /^(?:sorry, )?(?:maximum quantity|(?:maximum )?quantity limit)(?: is| has been)? (?:reached|exceeded)(?: for this (?:item|product))?[.!]?$/i,
  ],
] as const;

/** Why the store refused this item, if every new message says just that. Each message is judged whole and alone. */
function refusal(fresh: readonly Element[], card: Element) {
  const reasons = fresh.map((el) => {
    const inside = card.contains(el);
    let message = el;
    if (!inside)
      for (
        let outer = el.closest(MESSAGES);
        outer;
        outer = outer.parentElement?.closest(MESSAGES) ?? null
      )
        message = outer;
    const text = words([message]);
    const reason = REFUSALS.find(([, whole]) => whole.test(text))?.[0];
    // The card's own count and buttons change too, and say nothing about a refusal.
    return reason ?? (inside ? undefined : ("not_confirmed" as const));
  });
  const [reason, other] = new Set(reasons.filter((known) => known));
  return other ? undefined : reason;
}

function rejection(lines: readonly Element[], card: Element) {
  const text = words(lines);
  if (
    /\b(?:not deliverable|not serviceable|(?:can|do|does) not (?:be )?deliver(?:ed)?|not available (?:at|in|for) (?:this|your|the selected) (?:address|location|area|pincode))\b/i.test(
      text,
    ) ||
    /\b(?:maximum quantity|quantity limit|limit reached|maximum allowed|only \d+ (?:units?|items?) (?:allowed|per order))\b/i.test(
      text,
    )
  )
    return "not_confirmed";
  if (
    pageState(0) === "location" ||
    /\b(?:select|set|choose|enter|add|confirm) (?:a |your )?(?:delivery )?(?:address|location|pin ?code)\b/i.test(
      text,
    )
  )
    return "location";
  if (
    /\b(?:(?:not|unable to) (?:be |been )?(?:add|update)(?:e?d)?|failed|error (?:adding|updating)|try again|went wrong)\b/i.test(
      text,
    ) ||
    // Another product in a message or suggestion can be sold out, so only this item's card counts.
    /\b(?:sold out|out of stock)\b/i.test(
      words(lines.filter((el) => card.contains(el))),
    )
  )
    return "not_confirmed";
}

/** A tap reaches the buttons around a control, too. Not read: the card, which may be one and names the product and its offers. */
function refused(control: HTMLElement, card: Element) {
  let el: Element | null = control;
  do {
    if (
      (el === control || (blinkit && el.matches(CONTROLS))) &&
      refuses.test(saying(el, params?.label))
    )
      return true;
    el = el.parentElement;
  } while (el && el !== card);
  return false;
}

/** The links and buttons to the store's basket that are there for the user. */
const baskets = () =>
  [cartControl(), ...document.querySelectorAll(BASKET)].filter(
    (el): el is Element => !!el && onScreen(el) && !unread(el),
  );

/**
 * The page shows how many things its basket holds: "2 items", also with the basket's name and total, or a number with
 * nothing but the basket's name beside it. So no price, minutes, offer ("Add 2 items more") or other badge. A 0 may stand there before it knows. Flipkart's and Amazon's pages also link to
 * their ordinary cart, which says nothing about ours, and we know no control of their quick basket.
 */
const basketKnown = () =>
  !["flipkart-minutes", "amazon-now"].includes(hostProvider(url) ?? "") &&
  baskets().some(
    (el) =>
      ![...el.querySelectorAll("*")].some(
        (part) => /\d/.test(part.textContent ?? "") && !visible(part),
      ) &&
      [label(el), el.textContent?.trim() ?? ""].some((text) =>
        /^(?:(?:view |my )?(?:cart|basket)[\s,:·•|(]*)?[1-9]\d?(?:\)?(?:\s*(?:cart|basket))?|\s*items?\)?(?:[\s,·•|]*(?:(?:in |view |my |your )*(?:cart|basket)|₹\s*[\d,.]+))*)$/i.test(
          text,
        ),
      ),
  );

/** JioMart's "ADD / 2 options": it opens a window with the sizes and adds nothing by itself. */
const OPTIONS = /\s*\d+\s*options?\b/i;
const asksSize = (button: Element) =>
  hostProvider(url) === "jiomart" &&
  (button.matches('[class*="addButtonWithOptions"]') ||
    OPTIONS.test(`${label(button)} ${button.textContent}`));
/** The parts of that window. It says nowhere that it is a dialog, and one may stand off screen all the time. */
const sizeWindows = () =>
  hostProvider(url) === "jiomart"
    ? [...document.querySelectorAll(".ProductOptionsDialog__visible")].filter(
        visible,
      ).length
    : 0;

/**
 * Taps once and decides whether the store took it. Every confirmed quantity comes from here.
 * Stores draw a new quantity before their server accepts it and may take it back, so it must hold.
 * A refusal or rejection wins at once, and unclear evidence is never confirmed.
 */
async function tap(
  id: string,
  control: HTMLElement,
  card: Element,
  from: number,
  readback: boolean,
) {
  const minutes = params?.label && url.hostname === "www.flipkart.com";
  const price = paise(params?.priceInr ?? "");
  const bar = cartBar();
  /** How many of this item the store's cart bar gained, when its total agrees. */
  const gained = () => {
    const now = bar && cartBar();
    return now && now.total - bar.total === (now.count - bar.count) * price
      ? now.count - bar.count
      : undefined;
  };
  // Without that sign a page may still hear of its basket: its first unit is watched for as long as we can.
  const known = from > 0 || basketKnown();
  const old = new Map(notices(card).map((el) => [el, el.textContent]));
  const asking = askingSheets().length;
  const windows = sizeWindows();
  control.click();
  const start = Date.now();
  if (__DEV__) {
    steps.length = 0;
    pressedAt = start;
  }
  let seen: string | undefined;
  let since = start;
  let drawn = false;
  let messaged = false;
  let looked = start;
  let paused = 0;
  return until(
    () => {
      // As before the press: a pause is no time in which the page ran, and it may hear old answers only now.
      const gap = Date.now() - looked;
      looked += gap;
      if (gap > STALL_MS) {
        paused += gap - LOOK_MS;
        seen = undefined;
      }
      const advert = appAdvert();
      // From here on the page behind it is judged as without it: what lies over it stops us there, too.
      lookPast(advert);
      const page = pageState(0);
      if (page === "blocked" || page === "captcha") {
        if (__DEV__) note("unread", page);
        return { page };
      }
      // What a page confirms while it shows another place may be for that place's basket.
      const away = lookAway();
      if (__DEV__ && away !== undefined) note("unread", "away");
      if (away !== undefined)
        return away >= SURE_MS ? { away: true as const } : undefined;
      // Whether the press added something as well isn't known.
      if (sizeWindows() > windows) {
        if (__DEV__) note("unread", "sheet");
        return { reason: "not_confirmed" as const };
      }
      const lines = notices(card);
      const fresh = lines.filter((el) => old.get(el) !== el.textContent);
      const reason = rejection(minutes ? lines : fresh, card);
      if (__DEV__ && reason) note("unread", "message");
      if (reason)
        return {
          reason:
            reason === "location" && minutes
              ? reason
              : (refusal(fresh, card) ?? ("not_confirmed" as const)),
        };
      // A sheet that our tap opened wants something first, however little of the page it covers.
      if (askingSheets().length > asking) {
        if (__DEV__) note("unread", "sheet");
        return { reason: "not_confirmed" as const };
      }
      // A message in words we don't know may still be a rejection, so the quantity must outlast the full wait.
      messaged ||= fresh.some((el) => !card.contains(el));
      if (__DEV__) lost = undefined;
      const next = target(id, readback);
      const changed =
        next && (next.count !== from || paise(next.priceInr) !== price);
      drawn ||= !!changed;
      // With no control left to read, only the cart bar can tell. A stepper seen earlier makes that unclear.
      const removed =
        !next &&
        !drawn &&
        !params?.label &&
        readback &&
        !control.isConnected &&
        // A sold-out card has no control either, and its cart total may be out of date.
        ![card, itemCard(id)?.element].some((el) =>
          UNAVAILABLE.test(el?.textContent ?? ""),
        ) &&
        gained() === 1;
      const hindered: Look | undefined =
        page !== "ok"
          ? page
          : advert && foreignVeil(advert, next?.button ?? control)
            ? "covered"
            : next && overlaid(next.button)
              ? "overlaid"
              : // Until its basket has loaded again, the page doesn't know what the card shows.
                basketUnknown(next?.button ?? control)
                ? "loading"
                : undefined;
      if (__DEV__)
        note(
          !next
            ? (lost ?? "unread")
            : paise(next.priceInr) !== price
              ? "price_differs"
              : changed
                ? "counted"
                : "same",
          hindered ?? (advert ? "advert" : "ok"),
        );
      const evidence = hindered
        ? undefined
        : changed && paise(next.priceInr) === price
          ? `${next.count}`
          : removed
            ? "bar"
            : undefined;
      if (evidence !== seen) {
        seen = evidence;
        since = Date.now();
      }
      const age = Date.now() - start - paused;
      if (!evidence || Date.now() - since < HOLD_MS) return;
      if (removed) return age >= CONFIRM_MS ? { count: from + 1 } : undefined;
      if (next && age >= (messaged || !known ? CONFIRM_MS : 2500))
        return { ...next, gained: gained() };
      // A quantity that was away for a moment, or came with a sign, and is there in time, still gets its 1.5 s.
    },
    CONFIRM_MS + 2 * HOLD_MS,
    () => paused,
  );
}

/** Asked right before every tap: a check or another place may have come since the last look. */
async function mayTap() {
  for (const start = Date.now(); ; ) {
    if (!active()) return false;
    const page = pageState(0);
    // Under a sheet nothing is pressed either: the caller looks for that itself.
    if (page !== "ok" && page !== "covered") {
      post({ status: "attention", page, added });
      return false;
    }
    const away = lookAway();
    if (away === undefined) return true;
    if (away >= SURE_MS) {
      postAway();
      return false;
    }
    // Another place was there for a moment, and no header since.
    if (Date.now() - start >= SETTLE_MS) {
      post({ status: "failed", reason: "not_confirmed", added });
      return false;
    }
    await sleep(250);
  }
}

/**
 * The page itself says that it still loads: it is busy around our button or its basket, or a sign stands in one of them.
 * A picture that loads says nothing, and a sign with a number in it is a counter. A 0 may only fill the sign.
 */
const basketUnknown = (button: Element) =>
  [button, ...baskets()].some(
    (el) =>
      el.closest('[aria-busy="true"]') ||
      [el, ...el.querySelectorAll("*")].some(
        (part) =>
          onScreen(part) &&
          (part.matches('[aria-busy="true"]') ||
            (part.matches(BUSY) && !/[1-9]/.test(part.textContent ?? ""))),
      ),
  );

/** Whether products stand in BigBasket's or JioMart's list, ours or others. */
const listed = () =>
  [
    ...document.querySelectorAll(
      'li,article,[role="listitem"],[data-product-slug]',
    ),
  ].some(
    (card) =>
      card.textContent?.includes("₹") &&
      (card.hasAttribute("data-product-slug") ||
        card.querySelector('a[href*="/pd/"]')),
  );

async function run(id: string, quantity: number, expected: string) {
  const slow = url.origin === "https://www.swiggy.com";
  /** The app opens these pages for up to 120 s, also a product's own page. */
  const patient = ["bigbasket", "jiomart"].includes(hostProvider(url) ?? "");
  const late = !!params?.label && patient;
  const zepto = !!params?.label && hostProvider(url) === "zepto";
  const limit = slow ? SLOW_MS : late ? LATE_MS : zepto ? ZEPTO_MS : SETTLE_MS;
  const bigbasket = late && hostProvider(url) === "bigbasket";
  const usual = limit + STEADY_MS + 500;
  // A slow device: BigBasket's time counts from the first products.
  const whole = bigbasket ? usual + UNTIMED_MS : usual;
  const open = typeof performance === "object" ? performance.now() : 0;
  // A page whose load ended within the app's own limit (timeoutMs in cart.ts) gets the 120 s anew, a later one doesn't.
  // There no first press comes later than 100 s after the page's opening, and 9 s earlier for each further piece, so
  // that the store's answers still get their time. 2 s: the app's clock starts a little earlier.
  const patience =
    patient && open > Math.max(30_000, 24_000 + 6000 * quantity) - 2000
      ? Math.min(whole, 109_000 - 9000 * quantity - open)
      : whole;
  const began = Date.now();
  let drawn: number | undefined;
  /** BigBasket's page isn't finished: its first products stand there, and it may still draw them anew. */
  const untimed = () =>
    bigbasket &&
    drawn !== undefined &&
    Date.now() - drawn < UNTIMED_MS &&
    ((refetches && !secondList(LOOK_EVERY_MS)) || bigbasketUntimed(document));
  /** Our card's "Add" and price, for how long they stand there, and when we last looked. */
  let held:
    | { button: Element; priceInr: string; ms: number; last: number }
    | undefined;
  /** The last look found our card, but not yet for long enough or not yet with its basket. */
  let unsettled = false;
  const ready = await until(
    () => {
      const page = pageState(0);
      // No price is read, and so none is told, while the header shows another place.
      const away = page === "ok" ? lookAway() : undefined;
      if (placeComes(page, away !== undefined && late && !listed())) {
        held = undefined;
        return;
      }
      if (page !== "ok" && page !== "covered") return "blocked";
      if (away !== undefined && away >= SURE_MS) return "away";
      const found =
        away === undefined ? (target(id) ?? alreadyThere(id)) : undefined;
      // A sheet over the page may still close.
      unsettled = page === "ok" && !!found && pressable(found.button);
      if (!unsettled || !found || basketUnknown(found.button)) held = undefined;
      else {
        if (found.count) return found;
        // Without the second list the first one counts, as late as a card in hours is given up.
        // Its first list has a store of its own, so a card is pressed only once the second one is there.
        if (refetches && !bigbasketListed()) {
          drawn ??= Date.now();
          if (Date.now() - drawn < REFRESH_MS) {
            held = undefined;
            return;
          }
        }
        const { button, priceInr } = found;
        const last = Date.now();
        const gap = held ? last - held.last : 0;
        const same =
          held?.button === button &&
          held.priceInr === priceInr &&
          gap <= STALL_MS;
        const ms = held && same ? held.ms + Math.min(gap, LOOK_MS) : 0;
        held = { button, priceInr, ms, last };
        return ms >= STEADY_MS ? found : undefined;
      }
      // Products stand there: ours gets the usual time from then on.
      const cards = slow ? CARDS : zepto && '[data-testid="product-card"]';
      if (cards ? document.querySelector(cards) : late && listed())
        drawn ??= Date.now();
      return (Date.now() - began >= limit &&
        !(bigbasket && drawn !== undefined)) ||
        (drawn !== undefined &&
          Date.now() - drawn >=
            (unmarked && hostProvider(url) === "bigbasket"
              ? REFRESH_MS
              : refetches && unsettled
                ? REFRESH_MS + SETTLE_MS
                : SETTLE_MS) &&
          // Reads the whole page, so only once the time is over.
          !untimed())
        ? "missing"
        : undefined;
    },
    // A card that comes just before the limit still gets its time, and looking takes some too. At Instamart ten taps must follow within the app's 120 s.
    slow ? limit : patience,
  );
  if (!active()) return;
  const page = pageState(0);
  if (page !== "ok" && page !== "covered")
    return post({ status: "attention", page, added: 0 });
  if (ready === "away") return postAway();
  if (!ready || typeof ready === "string" || page === "covered") {
    if (__DEV__) traceTarget(id, "before");
    return post(
      (params?.searchOnly &&
        page === "ok" &&
        lookAway() === undefined &&
        unclear(id)) || {
        status: "failed",
        // Cut short, it says nothing about quick delivery yet.
        reason:
          patient && !ready
            ? "too_slow"
            : unmarked
              ? "not_quick"
              : unsettled
                ? "too_slow"
                : "price_unreadable",
        added: 0,
      },
      untapped,
    );
  }
  if (__DEV__) traceTarget(id, "before", ready.element);
  const seen = ready.priceInr;
  if (ready.count !== 0)
    // With several sizes on the card, its number may count another one than ours.
    return [...ready.element.querySelectorAll("*")].some(asksSize)
      ? post({ status: "failed", reason: "pick_size", added: 0 }, untapped)
      : post({
          status: "failed",
          reason: "not_confirmed",
          added: 0,
          observed: ready.count,
        });
  if (paise(seen) !== paise(expected))
    return post(
      { status: "price_changed", added: 0, priceInr: seen },
      untapped,
    );
  let before = ready.count;
  while (added < quantity) {
    if (!(await mayTap())) return;
    const current = target(id);
    // Changed since the look above, and nothing was pressed yet.
    if (late && !added && unmarked)
      return post({ status: "failed", reason: "not_quick", added }, untapped);
    if (current && asksSize(current.button))
      return added
        ? post({ status: "failed", reason: "not_confirmed", added })
        : post({ status: "failed", reason: "pick_size", added }, untapped);
    if (late && !added && current && paise(current.priceInr) !== paise(seen))
      return post(
        { status: "price_changed", added, priceInr: current.priceInr },
        untapped,
      );
    if (
      pageState(0) !== "ok" ||
      !current ||
      !pressable(current.button) ||
      // The product's own name may say "order" or "buy".
      refused(current.button, current.element) ||
      current.count !== before ||
      paise(current.priceInr) !== paise(expected)
    )
      return post({ status: "failed", reason: "not_confirmed", added });
    if (!active()) return;
    if (__DEV__ && added > 0) traceTarget(id, "before", current.element);
    const result = await tap(
      id,
      current.button,
      current.element,
      before,
      before + 1 === quantity,
    );
    if (__DEV__) {
      if (!result) note(steps[steps.length - 1]?.[1] ?? "unread", "time");
      traceTarget(
        id,
        "after",
        result && "element" in result
          ? result.element
          : current.element.isConnected
            ? current.element
            : lookedAt,
      );
    }
    // More than ours on the card is told and never taken out again: the store's basket may have held it before.
    if (!active()) return;
    if (result && "away" in result) return postAway(true);
    if (result && "page" in result)
      return post({ status: "attention", page: result.page, added });
    if (result && "reason" in result)
      return post(
        result.reason === "location"
          ? { status: "attention", page: "location", added }
          : { status: "failed", reason: result.reason, added },
      );
    if (result?.count !== before + 1)
      return post({
        status: "failed",
        reason: "not_confirmed",
        added,
        observed: result?.count,
      });
    // The basket's own bar gained more of it than the card shows.
    if ("gained" in result && (result.gained ?? 0) > 1)
      return post({ status: "failed", reason: "not_confirmed", added });
    before = result.count;
    added += 1;
    if (added < quantity) post({ status: "progress", added, priceInr: seen });
  }
  if (!active()) return;
  if (view.__thrifttoConfirmed) view.__thrifttoConfirmed();
  else post({ status: "added", added, priceInr: seen });
}

if (
  !sensitivePath(location.href) &&
  params &&
  /^[\w-]{1,64}$/.test(params.productId) &&
  (params.searchOnly === true) === params.productId.startsWith("search-") &&
  Number.isInteger(params.quantity) &&
  params.quantity > 0 &&
  params.quantity <= 10 &&
  /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(params.priceInr)
) {
  const start = () =>
    void run(params.productId, params.quantity, params.priceInr).catch(() =>
      post({ status: "failed", reason: "not_confirmed", added }),
    );
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
}
