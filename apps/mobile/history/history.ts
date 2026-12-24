// The rules of the price history: what becomes a point, what a product can say
// and when a fall in price is worth a notice. Nothing here touches storage.
import type { ListingKey, Offer } from "@thriftto/core/shop";

/** A longer silence than this is a gap: the line breaks there. */
export const GAP_MS = 48 * 3_600_000;
export const KEPT_POINTS = 80;
export const CLOCK_SLACK_MS = 5 * 60_000;
/** Older than this, a sighting is not "now" and can't raise a notice. */
const FRESH_MS = 3_600_000;
const THIN_MS = 14 * 86_400_000;
const THIN_DAYS = 8;
// India's calendar day; it has no daylight saving.
const day = (ms: number) => Math.floor((ms + 19_800_000) / 86_400_000);

/** A stretch at one price. Stock is 1, 0 or -1 for "the page didn't say".
 *  Days are the calendar days first seen by this point. */
export type Point = [
  fromAt: number,
  toAt: number,
  paise: number,
  stock: number,
  days: number,
];

type Price = { paise: number; at: number };

/** A fall in price. `was` is null when the price was already at or under the
 *  user's target the first time it was seen. */
export type Fall = {
  was: Price | null;
  paise: number;
  at: number;
  /** When it reached the user's target: news of its own, once. */
  targetAt?: number;
};

/** "signed-in" is a price the reader can't call everyone's: Amazon's sign-in
 *  for groceries also signs the person in to the shop. Nothing is compared
 *  across the two lines. */
export type LineName = "everyone" | "signed-in";

export type Line = {
  points: Point[];
  /** Old points were dropped to save space. */
  cut?: true;
  /** Sold out since the last point: the next sighting starts a new one. */
  split?: true;
  /** The page said sold out, with no price, at this time. */
  soldOutAt?: number;
  /** The last price a fall is measured from, while watched. */
  base?: Price;
  fall?: Fall;
};

/** Why a look gave nothing. "empty" is a page that showed no price for it. */
export type Unread =
  "empty" | "needs-user" | "blocked" | "changed" | "unreached";

/** Everything kept for one listing. Times are epoch milliseconds. */
export type Item = {
  v: 1;
  key: ListingKey;
  title: string;
  imageUrl: string | null;
  lines: Partial<Record<LineName, Line>>;
  watched?: {
    at: number;
    targetPaise: number | null;
    /** The target has had its notice. */
    told?: true;
  };
  /** The last look. `ok` is null from its start until it has ended. */
  check?: { at: number; ok: boolean | null; why?: Unread };
};

const paise = (value: number | null): value is number =>
  value !== null && Number.isSafeInteger(value) && value > 0;

/** Member and personal prices are in neither. */
export const lineOf = (offer: Offer): LineName | undefined =>
  offer.audience === "everyone"
    ? "everyone"
    : offer.audience === null
      ? "signed-in"
      : undefined;

/** A price that is kept. "With offers" is never it. */
export const priced = (offer: Offer) =>
  !!lineOf(offer) && paise(offer.pricePaise);

// A point the phone's clock says has not happened was saved by a wrong clock.
function sane(points: Point[], now: number): Point[] {
  const latest = now + CLOCK_SLACK_MS;
  return points
    .filter((p) => p[0] <= latest)
    .map((p) => (p[1] > latest ? [p[0], p[0], p[2], p[3], p[4]] : p));
}

/** The sold-out mark, or 0. One from a fast clock doesn't count. */
function soldAt(line: Line, now: number) {
  const at = line.soldOutAt ?? 0;
  return at <= now + CLOCK_SLACK_MS ? at : 0;
}

/** Drops what a fast clock saved: once the real time gets there it would pass
 *  for the latest sighting. */
function settle(line: Line, now: number) {
  const late = now + CLOCK_SLACK_MS;
  line.points = sane(line.points, now);
  if (line.soldOutAt && !soldAt(line, now)) delete line.soldOutAt;
  if (line.fall && line.fall.at > late) delete line.fall;
  if (line.base && line.base.at > late) {
    const base = lastPrice(line);
    if (base) line.base = base;
    else delete line.base;
  }
}

/** The line of the latest sighting. */
export function latest(item: Item | undefined, now: number) {
  let found:
    | { name: LineName; line: Line; points: Point[]; at: number }
    | undefined;
  for (const [name, line] of Object.entries(item?.lines ?? {})) {
    const points = sane(line.points, now);
    const at = Math.max(points.at(-1)?.[1] ?? 0, soldAt(line, now));
    if (!found || at > found.at)
      found = { name: name as LineName, line, points, at };
  }
  return found;
}

/** The last price kept that was not on something sold out. */
export function lastPrice(line: Line): Price | null {
  const point = line.points.findLast((p) => p[3] !== 0);
  return point ? { paise: point[2], at: point[1] } : null;
}

function notice(item: Item, line: Line, point: Point, now: number) {
  const [, at, price, stock] = point;
  const watch = item.watched;
  if (line.fall && price > line.fall.paise) delete line.fall;
  if (!watch) return;
  const { base } = line;
  const { targetPaise } = watch;
  // Only a price that is in stock and seen now raises a notice.
  if (stock !== 1 || now - at > FRESH_MS) {
    // It may raise what a fall is measured from, never lower it.
    if (!base || price >= base.paise) line.base = { paise: price, at };
    return;
  }
  const fell = !!base && price < base.paise;
  const hit = targetPaise !== null && price <= targetPaise;
  if (line.fall) {
    line.fall.paise = price;
    line.fall.at = at;
  } else if (fell || (hit && !watch.told)) {
    line.fall = { was: fell ? base : null, paise: price, at };
  }
  if (hit && line.fall && !watch.told) {
    line.fall.targetAt = at;
    watch.told = true;
  }
  line.base = { paise: price, at };
}

/** Sold out on either line is the product: it ends every fall and stretch. */
function endAll(item: Item, at: number) {
  for (const line of Object.values(item.lines)) {
    if (line.fall && line.fall.at <= at) delete line.fall;
    if ((line.points.at(-1)?.[1] ?? at) < at) line.split = true;
  }
}

/** The cap counts both lines; the oldest point goes, whichever it is in. */
function trim(item: Item) {
  const lines = Object.values(item.lines);
  let count = lines.reduce((sum, line) => sum + line.points.length, 0);
  const oldest = (line: Line) => line.points[0]?.[0] ?? Number.MAX_VALUE;
  for (; count > KEPT_POINTS; count--) {
    const line = lines.sort((a, b) => oldest(a) - oldest(b))[0] as Line;
    line.points.shift();
    line.cut = true;
  }
}

/** Takes one sighting in. False when it changed no price. */
export function record(item: Item, offer: Offer, now: number): boolean {
  const at = Date.parse(offer.seen.at);
  const name = lineOf(offer);
  // `!(<=)` also drops a time that can't be read.
  if (!name || !(at <= now + CLOCK_SLACK_MS)) return false;
  for (const line of Object.values(item.lines)) settle(line, now);
  const newest = latest(item, now)?.at ?? 0;
  if (!priced(offer)) {
    if (offer.inStock !== false || offer.pricePaise !== null) return false;
    // With no price the reader gives no audience: it is about the line seen last.
    const to = latest(item, now)?.name ?? "everyone";
    const line = item.lines[to] ?? { points: [] };
    const end = line.points.at(-1)?.[1] ?? 0;
    if (at <= Math.max(end, soldAt(line, now))) return false;
    line.soldOutAt = at;
    item.lines[to] = line;
    endAll(item, at);
    return true;
  }
  const line: Line = item.lines[name] ?? { points: [] };
  const price = offer.pricePaise as number;
  const last = line.points.at(-1);
  const gone = soldAt(line, now);
  // Late: the line only grows forward, and past its sold-out mark.
  if (at <= Math.max(last?.[1] ?? 0, gone)) return false;
  const stock = offer.inStock === null ? -1 : Number(offer.inStock);
  const newDay = !last || day(last[1]) !== day(at) ? 1 : 0;
  if (
    last &&
    last[2] === price &&
    // Sold out in between ends the stretch; a page that doesn't say doesn't.
    !line.split &&
    (stock === -1 || stock === last[3] || (last[3] === -1 && stock === 1)) &&
    at - last[1] <= GAP_MS
  ) {
    last[1] = at;
    if (stock !== -1) last[3] = stock;
    last[4] += newDay;
  } else {
    line.points.push([at, at, price, stock, newDay]);
    delete line.split;
  }
  // A page that doesn't say leaves the mark standing.
  if (stock !== -1 || !gone) delete line.soldOutAt;
  item.lines[name] = line;
  trim(item);
  // Older than what the other line has seen: like a stock that isn't known.
  const told = at < newest ? -1 : stock;
  if (stock === 0) endAll(item, at);
  else notice(item, line, [at, at, price, told, 0], now);
  return true;
}

/** The notice to show now: only while its price is still the latest one. */
export function standing(item: Item | undefined, now: number): Fall | null {
  const seen = latest(item, now);
  const last = seen?.points.at(-1);
  const fall = seen?.line.fall;
  return fall && last?.[2] === fall.paise ? fall : null;
}

const iso = (ms: number) => new Date(ms).toISOString();

export type Story = ReturnType<typeof story>;

/** All a product can say about its prices: the line of the latest sighting. */
export function story(item: Item | undefined, now: number) {
  const seen = latest(item, now);
  const points = seen?.points ?? [];
  const first = points[0];
  const last = points.at(-1);
  const sold = seen ? soldAt(seen.line, now) : 0;
  const days = points.reduce((sum, p) => sum + p[4], 0);
  let low: Point | undefined;
  for (const p of points) if (p[3] !== 0 && !(low && low[2] <= p[2])) low = p;
  const thin =
    !first || !last || last[1] - first[0] < THIN_MS || days < THIN_DAYS;
  return {
    /** Not known to be everyone's prices; a guest's can be such ones. */
    signedIn: seen?.name === "signed-in",
    /** Oldest first. After a gap nobody saw the price: draw no line. */
    points: points.map((p, i) => ({
      fromAt: iso(p[0]),
      toAt: iso(p[1]),
      pricePaise: p[2],
      inStock: p[3] === -1 ? null : p[3] === 1,
      gapBefore: i > 0 && p[0] - (points[i - 1] as Point)[1] > GAP_MS,
    })),
    current: last
      ? {
          pricePaise: last[2],
          at: iso(last[1]),
          inStock:
            sold > last[1] ? false : last[3] === -1 ? null : last[3] === 1,
        }
      : null,
    soldOutAt: sold ? iso(sold) : null,
    trackingSince: first ? iso(first[0]) : null,
    days,
    lowest: low ? { pricePaise: low[2], at: iso(low[0]) } : null,
    /** Too little to call a price good, average it or look ahead. */
    thin,
    words:
      thin && days
        ? `Only ${days} ${days === 1 ? "day" : "days"} of prices so far`
        : null,
    /** Older prices were dropped: "since" and "lowest" are of what is left. */
    cut: seen?.line.cut === true,
    /** The other line has prices too, and none of the above counts them. */
    apart: Object.values(item?.lines ?? {}).some(
      (line) => line !== seen?.line && sane(line.points, now).length > 0,
    ),
  };
}
