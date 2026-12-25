import { interruption, wording } from "./address-search";
import { covers, dialogs, measurable, shown, visible } from "./cover";
import { capturePath } from "./paths";
import { stopWords } from "./stop-words";

/** "covered" stays inside the page: the app hears that the store couldn't be checked. */
export type Page =
  "ok" | "login" | "location" | "captcha" | "blocked" | "covered";

const shoppingWall =
  /\b(?:log|sign)[- ]?in (?:or (?:sign|log)[- ]?(?:up|in) )?to continue shopping\b/i;
/**
 * The words that Instamart's search shows a guest in place of products (seen 23 Dec 2026). Elsewhere, and in a
 * header, a cart or a bar, the same words are only an offer. Ask only where no product was found by the last look.
 */
export function instamartWall() {
  if (location.pathname !== "/instamart/search") return false;
  // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden words.
  const text = (el: HTMLElement) => el.innerText ?? el.textContent ?? "";
  if (/no results|nothing found/i.test(text(document.body))) return false;
  const holds = shown("body *").filter((el) => shoppingWall.test(text(el)));
  return holds.some((el) => {
    // The innermost box with all of the words.
    if (holds.some((other) => other !== el && el.contains(other))) return false;
    if (
      el.closest(`header,nav,footer,aside,[data-testid*="cart" i],${dialogs}`)
    )
      return false;
    if (el.checkVisibility?.({ opacityProperty: true }) === false) return false;
    for (let up: Element | null = el; up; up = up.parentElement)
      if (
        typeof getComputedStyle === "function" &&
        /fixed|sticky/.test(getComputedStyle(up).position) &&
        !covers(up)
      )
        return false;
    return true;
  });
}

export const addressPrompt =
  /(?:select|enter|detect|choose|set|add) (?:your )?(?:delivery )?(?:location|address|pincode)/i;

const jiomart = () => /(^|\.)jiomart\.com$/.test(location.hostname);

/**
 * JioMart's own question for a place (its words were seen 23 Dec 2026). Behind it stand products of a place that
 * JioMart chose by itself, so they say nothing about the user's. A closed one may wait beside the screen.
 */
function jiomartAsks() {
  if (!jiomart()) return false;
  // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden words.
  const text = document.body?.innerText ?? "";
  if (!/select your location/i.test(text) || !/select manually/i.test(text))
    return false;
  return [...document.querySelectorAll<HTMLElement>("body *")].some((el) => {
    if (!/^\s*select manually\s*$/i.test(el.textContent ?? "") || !visible(el))
      return false;
    if (el.checkVisibility?.({ opacityProperty: true }) === false) return false;
    if (!measurable()) return true;
    const box = el.getBoundingClientRect();
    return (
      box.bottom > 0 &&
      box.top < innerHeight &&
      box.right > 0 &&
      box.left < innerWidth
    );
  });
}

/** What lies over JioMart's page and speaks of a place, in our own words, for the development log. Only its own question is sure to wait for the user. */
export function jiomartWindow() {
  if (jiomartAsks()) return "question";
  const text = shown(dialogs).map(wording).join(" ");
  if (/\b(?:get|open|download|install|use)\b[^.!?]{0,20}\bapp\b/i.test(text))
    return "advert";
  return addressPrompt.test(text) ||
    /\b(?:use|enable|allow|share)\b[^.!?]{0,20}\blocation\b/i.test(text)
    ? "place"
    : "other";
}

/**
 * JioMart's header can ask for a place, or show JioMart's default one, for a moment before it shows the user's.
 * Assumed, not timed: as long as a window over its results gets.
 */
const PLACE_MS = 5_000;
let opened: number | undefined;
/**
 * Whether JioMart's header still has time to show the user's place: one wait for the whole page. `early`: another
 * place stands there, but no products yet. JioMart's own question and other windows get no time here.
 */
export function placeComes(page: Page, early = false) {
  if (
    !jiomart() ||
    (page !== "location" && !early) ||
    interruption() ||
    jiomartAsks()
  )
    return false;
  opened ??= Date.now();
  return Date.now() - opened < PLACE_MS;
}

/** How often the answer to BigBasket's own second question for its list was seen to be there. */
let lists = 0;
/**
 * BigBasket's page asks for its list once more by itself, and only that one has the times that count. True once its
 * answer has been there for 3 s and more of looks: a busy page draws it late, and is looked at later, too.
 */
export function secondList(every: number) {
  if (bigbasketListed()) lists++;
  return (lists - 1) * every >= 3_000;
}
/** Its answer is there. It may not be drawn yet. */
export const bigbasketListed = () =>
  typeof performance === "object" &&
  !!performance
    .getEntriesByType?.("resource")
    .some(({ name }) => name.includes("/listing-svc/v4/products"));
/** A page with many pictures would fill the usual 250 lines before that. */
export function watchLists() {
  if (typeof performance === "object")
    performance.setResourceTimingBufferSize?.(2_000);
}

/** The set-up's own rule: its header shows the user's area, or surely another place. location-inject.ts puts it here. */
export const setUp = { knowsHeader: () => false };
/** JioMart's page has asked for a place, and its header has shown none since. */
let asking = false;
const headerPrompt =
  /\b(?:select|enter|detect|choose|set|add) (?:(?:a|an|the|your) )?(?:delivery )?(?:location|address|pin ?code)\b/i;
/** Words that stand in a header without a place, too. */
const noPlace =
  /\b(?:deliver(?:y|ing|s)?|quick|in|to|by|at|\d+ ?(?:min(?:ute)?s?)?|min(?:ute)?s?|please|wait|loading|fetching|detecting|updating|a|the|your|location|address|pin ?code|not|no|set|selected|found|available|unavailable)\b/gi;
/** Whether JioMart's page asks for a place, and its header names none. `prompted`: the page's own words ask. */
function placeless(prompted: boolean) {
  const text = (el: HTMLElement) =>
    // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden words.
    el.innerText ?? el.textContent ?? "";
  const header = shown(".DeliverySection__addressCntAndDropdown")
    .map(text)
    .join(" ");
  if (/\b\d{6}\b/.test(header) || setUp.knowsHeader()) asking = false;
  else if (prompted || headerPrompt.test(header)) asking = true;
  // A name that the rule doesn't know may be a place or not: it counts only once the wait is over.
  else if (
    opened !== undefined &&
    Date.now() - opened >= PLACE_MS &&
    /\p{L}/u.test(header.replace(noPlace, ""))
  )
    asking = false;
  return asking;
}

/** `ended`: this is the last look. */
export function pageState(found: number, ended = false): Page {
  if (
    /^\/(?:login|signin|sign-in|ap\/signin|account\/login)\/?$/i.test(
      location.pathname,
    )
  )
    return stopWords() ?? "login";
  if (!capturePath(location.href)) return "blocked";
  const gate = interruption();
  if (gate) return gate;
  // biome-ignore lint/performance/useDomNodeTextContent: hidden templates and inline scripts contain location prompts.
  const text = (document.body?.innerText ?? "")
    .slice(0, 50_000)
    .toLowerCase()
    // BigBasket shows this hint above its results even with a location set; it does not block the page.
    .replaceAll(
      "select location to view product availability in your area",
      "",
    );
  if (
    !found &&
    location.pathname === "/instamart/search" &&
    /we['’]ll be back shortly/.test(text)
  )
    return "blocked";
  const stop = stopWords(!!found);
  if (stop) return stop;
  // Instamart wants its address looked at again before it shows products.
  if (
    !found &&
    ended &&
    location.pathname === "/instamart/search" &&
    /\bre-?check your (?:delivery )?address\b[^.]{0,30}\bdeliver/.test(text)
  )
    return "location";
  const prompted = !found && addressPrompt.test(text);
  // Products under a header that asks stand under no place that we know.
  if ((jiomart() && placeless(prompted)) || prompted) return "location";
  if (found && jiomartAsks()) return "location";
  return "ok";
}
