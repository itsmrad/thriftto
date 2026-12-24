/**
 * Ola's own booking page, as its public scripts draw it. Nobody has seen its list signed in: a
 * price is read from ONE place, the row's price slot, and only when the slot holds nothing but one
 * amount or one range. Any doubt about one vehicle leaves its fare `null`.
 *
 * The page is made of open shadow roots, so its text is in no ordinary body text. Its "Continue on
 * web" sheet lies over the list without holding it back; nothing here presses it.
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
/** The second end of a range may stand without its own sign. */
const FARE = new RegExp(String.raw`^₹\s?${N}(?:\s?[-–]\s?(?:₹\s?)?${N})?$`);
/** Whole rupees. */
const LEAST = 10;
const MOST = 20_000;
const NAME = /^\p{L}[\p{L}\p{M}\p{N} .&+/()'-]{0,39}$/u;
const WAIT = /^(\d{1,2}) mins?$/;
const UNNAMED = "Unnamed ride";

const changed = (code: string): RideAnswer => ({ state: "changed", code });

/** Every match, also inside open shadow roots. */
function all(root: Document | ShadowRoot, selector: string): Element[] {
  return [
    ...root.querySelectorAll(selector),
    ...[...root.querySelectorAll("*")].flatMap((el) =>
      el.shadowRoot ? all(el.shadowRoot, selector) : [],
    ),
  ];
}

const inside = (el: Element | undefined, selector: string) => [
  ...(el?.shadowRoot?.querySelectorAll(selector) ?? []),
];

/** The one text of an element that holds nothing else, not even a comment. */
function onlyText(el: Element | undefined) {
  const [node, more] = el?.childNodes ?? [];
  return node?.nodeType === 3 && !more
    ? (node.textContent ?? "").replace(/\s+/g, " ").trim()
    : undefined;
}

/** Why a person wouldn't read it as it is written, by itself or by a parent of any shadow root. */
function undrawn(el: Element): "hidden" | "struck" | undefined {
  const view = el.ownerDocument.defaultView;
  let at: Element | null = el;
  while (at) {
    const inline = at.getAttribute("style") ?? "";
    const style = view?.getComputedStyle?.(at);
    if (
      /^(?:S|DEL|STRIKE)$/.test(at.tagName) ||
      /line-through/.test(`${inline} ${style?.textDecorationLine ?? ""}`)
    )
      return "struck";
    if (
      at.hasAttribute("hidden") ||
      /rtl/i.test(at.getAttribute("dir") ?? "") ||
      /display\s*:\s*none|visibility\s*:|opacity\s*:|font-size\s*:\s*0|direction\s*:/i.test(
        inline,
      ) ||
      (style &&
        (style.display === "none" ||
          /hidden|collapse/.test(style.visibility) ||
          style.opacity === "0" ||
          style.fontSize === "0px" ||
          style.direction === "rtl"))
    )
      return "hidden";
    at =
      at.parentElement ??
      (at.getRootNode() as Partial<ShadowRoot>).host ??
      null;
  }
}
const drawn = (el: Element | undefined) => !!el && !undrawn(el);

type Row = Omit<RideFare, "id"> & {
  slot: boolean;
  filled: boolean;
  /** The rule that left it without a fare. */
  rule?: string;
};

function priceOf(
  row: Element,
  name: Element,
): Omit<Row, "vehicle" | "waitMin"> {
  const [slot, second] = row.querySelectorAll(".price");
  const [value, waiting, more] = slot?.children ?? [];
  const text = value?.textContent?.trim();
  const found = { slot: !!slot, filled: !!text, fare: null };
  if (!slot) return { ...found, rule: "noSlot" };
  if (second || slot.parentElement !== name)
    return { ...found, rule: "otherSlot" };
  if (!value || !waiting || more) return { ...found, rule: "slotParts" };
  if (!text) return { ...found, rule: "empty" };
  const loose = [...slot.childNodes].some(
    (node) => node.nodeType === 3 && node.textContent?.trim(),
  );
  const words = onlyText(value);
  if (loose || words === undefined) return { ...found, rule: "parts" };
  const unseen = undrawn(value);
  if (unseen) return { ...found, rule: unseen };
  const [, low, high = low] = FARE.exec(words) ?? [];
  if (!low) return { ...found, rule: "words" };
  const [from, to] = [low, high].map((n) => Number(n?.replaceAll(",", "")));
  if (!from || !to || from < LEAST || to > MOST || from > to)
    return { ...found, rule: "range" };
  const fare: Fare = { from: from * 100, to: to * 100 };
  return { ...found, fare };
}

function rowOf(row: Element, name: Element): Row {
  const [first] = name.childNodes;
  const words =
    first?.nodeType === 3
      ? (first.textContent ?? "").replace(/\s+/g, " ").trim()
      : "";
  const named = NAME.test(words) && !/₹|\d\d|\brs\b|\binr\b|rupee/i.test(words);
  const time = row.querySelector(".cab-eta.available-true > .av-time");
  const [, wait] = (time && drawn(time) && WAIT.exec(onlyText(time) ?? "")) || [
    undefined,
    undefined,
  ];
  const price = priceOf(row, name);
  return {
    vehicle: named ? words : UNNAMED,
    waitMin: wait ? Number(wait) : null,
    ...price,
    ...(!named && { fare: null, rule: price.rule ?? "name" }),
  };
}

function addressIn(doc: Document, type: "from" | "to") {
  const [box, more] = all(doc, `ola-location-input[type="${type}"]`);
  const [value, second] = inside(box, ".value");
  if (!value || more || second) return;
  const text = drawn(value) ? (onlyText(value) ?? "") : "";
  return text.length <= 200 && !/[\p{Cc}\p{Bidi_Control}]/u.test(text)
    ? text
    : "";
}

export function readOla(doc: Document): RideAnswer {
  const said = [
    // An error page of the server is an ordinary one. Ola's own page has no such text.
    // biome-ignore lint/performance/useDomNodeTextContent: it leaves out hidden text and scripts.
    doc.body?.innerText ?? "",
    ...all(doc, ".dialog")
      .filter(drawn)
      .map((box) => box.textContent ?? ""),
  ].join("\n");
  if (/too many (?:attempts|requests)/i.test(said)) return changed(TOO_MANY);
  if (/access denied/i.test(said)) return { state: "blocked" };
  if (
    /verify (?:that )?you are|are you (?:a )?(?:human|robot)|solve (?:the|this) captcha|checking your browser|unusual traffic/i.test(
      said,
    )
  )
    return { state: "needs-user", why: "check" };
  if (all(doc, ".error-block .no-service").some(drawn))
    return changed(NO_SERVICE);

  const [list, second] = all(doc, "ola-cabs");
  if (!list) return changed(NOT_DRAWN);
  if (second) return changed("twoLists");
  const boxes = inside(list, ".cab-row");
  // Grey rows until the list has come, and a grey slot until its price has.
  if (!boxes.length || inside(list, ".shimmer").some(drawn))
    return changed(NOT_DRAWN);
  if (!drawn(list)) return changed("hidden");
  if (!inside(list, ".when-NOW").length) return changed("notNow");

  const rows = boxes.map((box) => {
    const [name, more] = box.querySelectorAll(".cab-name");
    return name && !more
      ? rowOf(box, name)
      : {
          vehicle: UNNAMED,
          fare: null,
          waitMin: null,
          slot: false,
          filled: false,
          rule: "name",
        };
  });
  const twice = (row: Row) =>
    rows.filter((other) => other.vehicle === row.vehicle).length > 1;
  const fares = rows.map(
    (row, i): RideFare => ({
      id: `r${i + 1}`,
      vehicle: row.vehicle,
      // One vehicle there twice: nobody can tell which fare is its own.
      fare: twice(row) ? null : row.fare,
      waitMin: row.waitMin,
    }),
  );
  if (!fares.some((row) => row.fare)) {
    if (!rows.some((row) => row.filled)) {
      // The header shows it only once the page knows who is there. Before that the list may
      // already ask for a log-in, also from a person who is signed in.
      if (all(doc, "#login").length)
        return { state: "needs-user", why: "sign-in" };
      if (!all(doc, "#loggedIn").length) return changed(NOT_DRAWN);
    }
    // Counts and our own word for the first rule that failed: nothing of the page.
    const count = (key: "slot" | "filled") =>
      rows.filter((row) => row[key]).length;
    const rule = rows.find((row) => row.rule)?.rule ?? "twice";
    return changed(
      `noFares-rows${rows.length}-slots${count("slot")}-filled${count("filled")}-${rule}`,
    );
  }
  const [pickup, drop] = [addressIn(doc, "from"), addressIn(doc, "to")];
  if (pickup === undefined || drop === undefined) return changed("noPlaces");
  if (!pickup || !drop) return changed("emptyPlaces");
  return { state: "ok", data: { pickup, drop, fares } };
}
