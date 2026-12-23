import { readStore } from "@thriftto/capture";
import type { Page } from "./page-state";
import { stopWords } from "./stop-words";

const dialogs =
  '[role="dialog"],[aria-modal="true"],dialog[open],[data-testid*="bottom-sheet" i]';
const gate =
  '[data-testid*="address" i],[data-testid*="location" i],[data-testid*="pincode" i],[aria-label*="address" i],[aria-label*="location" i]';
function visible(element: Element) {
  return (
    !element.closest('[hidden],[aria-hidden="true"],[inert]') &&
    (!element.getClientRects || element.getClientRects().length > 0) &&
    (typeof getComputedStyle !== "function" ||
      getComputedStyle(element).visibility === "visible")
  );
}

const names = (el: Element) =>
  ["aria-label", "placeholder", "autocomplete", "name", "data-testid"]
    .map((attr) => el.getAttribute(attr))
    .join(" ");
/** An email address says nothing about a delivery address. */
const noMail = (text: string) => text.replace(/mail[\s_-]*address/gi, "mail");

/** What a field asks for. A PIN or an address can be typed in a phone keypad's field, too. */
function asks(field: Element): "location" | "secret" | "phone" | undefined {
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

/** What lies on top at this point: the sheet itself, or what dims the whole page behind one. */
function covered(x: number, y: number, dialogs: readonly Element[]) {
  const top = document.elementFromPoint(x, y);
  if (dialogs.some((dialog) => dialog.contains(top))) return true;
  for (let el = top; el; el = el.parentElement) {
    if (getComputedStyle(el).position !== "fixed") continue;
    const box = el.getBoundingClientRect();
    if (box.width >= innerWidth * 0.8 && box.height >= innerHeight * 0.8)
      return true;
  }
  return false;
}
const measurable = () =>
  typeof innerWidth === "number" &&
  innerWidth > 0 &&
  innerHeight > 0 &&
  typeof document.elementFromPoint === "function";

const spots = [0.2, 0.5, 0.8];
/**
 * Whether an open sheet lies over the page. A bar, a small card or a sheet that has slid away covers nothing:
 * nine points spread over the screen are free. One that can't be measured counts as lying over the page.
 */
const covers = (dialog: Element) =>
  dialog.matches('[aria-modal="true"]') ||
  !measurable() ||
  spots.some((x) =>
    spots.some((y) => covered(innerWidth * x, innerHeight * y, [dialog])),
  );

const entry =
  'iframe,textarea,[contenteditable="true"],[role="textbox"],input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]):not([type="range"])';
const signInWords =
  /\b(?:log[- ]?in|sign[- ]?(?:in|up)|otp|one.time.code|password)\b/i;
const typingWords =
  /\b(?:enter|verify|confirm|type)\b[^.!?]{0,30}\b(?:phone|mobile|number|code|digits)\b/i;

const within = (root: Element, selector: string) =>
  [...root.querySelectorAll(selector)].filter(visible);
function wording(dialog: HTMLElement) {
  const labels = [
    dialog,
    ...within(dialog, "input,button,[role=button],label"),
  ];
  // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden controls in rendered dialogs.
  const said = dialog.innerText ?? dialog.textContent ?? "";
  return noMail(`${said} ${labels.map(names).join(" ")}`);
}
/** Whether a sheet wants something from the user that may be a sign-in. Loose: it may be harmless, too. */
function wants(dialog: HTMLElement) {
  const text = wording(dialog);
  return (
    within(dialog, entry).length > 0 ||
    signInWords.test(text) ||
    typingWords.test(text)
  );
}

/**
 * What an open sheet is. "login" needs proof, as it picks the word the user sees: a password or code field,
 * or, on a sheet that lies over the page, words of a sign-in beside a phone field or without an address.
 * "covered" needs none: a sheet over the page that wants something typed may be a wall, so nothing behind it counts.
 * An offer to sign in that covers nothing is neither: a guest can use the page.
 */
function sheet(dialog: HTMLElement): Page | undefined {
  const fields = within(dialog, "input").map(asks);
  const text = wording(dialog);
  const phone = fields.includes("phone") && !fields.includes("location");
  if (fields.includes("secret")) return "login";
  if (
    !phone &&
    (fields.includes("location") ||
      dialog.matches(gate) ||
      within(dialog, gate).some(
        (el) => !/mail[\s_-]*address/i.test(names(el)),
      ) ||
      /\b(?:location|pin\s*code|address(?:es)?|postal.code)\b/i.test(text))
  )
    return "location";
  if (wants(dialog) && covers(dialog))
    return signInWords.test(text) ? "login" : "covered";
}

const shown = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
const secret = 'input[type="password"],input[autocomplete="one-time-code"]';
/** For the development log: what on the page speaks of a sign-in, without a word of it. */
export const signInFacts = () => ({
  secret: shown(secret).length > 0,
  sheet: shown(dialogs).length > 0,
  field: shown("input").some((field) => /secret|phone/.test(asks(field) ?? "")),
});

export function interruption(): Page | undefined {
  const asked = prompted();
  // A sign-in or a place prompt on top of a check or a refusal must not hide it.
  return asked && (stopWords() ?? asked);
}

function prompted(): Page | undefined {
  if (
    document.querySelector(
      'iframe[src*="captcha"],iframe[src*="challenge"],[id*="captcha" i],[class*="captcha" i]',
    )
  )
    return "captcha";
  if (shown(secret).length) return "login";
  const sheets = shown(dialogs).map(sheet);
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
export function overlaid(control: Element) {
  const open = askingSheets();
  if (!open.length) return false;
  if (!measurable()) return true;
  const middle = () => {
    const box = control.getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2] as const;
  };
  const seen = ([x, y]: readonly [number, number]) =>
    x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
  if (!seen(middle()))
    control.scrollIntoView({ block: "center", behavior: "instant" });
  const at = middle();
  return !seen(at) || covered(...at, open);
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
