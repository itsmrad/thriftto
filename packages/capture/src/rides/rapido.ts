/**
 * Rapido's public fare page. The fare is read from ONE element: the part right after the card's
 * header, when it is one unbroken text that is in full one amount or one range. Every other part of
 * the card must be a part we know, with nothing in it that could be an amount. Any doubt about one
 * vehicle leaves its fare `null`; nothing is ever skipped or joined to read what is left.
 */
import {
  type Fare,
  NO_SERVICE,
  NOT_DRAWN,
  type RideAnswer,
  type RideFare,
  TOO_MANY,
} from "./answer.js";

const N = String.raw`([1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})*,\d{3})`;
const FARE = new RegExp(String.raw`^\s*₹\s?${N}(?:\s-\s₹\s?${N})?\s*$`);
/** Whole rupees. */
const LEAST = 10;
const MOST = 20_000;
/** Anything that could be, or belong to, an amount. */
const AMOUNT = /\p{N}|₹|\brs\b|\binr\b|rupee/iu;
const NAME = /^\p{L}[\p{L}\p{M}\p{N} .&+/()'-]{0,39}$/u;
const ETA = /^\s*\d{1,2} mins?\s*$/;
/** A vehicle the page shows without a name we can read. */
const UNNAMED = "Unnamed ride";

const changed = (code: string): RideAnswer => ({ state: "changed", code });

/** Only the attributes the page's own template gives such an element, and only these classes. */
function plain(el: Element, classes: string[] = [], others: string[] = []) {
  return [...el.attributes].every(({ name, value }) =>
    name === "class"
      ? value.split(/\s+/).every((word) => !word || classes.includes(word))
      : name.startsWith("_ng") || others.includes(name),
  );
}

/** The one text of an element that holds nothing else, not even a comment. */
function onlyText(el: Element) {
  const [node, more] = el.childNodes;
  return node?.nodeType === 3 && !more ? (node.textContent ?? "") : undefined;
}

/** Its elements, when there is no text of its own between them. Comments are the page's anchors. */
function onlyElements(el: Element) {
  return [...el.childNodes].every(
    ({ nodeType, textContent }) =>
      nodeType === 1 ||
      nodeType === 8 ||
      (nodeType === 3 && !textContent?.trim()),
  )
    ? [...el.children]
    : undefined;
}

/** Drawn as it is written: not hidden, struck, invisible or turned round, by itself or a parent. */
function drawn(el: Element) {
  const view = el.ownerDocument.defaultView;
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (at.hasAttribute("hidden") || /^(?:S|DEL|STRIKE)$/.test(at.tagName))
      return false;
    if (/rtl/i.test(at.getAttribute("dir") ?? "")) return false;
    const inline = at.getAttribute("style") ?? "";
    if (
      /display\s*:\s*none|visibility\s*:|opacity\s*:|line-through|font-size\s*:\s*0|direction\s*:/i.test(
        inline,
      )
    )
      return false;
    const style = view?.getComputedStyle?.(at);
    if (
      style &&
      (style.display === "none" ||
        /hidden|collapse/.test(style.visibility) ||
        style.opacity === "0" ||
        style.fontSize === "0px" ||
        style.direction === "rtl" ||
        /line-through/.test(style.textDecorationLine ?? ""))
    )
      return false;
  }
  return true;
}

function fareOf(text: string): Fare | null {
  const [, low, high = low] = FARE.exec(text) ?? [];
  const [from, to] = [low, high].map((n) => Number(n?.replaceAll(",", "")));
  return from && to && from >= LEAST && to <= MOST && from <= to
    ? { from: from * 100, to: to * 100 }
    : null;
}

/** Whether every part of the header is known and free of amounts. */
function plainHeader(header: Element, name: Element) {
  const parts = onlyElements(header);
  return (
    plain(header, ["card-header-wrap"]) &&
    !!parts?.every((part) => {
      if (part.tagName !== "DIV") return false;
      if (part === name) return plain(part, ["card-content", "item-selected"]);
      if (part.className === "eta-indication")
        return (
          plain(part, ["eta-indication"]) && ETA.test(onlyText(part) ?? "")
        );
      const icon = ["service-icon-dimension", "item-selected-dimension"];
      const [image, more] = onlyElements(part) ?? [];
      return (
        plain(part, icon) &&
        image?.tagName === "IMG" &&
        !more &&
        plain(image, icon, ["src", "alt"]) &&
        !AMOUNT.test(image.getAttribute("alt") ?? "")
      );
    }) &&
    parts.filter((part) => part.className === "eta-indication").length < 2
  );
}

/** `label` is the page's own line under the card. */
function rideOf(card: Element, label: Element | null): Omit<RideFare, "id"> {
  const names = card.querySelectorAll(".card-content");
  const name = names[0];
  const words = name ? onlyText(name)?.replace(/\s+/g, " ").trim() : "";
  const vehicle =
    names.length === 1 && words && NAME.test(words) && !/₹|\d\d/.test(words)
      ? words
      : UNNAMED;
  const none = { vehicle, fare: null, waitMin: null };
  const [header, price, more] = onlyElements(card) ?? [];
  if (
    vehicle === UNNAMED ||
    /\brs\b|\binr\b|rupee/i.test(vehicle) ||
    !name ||
    !header ||
    price?.tagName !== "DIV" ||
    more ||
    !plain(card, ["card-wrap", "selected"]) ||
    !plainHeader(header, name) ||
    !plain(price) ||
    !drawn(price) ||
    AMOUNT.test(label?.textContent ?? "")
  )
    return none;
  return { ...none, fare: fareOf(onlyText(price) ?? "") };
}

function addressIn(doc: Document, name: "pickup" | "drop") {
  const [input, more] = doc.querySelectorAll<HTMLInputElement>(
    `input[name="${name}"]`,
  );
  if (!input || more) return;
  const text = (input.value ?? "").replace(/\s+/g, " ").trim();
  return text.length <= 200 && !/[\p{Cc}\p{Bidi_Control}]/u.test(text)
    ? text
    : "";
}

export function readRapido(doc: Document): RideAnswer {
  // biome-ignore lint/performance/useDomNodeTextContent: it leaves out hidden text and scripts.
  const text = doc.body?.innerText ?? "";
  if (/too many (?:attempts|requests)/i.test(text)) return changed(TOO_MANY);
  if (/access denied/i.test(text)) return { state: "blocked" };
  if (
    /verify (?:that )?you are|are you (?:a )?(?:human|robot)|solve (?:the|this) captcha|checking your browser|unusual traffic/i.test(
      text,
    )
  )
    return { state: "needs-user", why: "check" };
  // The menu says "Logout" to everybody, so it is no sign of anything.
  if (/enter verification code|enter your (?:mobile|phone) number/i.test(text))
    return { state: "needs-user", why: "sign-in" };
  if (/no services are found for this route/i.test(text))
    return changed(NO_SERVICE);

  const [list, second] = doc.querySelectorAll(".fare-estimate-wrapper");
  if (!list) return changed(text.includes("₹") ? "noList" : NOT_DRAWN);
  if (second) return changed("twoLists");
  const [pickup, drop] = [addressIn(doc, "pickup"), addressIn(doc, "drop")];
  if (pickup === undefined || drop === undefined) return changed("noPlaces");
  if (!pickup || !drop) return changed("emptyPlaces");
  if (
    !/^\s*Select service\s*$/.test(
      list.querySelector(".select-service")?.textContent ?? "",
    )
  )
    return changed("noSelect");
  if (
    !/^\s*Continue Booking\s*$/.test(
      doc.querySelector("button.next-button")?.textContent ?? "",
    )
  )
    return changed("noContinue");

  const cards: Element[] = [];
  for (const node of list.childNodes) {
    if (node.nodeType === 8) continue;
    const el = node.nodeType === 1 ? (node as Element) : undefined;
    if (el?.classList.contains("card-wrap")) cards.push(el);
    // A label is looked at with the card above it.
    else if (
      !(
        el?.className === "tag" &&
        el.previousElementSibling?.classList.contains("card-wrap")
      ) &&
      AMOUNT.test(node.textContent ?? "")
    )
      return changed("otherAmount");
  }
  if (doc.querySelectorAll(".card-wrap").length !== cards.length)
    return changed("strayCard");

  const rides = cards
    // The page draws an empty card for a vehicle it has no fare for.
    .filter((card) => card.children.length || card.textContent?.trim())
    .map((card) => {
      const next = card.nextElementSibling;
      return rideOf(card, next?.className === "tag" ? next : null);
    });
  if (!rides.length) return changed("noVehicles");
  const fares = rides.map((ride, i) => ({
    ...ride,
    id: `r${i + 1}`,
    // One vehicle there twice: nobody can tell which fare is its own.
    fare:
      rides.filter((other) => other.vehicle === ride.vehicle).length === 1
        ? ride.fare
        : null,
  }));
  if (!fares.some((ride) => ride.fare)) return changed("noFares");
  return { state: "ok", data: { pickup, drop, fares } };
}
