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
export type Fall = { was: Price | null; paise: number; at: number };

/** Everything kept for one listing. Times are epoch milliseconds. */
export type Item = {
  v: 1;
  key: ListingKey;
  title: string;
  imageUrl: string | null;
  points: Point[];
  /** Old points were dropped to save space. */
  cut?: true;
  /** The page said sold out, with no price, at this time. */
  soldOutAt?: number;
  watched?: {
    at: number;
    targetPaise: number | null;
    /** The target has had its notice. */
    told?: true;
    /** The last price a fall is measured from. */
    base: Price | null;
  };
  fall?: Fall;
  check?: { at: number; ok: boolean };
};

const paise = (value: number | null): value is number =>
  value !== null && Number.isSafeInteger(value) && value > 0;

/** A price this page showed to everyone. "With offers" is never it. */
export const priced = (offer: Offer) =>
  offer.audience === "everyone" && paise(offer.pricePaise);

// A point the phone's clock says has not happened was saved by a wrong clock.
function sane(points: Point[], now: number): Point[] {
  const latest = now + CLOCK_SLACK_MS;
  return points
    .filter((p) => p[0] <= latest)
    .map((p) => (p[1] > latest ? [p[0], p[0], p[2], p[3], p[4]] : p));
}

/** The last price kept that was not on something sold out. */
export function lastPrice(item: Item): Price | null {
  const point = item.points.findLast((p) => p[3] !== 0);
  return point ? { paise: point[2], at: point[1] } : null;
}

function notice(item: Item, point: Point, now: number) {
  const [, at, price, stock] = point;
  const watch = item.watched;
  if (item.fall && price > item.fall.paise) delete item.fall;
  if (!watch) return;
  const { base, targetPaise } = watch;
  // Only a price that is in stock and seen now raises a notice.
  if (stock !== 1 || now - at > FRESH_MS) {
    // It may raise what a fall is measured from, never lower it.
    if (!base || price >= base.paise) watch.base = { paise: price, at };
    return;
  }
  const fell = !!base && price < base.paise;
  const hit = targetPaise !== null && price <= targetPaise;
  if (item.fall) {
    item.fall.paise = price;
    item.fall.at = at;
  } else if (fell || (hit && !watch.told)) {
    item.fall = { was: fell ? base : null, paise: price, at };
  }
  if (hit) watch.told = true;
  watch.base = { paise: price, at };
}

/** Takes one sighting in. False when it changed no price. */
export function record(item: Item, offer: Offer, now: number): boolean {
  const at = Date.parse(offer.seen.at);
  // `!(<=)` also drops a time that can't be read.
  if (!(at <= now + CLOCK_SLACK_MS)) return false;
  if (!priced(offer)) {
    const end = item.points.at(-1)?.[1] ?? 0;
    if (offer.inStock !== false || offer.pricePaise !== null || at <= end)
      return false;
    item.soldOutAt = at;
    return true;
  }
  const price = offer.pricePaise as number;
  item.points = sane(item.points, now);
  const last = item.points.at(-1);
  // Late: the line only grows forward.
  if (last && at <= last[1]) return false;
  const stock = offer.inStock === null ? -1 : Number(offer.inStock);
  const newDay = !last || day(last[1]) !== day(at) ? 1 : 0;
  if (
    last &&
    last[2] === price &&
    // A page that doesn't say breaks nothing.
    (stock === -1 || stock === last[3] || (last[3] === -1 && stock === 1)) &&
    at - last[1] <= GAP_MS
  ) {
    last[1] = at;
    if (stock !== -1) last[3] = stock;
    last[4] += newDay;
  } else item.points.push([at, at, price, stock, newDay]);
  if (item.points.length > KEPT_POINTS) {
    item.points = item.points.slice(-KEPT_POINTS);
    item.cut = true;
  }
  delete item.soldOutAt;
  if (stock !== 0) notice(item, [at, at, price, stock, 0], now);
  return true;
}

/** The notice to show now: only while its price is still the latest one. */
export function standing(item: Item, now: number): Fall | null {
  const last = sane(item.points, now).at(-1);
  const fall = item.fall;
  const holds =
    fall &&
    last?.[2] === fall.paise &&
    last[3] !== 0 &&
    !(item.soldOutAt && item.soldOutAt > fall.at);
  return holds ? fall : null;
}

const iso = (ms: number) => new Date(ms).toISOString();

export type Story = ReturnType<typeof story>;

/** All a product can say about its prices. */
export function story(item: Item | undefined, now: number) {
  const points = sane(item?.points ?? [], now);
  const first = points[0];
  const last = points.at(-1);
  const days = points.reduce((sum, p) => sum + p[4], 0);
  let low: Point | undefined;
  for (const p of points) if (p[3] !== 0 && !(low && low[2] <= p[2])) low = p;
  const thin =
    !first || !last || last[1] - first[0] < THIN_MS || days < THIN_DAYS;
  return {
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
          inStock: last[3] === -1 ? null : last[3] === 1,
        }
      : null,
    soldOutAt: item?.soldOutAt ? iso(item.soldOutAt) : null,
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
    cut: item?.cut === true,
  };
}
