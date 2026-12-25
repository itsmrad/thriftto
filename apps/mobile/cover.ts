/**
 * What lies over the page: one measure for everything that reads or presses.
 * Reading asks `interruption()` in address-search.ts, which judges the sheets found here.
 * Every press and everything typed asks `pressable(control)` just before.
 */
export const dialogs =
  '[role="dialog"],[aria-modal="true"],dialog[open],[data-testid*="bottom-sheet" i]';

/** A window that marks the whole page behind it as hidden, though it is there. */
let past: Element | undefined;
/** Only for one that is known to be harmless, and only until the next look. */
export const lookPast = (window: Element | undefined) => {
  past = window;
};
/** Blinkit marks its whole body, with the window in it, while a window is open (seen 24 Dec 2026). */
export const bodyMarked = () =>
  document.body?.getAttribute("aria-hidden") === "true";
let pastBody = false;
/** Only for a reader that judges every window under that mark by markedWindow(). */
export const lookPastBody = () => {
  pastBody = true;
};
/** Marked as not there for a screen reader, and not only because the window we look past lies over the page. */
export function unread(element: Element) {
  if (element.closest("[inert]")) return true;
  for (
    let mark = element.closest('[aria-hidden="true"]');
    mark;
    mark = mark.parentElement?.closest('[aria-hidden="true"]') ?? null
  )
    if (
      !(pastBody && mark === document.body) &&
      (!past || mark.contains(past) || !mark.parentElement?.contains(past))
    )
      return true;
  return false;
}

export function visible(element: Element) {
  return (
    !element.closest("[hidden]") &&
    !unread(element) &&
    (!element.getClientRects || element.getClientRects().length > 0) &&
    (typeof getComputedStyle !== "function" ||
      getComputedStyle(element).visibility === "visible")
  );
}
export const shown = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);

let tall = false;
/** Only for a hidden page made higher than the phone so that its list draws more: its windows stay as high as on one. */
export const lookTall = () => {
  tall = true;
};
/** What counts as large, or as low down, is told by a phone's height. */
const phoneHeight = () =>
  tall ? Math.min(innerHeight, globalThis.screen?.height || 800) : innerHeight;

export const measurable = () =>
  typeof innerWidth === "number" &&
  innerWidth > 0 &&
  innerHeight > 0 &&
  typeof document.elementFromPoint === "function";

const middle = (element: Element) => {
  const box = element.getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height / 2] as const;
};
const onScreen = ([x, y]: readonly [number, number]) =>
  x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;

const ancestors = (element: Element) => {
  const path: Element[] = [];
  for (let el: Element | null = element; el; el = el.parentElement)
    path.unshift(el);
  return path;
};
/** 0 for a sheet that waits, faded out, where it will open. */
const opacity = (element: Element) =>
  ancestors(element).reduce(
    (all, el) => all * Number(getComputedStyle(el).opacity || 1),
    1,
  );
/** Whether an element itself puts something on the screen: a layer that only holds messages doesn't. */
function paints(element: Element) {
  if (!visible(element)) return false;
  const style = getComputedStyle(element);
  const alpha = /(?:^rgba\(.*,|\/)\s*([\d.]+)\)$/.exec(style.backgroundColor);
  const strength =
    element.matches("img,svg,canvas,video,iframe") ||
    [style.backgroundImage, style.backdropFilter].some(
      (value) => value && value !== "none",
    )
      ? 1
      : Number(alpha?.[1] ?? 1);
  return strength * opacity(element) >= 0.1;
}

/** Whether an element itself paints the whole screen, as what dims a page does. */
export function fills(element: Element) {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return (
    Math.max(left, top, innerWidth - right, innerHeight - bottom) <= 1 &&
    paints(element)
  );
}

/** How high a branch is painted beside its siblings. In the page's flow it lies below everything that is positioned. */
function level(branch: readonly Element[]) {
  let height = -0.5;
  for (const el of branch) {
    const { position, zIndex, transform, opacity } = getComputedStyle(el);
    const placed =
      position !== "static" ||
      /flex|grid/.test(
        el.parentElement ? getComputedStyle(el.parentElement).display : "",
      );
    if (placed && zIndex !== "auto") return Number(zIndex);
    if (
      /fixed|sticky/.test(position) ||
      transform !== "none" ||
      Number(opacity) < 1
    )
      return 0;
    if (position !== "static") height = 0;
  }
  return height;
}

/**
 * Whether a layer is painted over an element. Where both can be hit the browser knows it. A layer that lets
 * taps through, or one that leaves this spot free, is judged by the paint order.
 */
function over(layer: Element, element: Element) {
  if (layer.contains(element) || element.contains(layer)) return false;
  const hits = document.elementsFromPoint?.(...middle(element)) ?? [];
  const upper = hits.findIndex((hit) => layer.contains(hit));
  const lower = hits.findIndex((hit) => element.contains(hit));
  if (upper >= 0 && lower >= 0) return upper < lower;
  const [a, b] = [ancestors(layer), ancestors(element)];
  const fork = a.findIndex((el, i) => el !== b[i]);
  const [high, low] = [level(a.slice(fork)), level(b.slice(fork))];
  return high === low
    ? !!((b[fork] ?? element).compareDocumentPosition(a[fork] ?? layer) & 4)
    : high > low;
}

/**
 * The layers over most of the screen, marked as a dialog or not. `root` is the whole of one: the outermost
 * placed box that doesn't hold what may lie behind it, as a store can keep its whole app in a fixed box.
 */
function layers(holds: (element: Element) => boolean) {
  const found: { root: HTMLElement; paint: HTMLElement }[] = [];
  for (const paint of document.body.querySelectorAll<HTMLElement>("*")) {
    const box = paint.getBoundingClientRect();
    const width = Math.min(box.right, innerWidth) - Math.max(box.left, 0);
    const bottom = Math.min(box.bottom, innerHeight);
    const height = bottom - Math.max(box.top, 0);
    // A header reaches less far down than the middle.
    if (
      !(width >= innerWidth * 0.8 && height >= phoneHeight() / 3) ||
      bottom <= phoneHeight() / 2
    )
      continue;
    let root: HTMLElement | undefined;
    let fixed = false;
    for (
      let el: HTMLElement | null = paint;
      el && el !== document.body && !holds(el);
      el = el.parentElement
    ) {
      const { position } = getComputedStyle(el);
      if (/fixed|absolute/.test(position)) root = el;
      fixed ||= position === "fixed";
    }
    if (root && (fixed || height >= phoneHeight() * 0.8) && paints(paint))
      found.push({ root, paint });
  }
  return found;
}

/** What a store promises: "Free delivery above ₹199", "₹5 off", "₹199 free". The digits can stand in a part of their own. */
const promise =
  /\b(?:above|over|save|minimum)\s*₹\s*[\d,.]*|₹\s*[\d,.]*\s*(?:off|cashback|free(?! delivery))\b/gi;
const priced = (text = "") => text.replace(promise, "").includes("₹");
/**
 * What stands for a product: a price in its own text, as "₹27", "₹27 (₹5 off)" or a "₹" before the number's own
 * part. Instamart writes its prices without a "₹", so there the words of a card count.
 */
function product(el: Element) {
  if (el.closest('[data-testid^="item-collection-card"]'))
    return !el.childElementCount && !!el.textContent?.trim();
  const own = [...el.childNodes]
    .filter(({ nodeType }) => nodeType === 3)
    .map(({ textContent }) => textContent)
    .join(" ");
  // The words of a promise can stand around the amount.
  return priced(own) && priced(el.parentElement?.textContent ?? own);
}
const products = () => shown("body *").filter(product);

/** The layers that lie over the page's prices or, where there are none, over its words. */
export function pageLayers() {
  if (!measurable() || !layers(() => false).length) return [];
  const priced = products();
  const parts = priced.length
    ? priced
    : shown("body *").filter(
        (el) => !el.childElementCount && el.textContent?.trim(),
      );
  /** The page itself: it holds most of the prices or, without any, the search. */
  const page = (el: Element) =>
    priced.length
      ? priced.filter((price) => el.contains(price)).length * 2 > priced.length
      : !!el.querySelector(
          'input[type="search"],[role="searchbox"],[role="search"]',
        );
  const roots = layers(page)
    .filter(({ root, paint }) =>
      parts.some((part) => !root.contains(part) && over(paint, part)),
    )
    .map(({ root }) => root);
  return [...new Set(roots)];
}

const landmarks =
  'header,nav,main,footer,[role="banner"],[role="navigation"],[role="main"]';
/**
 * A store can place its list below the header, or its whole app over a few words of the document. A layer that
 * starts further down is a sheet, and so is one that lies on as many products as it holds or on
 * anything else of the page without being the whole app. An amount beside the
 * layer or on top of it, as the cart's, says nothing.
 */
export function ownPage(layer: Element) {
  const surfaces = layers(() => false)
    .map(({ paint }) => paint)
    .filter((paint) => layer.contains(paint));
  const words = shown("body *").filter(
    (el) => !el.childElementCount && el.textContent?.trim(),
  );
  // A field or an icon counts only on a page without a word.
  const parts = words.length
    ? words
    : shown("body *").filter((el) => el.matches("input,textarea,button"));
  const top = Math.min(
    ...[...surfaces, ...parts.filter((el) => layer.contains(el))]
      .map((el) => el.getBoundingClientRect())
      // Words for a screen reader alone take one pixel.
      .filter(
        ({ width, height, bottom }) => width > 1 && height > 1 && bottom > 0,
      )
      .map((box) => box.top),
  );
  if (top > phoneHeight() / 5) return false;
  const behind = (el: Element) => {
    if (layer.contains(el)) return false;
    const [x, y] = middle(el);
    return surfaces.some((paint) => {
      const box = paint.getBoundingClientRect();
      return (
        x >= box.left &&
        x < box.right &&
        y >= box.top &&
        y < box.bottom &&
        over(paint, el)
      );
    });
  };
  if (!parts.some(behind)) return true;
  const sold = products();
  const hidden = sold.filter(behind).length;
  const marks = shown(landmarks);
  return (
    (!hidden || sold.filter((el) => layer.contains(el)).length > hidden) &&
    marks.length > 0 &&
    marks.every((el) => layer.contains(el))
  );
}

/** The outermost placed boxes with words that lie on a layer: a sheet beside what dims the page for it. */
export function sheetsOn(layer: Element) {
  const sheets = shown("body *").filter(
    (el) =>
      /\p{L}/u.test(el.textContent ?? "") &&
      (el.matches(dialogs) ||
        /fixed|absolute/.test(getComputedStyle(el).position)) &&
      over(el, layer),
  );
  return sheets.filter(
    (el) => !sheets.some((other) => other !== el && other.contains(el)),
  );
}

const spots = [0.2, 0.5, 0.8];
/** The same three heights on each phone screen that a window can stand on: a high page's top, middle and end. */
const heights = () =>
  (tall ? [0, 0.5, 1] : [0]).flatMap((part) =>
    spots.map((y) => (innerHeight - phoneHeight()) * part + phoneHeight() * y),
  );
/**
 * Whether an open dialog lies over the page. A bar, a small card or one that has slid away covers nothing:
 * nine points spread over the screen are free, whatever the store calls it. One that can't be measured counts
 * as lying over the page.
 */
export function covers(dialog: Element) {
  if (!measurable()) return true;
  if (opacity(dialog) < 0.1) return false;
  if (
    spots.some((x) =>
      heights().some((y) =>
        dialog.contains(document.elementFromPoint(innerWidth * x, y)),
      ),
    )
  )
    return true;
  const box = dialog.getBoundingClientRect();
  const out =
    box.right <= 0 ||
    box.bottom <= 0 ||
    box.left >= innerWidth ||
    box.top >= innerHeight;
  // A low one can still dim the whole page.
  return (
    !out &&
    pageLayers().some(
      (layer) =>
        (layer.contains(dialog) || over(dialog, layer)) && !ownPage(layer),
    )
  );
}

/**
 * Whether a control may be pressed or typed in. It must be on top at its own middle, and nothing that covers
 * the page may lie over it: no sheet, whatever it is, and nothing that dims the page and lets taps through.
 * A control on the sheet itself is free, and one beside the store's own list. Without a layout there is nothing to
 * measure. `own`: the window the control belongs to, where it stands beside its sheet and not on it.
 */
export function pressable(control: Element, own?: Element) {
  if (!measurable()) return true;
  if (!onScreen(middle(control)))
    control.scrollIntoView({ block: "center", behavior: "instant" });
  const at = middle(control);
  return (
    onScreen(at) &&
    control.contains(document.elementFromPoint(...at)) &&
    !shown(dialogs).some(
      (dialog) =>
        !own?.contains(dialog) && over(dialog, control) && covers(dialog),
    ) &&
    !layers((el) => el.contains(control)).some(
      ({ root, paint }) =>
        !own?.contains(paint) && over(paint, control) && !ownPage(root),
    )
  );
}
