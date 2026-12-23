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
function asks(field: Element): Page | undefined {
  const hint = noMail(
    `${names(field)} ${field.closest("label")?.textContent ?? ""}`,
  );
  if (
    /location|pin[\s_-]*code|postal|address|locality|landmark|\barea\b/i.test(
      hint,
    )
  )
    return "location";
  if (
    field.matches('[type="password"],[type="tel"]') ||
    /\botp\b|one-time-code|phone|mobile|password/i.test(hint)
  )
    return "login";
}

/** A sheet asks for a sign-in with its field, or when it speaks of nothing else: address sheets offer one, too. */
function sheet(dialog: HTMLElement): Page | undefined {
  const inside = (selector: string) =>
    [...dialog.querySelectorAll(selector)].filter(visible);
  const fields = inside("input").map(asks);
  if (fields.includes("login") && !fields.includes("location")) return "login";
  const labels = [dialog, ...inside("input,button,[role=button],label")];
  // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden controls in rendered dialogs.
  const said = dialog.innerText ?? dialog.textContent ?? "";
  const text = noMail(`${said} ${labels.map(names).join(" ")}`);
  if (
    fields.includes("location") ||
    dialog.matches(gate) ||
    inside(gate).some((el) => !/mail[\s_-]*address/i.test(names(el))) ||
    /\b(?:location|pin\s*code|address(?:es)?|postal.code)\b/i.test(text)
  )
    return "location";
  if (
    /\b(?:log[- ]?in|sign[- ]?in|otp|one.time.code|(?:phone|mobile) number|password)\b/i.test(
      text,
    )
  )
    return "login";
}

const shown = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
const secret = 'input[type="password"],input[autocomplete="one-time-code"]';
/** For the development log: what on the page speaks of a sign-in, without a word of it. */
export const signInFacts = () => ({
  secret: shown(secret).length > 0,
  sheet: shown(dialogs).length > 0,
  field: shown("input").some((field) => asks(field) === "login"),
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
