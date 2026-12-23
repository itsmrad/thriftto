import { words } from "./place-words.ts";

/** Ordering, paying, consenting and installing: no control that says one of these is pressed. */
export const refuses =
  /\b(?:order|purchase|checkout|check out|pay|payment|buy|agree|agreeing|accept|accepting|consent|consenting|allow|allowing|policy|terms|install|download|(?:open|get|use) (?:the |our )?app|subscribe)\b/i;

/** Each piece of text on its own: two boxes beside each other would run together, as "122009Order now". */
function pieces(node: Node, without = ""): string[] {
  if (node.nodeType === 3) return [node.textContent ?? ""];
  if (
    node.nodeType !== 1 ||
    (node as Element).matches(
      `[hidden],script,style,template${without && `,${without}`}`,
    )
  )
    return [];
  if (typeof getComputedStyle === "function") {
    const { display, visibility } = getComputedStyle(node as Element);
    if (display === "none" || visibility === "hidden") return [];
  }
  return Array.from(node.childNodes).flatMap((child) => pieces(child, without));
}

/** What a control says, without the words of our own place: "Cart Road" may be where we are. `without`: parts left out. */
export function saying(control: Element, locality = "", without = "") {
  let text = ` ${words(
    [
      without
        ? ""
        : // biome-ignore lint/performance/useDomNodeTextContent: only what the control shows.
          (control as HTMLElement).innerText || control.textContent || "",
      ...pieces(control, without),
      ...[control, ...control.querySelectorAll("[aria-label]")]
        .filter((el) => !without || !el.closest(without))
        .map((el) => el.getAttribute("aria-label") ?? ""),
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
