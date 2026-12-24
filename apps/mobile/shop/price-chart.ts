import { GAP_MS } from "../history/history.ts";
import type { Story } from "../history/index.ts";

const EDGE = 9;

export type Drawing = ReturnType<typeof draw>;

/** Where everything goes. The line runs only where the price was seen: a gap
 *  breaks it, also the one from the last sighting until now. */
export function draw(
  points: Story["points"],
  now: number,
  width: number,
  height: number,
) {
  const times = points.map(
    (p) => [Date.parse(p.fromAt), Date.parse(p.toAt)] as const,
  );
  const start = times[0]?.[0] ?? now;
  const seen = times.at(-1)?.[1] ?? now;
  const end = Math.max(now, seen);
  const prices = points.map((p) => p.pricePaise);
  const high = Math.max(...prices);
  const low = Math.min(...prices);
  const x = (time: number) =>
    EDGE + ((time - start) / (end - start || 1)) * (width - 2 * EDGE);
  const y = (paise: number) =>
    high === low
      ? height / 2
      : EDGE + ((high - paise) / (high - low)) * (height - 2 * EDGE);

  const lines: { d: string; soldOut: boolean }[] = [];
  const gaps: { x: number; width: number }[] = [];
  /** Seen once with silence on both sides: a line of no length. */
  const dots: { x: number; y: number }[] = [];
  // Clear of the marks on both sides, so that one between two gaps stands out.
  const gap = (from: number, to: number) =>
    gaps.push({ x: x(from) + 5, width: Math.max(1, x(to) - x(from) - 10) });

  points.forEach((point, i) => {
    const [from, to] = times[i] as readonly [number, number];
    const before = times[i - 1];
    const last = points[i - 1];
    const soldOut = point.inStock === false;
    const level = y(point.pricePaise);
    const stretch = `${x(from)} ${level}L${x(to)} ${level}`;
    const line = lines.at(-1);
    if (!before || !last || point.gapBefore) {
      if (before) gap(before[1], from);
      lines.push({ d: `M${stretch}`, soldOut });
      const next = points[i + 1];
      if (from === to && (!next || next.gapBefore))
        dots.push({ x: x(from), y: level });
    } else if (line?.soldOut === soldOut) line.d += `L${stretch}`;
    else
      lines.push({
        d: `M${x(before[1])} ${y(last.pricePaise)}L${stretch}`,
        soldOut,
      });
  });
  if (end - seen > GAP_MS) gap(seen, end);

  return {
    high,
    low,
    highY: y(high),
    lowY: y(low),
    lines,
    gaps,
    dots,
    /** The end of each stretch, where its mark goes. */
    marks: points.map((point, i) => ({
      x: x((times[i] as readonly [number, number])[1]),
      y: y(point.pricePaise),
    })),
    /** The stretch nearest to a finger. */
    nearest(at: number) {
      const away = times.map(([from, to]) =>
        Math.max(x(from) - at, at - x(to), 0),
      );
      return away.indexOf(Math.min(...away));
    },
  };
}
