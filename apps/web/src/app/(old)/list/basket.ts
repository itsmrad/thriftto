import type { Group } from "../../prices";
import { type Provider, stores } from "../../stores.ts";

export type Line = { id: string; query: string; quantity: number };
export type Match = {
  pin: string;
  groups: Group[];
  note: string;
  unchecked?: boolean;
};
export const listLimit = 1200;
export const lengthError =
  "Use at most 1,200 characters. Paste a shorter list.";

export function parseLines(text: string): Line[] | string {
  if (text.length > listLimit) return lengthError;
  const lines: Line[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.length > 96)
      return "Each line must have 96 characters or fewer, including spaces.";
    const value = raw.trim().replace(/^[-•*]\s+/, "");
    if (!value) continue;
    const prefix = /^(\d+)\s*[x×]\s+(.+)$/i.exec(value);
    const suffix = /\s[x×]\s*(\d+)$/i.exec(value);
    const quantity = Number(prefix?.[1] ?? suffix?.[1] ?? 1);
    const query = (prefix?.[2] ?? value.slice(0, suffix?.index)).trim();
    if (
      (prefix && suffix) ||
      quantity < 1 ||
      quantity > 99 ||
      query.length < 2 ||
      query.length > 80 ||
      /[\p{Cc}\p{Cf}]/u.test(query) ||
      !/[\p{L}\p{N}]/u.test(query)
    )
      return `Check item ${lines.length + 1}. Use a 2–80 character name and a quantity from 1 to 99.`;
    lines.push({ id: `${lines.length}:${query}`, query, quantity });
    if (lines.length > 12)
      return "Compare up to 12 items at once. No items have been removed.";
  }
  return lines;
}

export type Selection = Line & {
  pin: string;
  group: Group | undefined;
  unchecked?: boolean;
};

function current(offer: Group["offers"][number], now: number) {
  const age = now - Date.parse(offer.observedAt);
  return offer.fresh && age >= 0 && age <= 900_000;
}

export function basket(pin: string, lines: Selection[], now: number) {
  const truncated = lines.some((line) => line.group?.truncated);
  return (Object.keys(stores) as Provider[])
    .map((provider) => {
      const branches = new Map<string, Map<number, number>>();
      lines.forEach((line, index) => {
        if (line.pin !== pin) return;
        for (const offer of line.group?.offers ?? []) {
          if (
            offer.provider !== provider ||
            !offer.available ||
            !current(offer, now)
          )
            continue;
          const amount = offer.pricePaise * line.quantity;
          if (!Number.isSafeInteger(amount)) continue;
          const matches =
            branches.get(offer.storeId) ?? new Map<number, number>();
          matches.set(index, amount);
          branches.set(offer.storeId, matches);
        }
      });
      const options = Array.from(branches.values(), (matches) => ({
        matches,
        subtotal: [...matches.values()].reduce(
          (sum, amount) => sum + amount,
          0,
        ),
      })).sort(
        (a, b) =>
          b.matches.size - a.matches.size ||
          (a.matches.size === lines.length ? a.subtotal - b.subtotal : 0),
      );
      const best = options[0];
      // Why a store with an offer gives no amount: it is old, or out of stock.
      const notes = lines.map((line) => {
        const offers =
          (line.pin === pin &&
            line.group?.offers.filter((o) => o.provider === provider)) ||
          [];
        const old = offers
          .filter((offer) => !current(offer, now))
          .map((offer) => offer.observedAt)
          .sort()
          .at(-1);
        if (old) return { old };
        return offers.length && offers.every((offer) => !offer.available)
          ? ("out" as const)
          : undefined;
      });
      const count = best?.matches.size ?? 0;
      const amounts = lines.map(
        (line, i) =>
          best?.matches.get(i) ??
          (line.group?.truncated ||
          line.unchecked ||
          (truncated && options.some((option) => option.matches.has(i)))
            ? null
            : undefined),
      );
      return {
        provider,
        count,
        total:
          best && count === lines.length && Number.isSafeInteger(best.subtotal)
            ? best.subtotal
            : null,
        amounts,
        notes,
        partial: amounts.includes(null),
      };
    })
    .sort(
      (a, b) =>
        b.count - a.count || (a.total ?? Infinity) - (b.total ?? Infinity),
    );
}
