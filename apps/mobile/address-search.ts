import { readStore } from "@thriftto/capture";
import {
  bodyMarked,
  covers,
  dialogs,
  measurable,
  ownPage,
  pageLayers,
  pressable,
  sheetsOn,
  shown,
  visible,
} from "./cover";
import type { Page } from "./page-state";
import { stopWords } from "./stop-words";

const gate =
  '[data-testid*="address" i],[data-testid*="location" i],[data-testid*="pincode" i],[aria-label*="address" i],[aria-label*="location" i]';

const names = (el: Element) =>
  ["aria-label", "placeholder", "autocomplete", "name", "data-testid"]
    .map((attr) => el.getAttribute(attr))
    .join(" ");
/** An email address says nothing about a delivery address. */
const noMail = (text: string) => text.replace(/mail[\s_-]*address/gi, "mail");

/** What a field asks for. A PIN or an address can be typed in a phone keypad's field, too. */
function asks(
  field: Element,
): "location" | "secret" | "phone" | "mail" | undefined {
  const hint = noMail(
    `${names(field)} ${field.closest("label")?.textContent ?? ""}`,
  );
  if (field.matches('[type="password"]') || /one-time-code/.test(hint))
    return "secret";
  if (
    /location|pin[\s_-]*code|postal|address|locality|landmark|\b(?:area|city|society)\b/i.test(
      hint,
    )
  )
    return "location";
  if (/\botp\b|password/i.test(hint)) return "secret";
  if (/phone|mobile/i.test(hint)) return "phone";
  if (field.matches('[type="email"]') || /mail/i.test(hint)) return "mail";
  // A PIN is typed on a phone keypad, too, and only the words beside the field may say so.
  if (field.matches('[type="tel"]'))
    return /\b(?:pin|postal)[\s_-]*code\b/i.test(beside(field)) &&
      !/phone|mobile|number|\botp\b|password/i.test(beside(field))
      ? "location"
      : "phone";
}

/** The words of a field's own small block: the nearest one with any, if no other field shares it. */
function beside(field: Element) {
  let block = field.parentElement;
  while (block && !block.textContent?.trim()) block = block.parentElement;
  if (!block || within(block, "input").length > 1) return "";
  // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden words.
  const words = block.innerText ?? block.textContent ?? "";
  return words.length > 200 ? "" : words;
}

const entry =
  'iframe,textarea,[contenteditable="true"],[role="textbox"],input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]):not([type="range"])';
const signInWords =
  /\b(?:log[- ]?in|sign[- ]?(?:in|up)|otp|one.time.code|password)\b/i;
/** The page's own words that it shows no prices, products or results without a sign-in.
 * An offer, as for saved addresses, the cart or a checkout, is none. */
export const signInWall =
  /\b(?:log|sign)[- ]?in (?:or (?:sign|log)[- ]?(?:up|in) )?to (?:(?:continue|proceed)\b(?! (?:shopping|(?:to|with) (?:your |the )?(?:checkout|cart|basket|bag|order|payment)))|(?:see|view|check) (?:the |our |all )?(?:prices?|products?|results)\b(?! (?:(?:in|from) your|you)\b))/i;
const typingWords =
  /\b(?:enter|verify|confirm|type)\b[^.!?]{0,30}\b(?:phone|mobile|number|code|digits)\b/i;
/** On a button: another way to sign in than those words. */
const signInButton =
  /\b(?:continue|proceed|start|join) (?:with|using|via) (?:your |a )?(?:google|facebook|apple|whatsapp|truecaller|phone|mobile|e?-?mail|number)\b|\buse (?:my |your |a |another )?(?:phone|mobile|e?-?mail|whatsapp|number)\b/i;
/** What only advertises or informs says so itself ... */
const harmlessWords =
  /\b(?:app|download|install|offers?|coupons?|discounts?|deals?|sale|cashback|cookies?|notifications?)\b/i;
/** ... and has none of these, nor a word in letters we can't read. */
const doubts =
  /phone|mobile|number|mail|\bcode|\bpin\b|verif|account|regist|member|join|google|facebook|apple|whatsapp|truecaller|human|robot|captcha|security|(?!\p{Script=Latin})\p{L}/iu;
const closing =
  /^(?:close\b.*|dismiss|no,? thanks|not now|maybe later|skip|[x×✕✖])$/i;
const harmless = (text: string) =>
  harmlessWords.test(text) &&
  !doubts.test(
    text.replace(
      /\bmobile app\b|\b(?:on|for|to) your (?:phone|mobile)\b(?! number)|\bgoogle play\b|\bapp(?:le)? store\b|\b(?:coupon|promo|offer) codes?\b/gi,
      "app",
    ),
  );

const within = (root: Element, selector: string) =>
  [...root.querySelectorAll<HTMLElement>(selector)].filter(visible);
const said = (el: HTMLElement) =>
  // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden controls in rendered dialogs.
  el.innerText ?? el.textContent ?? "";
export function wording(dialog: HTMLElement) {
  const labels = [
    dialog,
    ...within(dialog, "input,button,[role=button],label"),
  ];
  // In the sheet's own text the words of two buttons beside each other run together.
  const controls = within(dialog, "button,[role=button],a").map(said);
  return noMail([said(dialog), ...controls, ...labels.map(names)].join(" "));
}
const offersSignIn = (dialog: HTMLElement) =>
  within(dialog, "button,[role=button],a").some((el) =>
    signInButton.test(`${el.getAttribute("aria-label")} ${el.textContent}`),
  );
const signsIn = (dialog: HTMLElement, text: string) =>
  signInWords.test(text) || offersSignIn(dialog);
/** Whether a sheet wants something from the user that may be a sign-in. Loose: it may be harmless, too. */
function wants(dialog: HTMLElement) {
  const text = wording(dialog);
  return (
    within(dialog, entry).length > 0 ||
    signsIn(dialog, text) ||
    typingWords.test(text)
  );
}

/** An offer by email that can be closed: a guest needs neither the field nor the "sign up" on it. */
const mailOffer = (dialog: HTMLElement) =>
  within(dialog, entry).every((field) => asks(field) === "mail") &&
  !/\b(?:log|sign)[- ]?in\b/i.test(wording(dialog)) &&
  harmless(said(dialog).replace(/\be-?mail\b/gi, "")) &&
  within(dialog, "button,[role=button],a").some((el) =>
    closing.test((el.getAttribute("aria-label") || said(el)).trim()),
  );

/**
 * What an open sheet is. "login" needs proof, as it picks the word the user sees: a password or code field or,
 * on a sheet that lies over the page, a phone or email field, words of a sign-in or a button for one.
 * Behind any other sheet over the page nothing counts ("covered"), unless its own words say that it is harmless.
 * A sheet that covers nothing is neither: a guest can use the page.
 */
function sheet(dialog: HTMLElement, over = covers(dialog)): Page | undefined {
  const fields = within(dialog, "input").map(asks);
  const text = wording(dialog);
  const contact =
    (fields.includes("phone") || fields.includes("mail")) &&
    !fields.includes("location");
  if (fields.includes("secret")) return "login";
  if (!over) return;
  if (
    !contact &&
    (fields.includes("location") ||
      dialog.matches(gate) ||
      within(dialog, gate).some(
        (el) => !/mail[\s_-]*address/i.test(names(el)),
      ) ||
      /\b(?:location|pin\s*code|address(?:es)?|postal.code)\b/i.test(text))
  )
    return "location";
  if (fields.includes("mail") && mailOffer(dialog)) return;
  if (contact || signsIn(dialog, text)) return "login";
  return !within(dialog, entry).length && harmless(said(dialog))
    ? undefined
    : "covered";
}

/**
 * What an unmarked layer must show to be a sign-in: a field for it, a button for another way to sign in, or words
 * that nothing is shown without one. A plain "Login" also stands in every store's header and lists.
 */
function signInSheet(layer: HTMLElement) {
  const fields = within(layer, "input")
    .filter((field) => !field.closest("header,nav,footer,aside"))
    .map(asks);
  return (
    fields.includes("secret") ||
    (!fields.includes("location") &&
      (fields.includes("phone") ||
        (fields.includes("mail") && !mailOffer(layer)) ||
        offersSignIn(layer) ||
        signInWall.test(wording(layer))))
  );
}

/** What lies over the page without being marked as a dialog. `ended`: products may still be on their way before. */
function unmarked(marked: readonly Element[], ended: boolean) {
  return pageLayers()
    .filter((layer) => !marked.some((dialog) => dialog.contains(layer)))
    .flatMap((layer) => {
      // Something that only dims the page says nothing itself: the sheet beside it does.
      const sheets =
        /\p{L}/u.test(said(layer)) || within(layer, entry).length
          ? [layer]
          : sheetsOn(layer);
      if (sheets.some(signInSheet))
        return [ended ? ("login" as const) : ("covered" as const)];
      if (ownPage(layer)) return [];
      return sheets.length
        ? sheets.map((el) => {
            const page = sheet(el, true);
            return page === "login" ? "covered" : page;
          })
        : ["covered" as const];
    });
}

const secret = 'input[type="password"],input[autocomplete="one-time-code"]';
/** Blinkit's advert for its app, by its own words (seen 23 Dec 2026), with nothing on it that wants the user. */
const blinkitAdvert = (dialog: HTMLElement) =>
  [
    /\bget\s+the\s+blinkit\s+app\b/i,
    /\bdownload\s+the\s+app\s+now\b/i,
    /\bcontinue\s+on\s+web\b/i,
  ].every((words) => words.test(said(dialog))) && !sheet(dialog, true);
/**
 * What the windows ask for under Blinkit's mark on its whole body. The mark itself says that one is open, so its place
 * on the screen isn't asked, and only the store's own advert lets prices count.
 */
export function markedWindow(): Page | undefined {
  if (!bodyMarked()) return;
  const open = shown(dialogs);
  const asked = open
    .filter((dialog) => !blinkitAdvert(dialog))
    .map((dialog) => sheet(dialog, true) ?? "covered");
  if (open.length && !asked.length) return;
  return (
    stopWords() ??
    (["login", "location"] as const).find((page) => asked.includes(page)) ??
    "covered"
  );
}

/** For the development log: what on the page speaks of a sign-in, without a word of it. */
export const signInFacts = () => ({
  secret: shown(secret).length > 0,
  sheet: shown(dialogs).length > 0,
  field: shown("input").some((field) =>
    /secret|phone|mail/.test(asks(field) ?? ""),
  ),
});

/** `ended`: the store had its whole time to show products. */
export function interruption(ended = true): Page | undefined {
  const asked = prompted(ended);
  // A sign-in or a place prompt on top of a check or a refusal must not hide it.
  return asked && (stopWords() ?? asked);
}

function prompted(ended: boolean): Page | undefined {
  if (
    document.querySelector(
      'iframe[src*="captcha"],iframe[src*="challenge"],[id*="captcha" i],[class*="captcha" i],form[action*="/errors/validateCaptcha" i]',
    )
  )
    return "captcha";
  if (shown(secret).length) return "login";
  const marked = shown(dialogs);
  const sheets = [...marked.map((el) => sheet(el)), ...unmarked(marked, ended)];
  if (sheets.includes("login")) return "login";
  if (
    sheets.includes("location") ||
    shown(
      '[data-testid="address-gate"],[data-testid="location-gate"],[data-testid="select-address"],[data-testid="address-picker"],[data-testid="location-picker"]',
    ).length
  )
    return "location";
  if (sheets.includes("covered")) return "covered";
}

/** The open sheets on the screen that want something from the user. */
export const askingSheets = () =>
  shown(dialogs).filter((dialog) => {
    if (!wants(dialog)) return false;
    if (!measurable()) return true;
    const box = dialog.getBoundingClientRect();
    // A frame without a size of its own can still hold a sheet.
    return (
      !box.width ||
      !box.height ||
      (box.right > 0 &&
        box.bottom > 0 &&
        box.left < innerWidth &&
        box.top < innerHeight)
    );
  });

/** Whether such a sheet, or what it dims, lies on this control. */
export const overlaid = (control: Element) =>
  askingSheets().length > 0 && (!measurable() || !pressable(control));

/** An amount that only Flipkart's "XtraSaver" offers a product for: that word stands right beside it, with nothing else. */
export function xtraSaver(el: Element) {
  const amount = el.textContent?.trim();
  for (let box: Element | null = el; box; box = box.parentElement) {
    const text = box.textContent?.trim() ?? "";
    if (/^₹[\d,.\s]+XtraSaver$/i.test(text)) return true;
    if (text !== amount) return false;
  }
  return false;
}

export function minutesListing(root: Element, url: URL) {
  const doc = new DOMParser().parseFromString(
    "<html><body></body></html>",
    "text/html",
  );
  const seen = new Set<Element>();
  for (const link of root.querySelectorAll('a[href*="/p/itm"]')) {
    const card =
      link.closest(
        'article,[data-asin],[data-id],[data-testid*="product-card" i],[role="listitem"]',
      ) ?? link.parentElement;
    if (
      !card ||
      card === root ||
      seen.has(card) ||
      !visible(card) ||
      card.closest(`header,nav,footer,${dialogs},${gate}`) ||
      card.querySelector(`${gate},${dialogs},script,form,header,nav,footer`)
    )
      continue;
    seen.add(card);
    const copy = card.cloneNode(true) as Element;
    copy.querySelectorAll('img[alt="Image" i]').forEach((image) => {
      image.removeAttribute("alt");
    });
    const leaves = copy.querySelectorAll("div,span");
    card.querySelectorAll("div,span").forEach((el, i) => {
      if (el.children.length || !visible(el)) return;
      const text = el.textContent?.trim();
      if (
        /^add$/i.test(text ?? "") &&
        !el.closest('[disabled],[aria-disabled="true"]')
      )
        leaves[i]?.setAttribute("role", "button");
      // It would be a second price and make the card unclear, and its word would pass for the name of a "Curd".
      if (
        /^xtrasaver$/i.test(text ?? "") ||
        (text?.startsWith("₹") && xtraSaver(el))
      )
        leaves[i]?.replaceChildren();
      if (
        text?.startsWith("₹") &&
        typeof getComputedStyle === "function" &&
        getComputedStyle(el).textDecorationLine.includes("line-through")
      )
        leaves[i]?.setAttribute("style", "text-decoration:line-through");
    });
    doc.body.append(copy);
    if (seen.size >= 100) break;
  }
  return readStore("flipkart-minutes", doc, url, () => [], true);
}
