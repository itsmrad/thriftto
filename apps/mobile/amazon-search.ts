import { interruption } from "./address-search";
import { AMAZON_PLACE } from "./amazon-press";
import { pressable } from "./cover";
import { stopWords } from "./stop-words";

function visible(element: HTMLElement) {
  if (
    element.closest(
      "[hidden],[aria-hidden=true],[aria-disabled=true],[disabled],[role=dialog],[aria-modal=true],[data-testid*='address' i]:not(input),[data-testid*='location' i]:not(input)",
    )
  )
    return false;
  const style = getComputedStyle(element);
  const box = element.getBoundingClientRect();
  if (
    !box.width ||
    !box.height ||
    style.visibility !== "visible" ||
    style.display === "none"
  )
    return false;
  const front = document.elementFromPoint(
    box.left + box.width / 2,
    box.top + box.height / 2,
  );
  return !!front && element.contains(front);
}

export function needsNowLocation() {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="address-selection-search-input"]',
    ),
  ].some(visible);
}

const FIELDS =
  'input[data-testid="search-input"],input[role="searchbox"]:not([data-testid*="address" i]):not([data-testid*="location" i])';
/** How far the search came, over home and the search page. */
let presses = 0;
let wrote = false;
let sent = false;

/**
 * The search isn't sent yet, and the page's header shows a PIN. Only beside one does another place keep the search
 * back: Amazon's header was seen with city and PIN, and a city alone may be the user's own name.
 */
export function nowPinShown() {
  return (
    !sent &&
    [
      ...document.querySelectorAll<HTMLElement>(
        `${AMAZON_PLACE},header,[role=banner]`,
      ),
    ].some((el) =>
      // biome-ignore lint/performance/useDomNodeTextContent: only what the header shows.
      /(?<!\d)[1-9]\d{2}[ -]?\d{3}(?!\d)/.test(el.innerText ?? ""),
    )
  );
}

/** Why no search was sent: numbers and fixed words only, nothing that stands on the page. */
export function nowFacts() {
  const fields = [...document.querySelectorAll<HTMLElement>(FIELDS)];
  const seen = fields.filter(visible);
  return [
    location.pathname === "/tez/browse/home" ? "now-home" : "now-search",
    `fields-${Math.min(fields.length, 99)}`,
    `shown-${Math.min(seen.length, 99)}`,
    `free-${Math.min(seen.filter((field) => pressable(field)).length, 99)}`,
    `presses-${presses}`,
    wrote ? "typed" : "untyped",
    sent ? "sent" : "unsent",
  ].join(" ");
}

export function nowSearch(query: string) {
  let pressAt = 0;
  let pause = 2_000;
  let locked = false;
  let typed = false;
  let submitted = false;
  const href = location.href;
  const original = document;
  return () => {
    if (location.href !== href || document !== original) return false;
    if (submitted) return true;
    const fields = [
      ...document.querySelectorAll<HTMLInputElement>(FIELDS),
    ].filter(visible);
    const field = fields[0];
    if (
      !field ||
      fields.length !== 1 ||
      !pressable(field) ||
      !query ||
      query.length > 256 ||
      /\p{Cc}/u.test(query)
    )
      return false;
    const home =
      location.pathname === "/tez/browse/home" &&
      field.matches('[data-testid="search-input"]');
    locked ||= field.readOnly;
    // Home's field only opens the search page. A page that isn't ready yet hears no press, and text typed there is lost.
    if (
      field.readOnly ||
      (home &&
        !locked &&
        !field.closest("form") &&
        !field.parentElement?.querySelector("button"))
    ) {
      // Once a press brought nothing, words of a refusal are the store's answer and no product's name.
      if (!pressAt || (home && Date.now() >= pressAt && !stopWords())) {
        pressAt = Date.now() + pause;
        // Longer each time: a press while the search page is on its way may start that anew.
        pause *= 2;
        presses++;
        field.click();
      }
      return false;
    }
    if (!typed) {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      if (!setter) return false;
      typed = true;
      field.focus();
      if (
        location.href !== href ||
        document !== original ||
        !visible(field) ||
        !pressable(field) ||
        needsNowLocation() ||
        interruption()
      )
        return false;
      wrote = true;
      setter.call(field, query);
      field.dispatchEvent(
        typeof InputEvent === "function"
          ? new InputEvent("input", {
              bubbles: true,
              data: query,
              inputType: "insertText",
            })
          : new Event("input", { bubbles: true }),
      );
      return false;
    }
    if (field.value !== query) return false;
    const region =
      field.closest('form,[role="search"]') ??
      field.parentElement?.parentElement;
    if (!region) return false;
    const buttons = [
      ...region.querySelectorAll<HTMLElement>(
        'button[aria-label="Search" i],[role="button"][aria-label="Search" i],button[data-testid="search-submit"], [role="button"][data-testid="search-submit"]',
      ),
    ].filter(visible);
    if (
      !buttons.length &&
      location.pathname === "/tez/browse/search" &&
      field.matches('[data-testid="search-input"][role=searchbox]') &&
      field.form &&
      field.form.querySelectorAll("input").length === 1 &&
      !field.form.hasAttribute("action")
    ) {
      submitted = sent = true;
      field.form.requestSubmit();
      return false;
    }
    if (
      !buttons.length &&
      field.closest("[role=search]") &&
      field.matches('[data-testid="search-input"][role=searchbox]') &&
      !field.closest("form") &&
      typeof KeyboardEvent === "function"
    ) {
      submitted = sent = true;
      for (const type of ["keydown", "keypress", "keyup"])
        field.dispatchEvent(
          new KeyboardEvent(type, {
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          }),
        );
      return false;
    }
    if (buttons.length !== 1 || !buttons[0] || !pressable(buttons[0]))
      return false;
    submitted = sent = true;
    buttons[0].click();
    return false;
  };
}
