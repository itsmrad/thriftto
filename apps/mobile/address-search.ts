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
  if (
    [
      ...document.querySelectorAll(
        'input[type="password"],input[autocomplete="one-time-code"]',
      ),
    ].some(visible)
  )
    return "login";
  for (const dialog of document.querySelectorAll<HTMLElement>(dialogs)) {
    if (!visible(dialog)) continue;
    const labels = [
      dialog,
      ...dialog.querySelectorAll("input,button,[role=button],label"),
    ]
      .filter(visible)
      .flatMap((node) =>
        [
          "aria-label",
          "placeholder",
          "autocomplete",
          "type",
          "name",
          "data-testid",
        ].map((attr) => node.getAttribute(attr)),
      )
      .join(" ");
    // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden controls in rendered dialogs.
    const shown = `${dialog.innerText ?? dialog.textContent ?? ""} ${labels}`;
    // Instamart's location sheet only offers sign-in for saved addresses.
    const text = /\bclosest instamart store\b/i.test(shown)
      ? shown.replace(/\blogin to see your saved addresses\b/i, "")
      : shown;
    if (
      /\b(?:log[- ]?in|sign[- ]?in|otp|one.time.code|phone(?: number)?|mobile number|tel|password)\b/i.test(
        text,
      )
    )
      return "login";
    if (
      dialog.matches(gate) ||
      [...dialog.querySelectorAll(gate)].some(visible) ||
      /\b(?:location|pin\s*code|address|postal.code)\b/i.test(text)
    )
      return "location";
  }
  if (
    [
      ...document.querySelectorAll(
        '[data-testid="address-gate"],[data-testid="location-gate"],[data-testid="select-address"],[data-testid="address-picker"],[data-testid="location-picker"]',
      ),
    ].some(visible)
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
