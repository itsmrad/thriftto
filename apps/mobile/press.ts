import { words } from "./place-words";

/** Ordering, paying, consenting and installing: no control that says one of these is pressed. */
export const refuses =
  /\b(?:order|purchase|checkout|check out|pay|payment|buy|agree|agreeing|accept|accepting|consent|consenting|allow|allowing|policy|terms|install|download|(?:open|get|use) (?:the |our )?app|subscribe)\b/i;

/** What a control says, without the words of our own place: "Cart Road" may be where we are. */
export function saying(control: Element, locality = "") {
  let text = ` ${words(
    [
      // biome-ignore lint/performance/useDomNodeTextContent: only what the control shows.
      (control as HTMLElement).innerText || control.textContent || "",
      ...[control, ...control.querySelectorAll("[aria-label]")].map(
        (el) => el.getAttribute("aria-label") ?? "",
      ),
    ].join(" "),
  )} `;
  for (const part of locality.split(",").map(words))
    if (part) text = text.split(` ${part} `).join(" ");
  return text;
}

/** Every press in a page script goes through here. False: the control was left alone. */
export function press(control: HTMLElement, locality = "") {
  if (refuses.test(saying(control, locality))) return false;
  control.click();
  return true;
}
