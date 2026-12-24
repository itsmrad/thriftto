import { bigbasketQuickCard } from "@thriftto/capture";

// Functions, not constants: the user's build then drops them with the trace.
/** Words that speak of when or how something comes. A text of a card is told only if it has one of them. */
const delivery = () =>
  "bb bbnow bigbasket now quick quickly fast faster superfast express instant instantly rapid lightning flash today tonight tomorrow next same day days standard regular normal schedule scheduled later slot slots delivery deliver delivered delivers delivering arrives arriving arrival eta min mins minute minutes hr hrs hour hours morning evening afternoon night supermarket".split(
    " ",
  );
/** Shop words that stand beside them and say nothing of the user. */
const other = () =>
  "in by at within only get it to from and or on the for of am pm free available unavailable not out stock sold add notify me change select all your item items order store icon image clock timer truck scooter bike mon tue wed thu fri sat sun jan feb mar apr may jun jul aug sep oct nov dec svg png webp".split(
    " ",
  );
/** No lone "h" or "m": it may belong to a house number, and the reader doesn't take it either. */
const TIME =
  /\d{1,2}(?::\d\d)?(?:\s?[-–]\s?\d{1,2}(?::\d\d)?)?\s?(?:mins?|minutes?|hrs?|hours?|days?|am|pm)(?![\p{L}\d])/iu;
const parts = () =>
  new RegExp(
    `${TIME.source}|[\\p{L}\\p{M}]+|\\d+|[^\\s\\p{L}\\p{M}\\d]`,
    "giu",
  );
const LONGEST = 48;

/** A text with our own words, times and marks in it, and "…" for every other word and number. */
function masked(raw: string) {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || text.length > LONGEST) return;
  let tells = false;
  const ours = delivery();
  const known = ours.concat(other());
  const said: string[] = [];
  for (const [part] of text.toLowerCase().matchAll(parts())) {
    const time = TIME.test(part);
    tells ||= time || ours.includes(part);
    const word = time
      ? part.replace(/–/g, "-").replace(/\s?-\s?/, "-")
      : known.includes(part) || /^[.,:;!+|/()-]$/.test(part)
        ? part
        : /^[\p{L}\p{M}\d]/u.test(part)
          ? "…"
          : "*";
    if (word !== "…" || said.at(-1) !== "…") said.push(word);
  }
  return tells ? said.join(" ") : undefined;
}

function ownText(el: Element) {
  return [...el.childNodes]
    .filter((node) => node.nodeType === 3)
    .map((node) => node.textContent ?? "")
    .join("");
}

const productId = (a: Element) =>
  /\/pd\/(\d+)/.exec(a.getAttribute("href") ?? "")?.[1];

function productCards(doc: Document) {
  const cards = new Map<string, Element>();
  for (const a of doc.querySelectorAll('a[href*="/pd/"]')) {
    const id = productId(a);
    if (!id || cards.has(id)) continue;
    let card = a.closest("li, article, [role=listitem]");
    if (!card) {
      card = a;
      for (let depth = 0; depth < 8; depth++) {
        const up: Element | null = card.parentElement;
        if (
          !up ||
          up === doc.body ||
          [...up.querySelectorAll('a[href*="/pd/"]')].some(
            (link) => productId(link) !== id,
          )
        )
          break;
        card = up;
      }
    }
    cards.set(id, card);
  }
  return [...new Set(cards.values())];
}

/** The texts of one card that speak of its delivery, each with the place where it stands. */
function texts(card: Element) {
  const said = new Set<string>();
  const add = (where: string, el: Element, text: string | null) => {
    const words = masked(text ?? "");
    if (!words) return;
    const hidden = el.closest('[hidden],[aria-hidden="true"]');
    said.add(`${where}${hidden ? "-hidden" : ""} ${words}`);
  };
  for (const el of [card, ...card.querySelectorAll("*")]) {
    if (el.closest("script, style, noscript")) continue;
    const own = ownText(el);
    add("text", el, own);
    add("aria", el, el.getAttribute("aria-label"));
    add("alt", el, el.getAttribute("alt"));
    add("title", el, el.getAttribute("title"));
    add("service", el, el.getAttribute("data-service"));
    const file = el.getAttribute("src") ?? el.getAttribute("href");
    if (el.matches("img, use"))
      add(
        "icon",
        el,
        (file ?? "").split(/[?#]/)[0]?.split("/").at(-1) ||
          (file?.split("#")[1] ?? ""),
      );
    // "6" and "mins" in elements of their own.
    if (
      TIME.test(el.textContent ?? "") &&
      !TIME.test(own) &&
      ![...el.children].some((child) => TIME.test(child.textContent ?? ""))
    )
      add("split", el, el.textContent);
  }
  return [...said];
}

/**
 * What BigBasket's cards say of their delivery, for the development log: counts, our own words and times.
 * Every other word of the page, so a name or an address too, is "…".
 */
export function deliveryTrace(doc: Document) {
  const cards = productCards(doc);
  const kinds = { quick: 0, minutes: 0, hours: 0, later: 0, none: 0 };
  const said = new Map<string, number>();
  for (const card of cards) {
    const all = texts(card);
    const has = (words: RegExp) => all.some((text) => words.test(text));
    // As the reader does: hours or another day win over any mark.
    kinds[
      has(/\d\s?h(?:rs?|ours?)?\b/)
        ? "hours"
        : has(/\b(?:scheduled?|tomorrow|next[ -]+day|slots?|days?)\b/)
          ? "later"
          : bigbasketQuickCard(card)
            ? "quick"
            : // Minutes stand there, but the reader doesn't take them.
              has(/\d\s?m(?:ins?|inutes?)?\b/)
              ? "minutes"
              : "none"
    ]++;
    for (const text of all) said.set(text, (said.get(text) ?? 0) + 1);
  }
  const switches = new Set<string>();
  for (const el of doc.querySelectorAll(
    'button, a, [role="tab"], [role="switch"], [role="radio"], [role="button"]',
  )) {
    if (productId(el) || cards.some((card) => card.contains(el))) continue;
    const words =
      masked(el.textContent ?? "") ??
      masked(el.getAttribute("aria-label") ?? "");
    if (!words) continue;
    const on = ["selected", "checked", "pressed"].some(
      (state) => el.getAttribute(`aria-${state}`) === "true",
    );
    const role = el.getAttribute("role");
    switches.add(
      `${role === "tab" || role === "switch" || role === "radio" ? role : "button"}${on ? "-on" : ""} ${words}`,
    );
  }
  const list = (name: string, entries: string[]) =>
    entries.length ? `${name} [ ${entries.join(" ] [ ")} ]` : `${name}-none`;
  return [
    `cards-${cards.length}`,
    ...Object.entries(kinds).map(([kind, count]) => `${kind}-${count}`),
    list(
      "words",
      [...said].slice(0, 8).map(([text, count]) => `${text} x${count}`),
    ),
    list("switch", [...switches].slice(0, 5)),
  ].join(" ");
}

const TOKEN =
  /^(?:(?:cards|quick|minutes|hours|later|none|first|read)-\d{1,6}|(?:words|switch)(?:-none)?|(?:text|aria|alt|title|service|icon|split)(?:-hidden)?|(?:tab|switch|radio|button)(?:-on)?|x\d{1,3}|now:|waited:|scrolled:|scrolled-off|\d{1,2}(?::\d\d)?(?:-\d{1,2}(?::\d\d)?)?(?:mins?|minutes?|hrs?|hours?|days?|am|pm)?|[….,:;!+|/()[\]*-])$/;

/** The page could have written the line, so the app logs it only if nothing else is in it. */
export function safeDelivery(line: unknown): line is string {
  const known = delivery().concat(other());
  return (
    typeof line === "string" &&
    line.length <= 3_000 &&
    line.split(" ").every((word) => TOKEN.test(word) || known.includes(word))
  );
}
