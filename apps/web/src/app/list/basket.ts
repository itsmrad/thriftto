import type { Group } from "../prices";
import { type Provider, stores } from "../stores.ts";

export type Line = { id: string; query: string; quantity: number };
export type Match = { pin: string; groups: Group[]; note: string };

export function parseLines(text: string): Line[] | string {
  const lines: Line[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const value = raw.trim().replace(/^[-•*]\s+/, "");
    if (!value) continue;
    const prefix = /^(\d+)\s*[x×]\s+(.+)$/i.exec(value);
    const suffix = /^(.+?)\s+[x×]\s*(\d+)$/i.exec(value);
    const quantity = Number(prefix?.[1] ?? suffix?.[2] ?? 1);
    const query = (prefix?.[2] ?? suffix?.[1] ?? value).trim();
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

export type Selection = Line & { pin: string; group: Group | undefined };

export function basket(pin: string, lines: Selection[], now: number) {
  return (Object.keys(stores) as Provider[])
    .map((provider) => {
      const branches = new Map<string, Map<number, number>>();
      lines.forEach((line, index) => {
        if (line.pin !== pin) return;
        for (const offer of line.group?.offers ?? []) {
          const age = now - Date.parse(offer.observedAt);
          if (
            offer.provider !== provider ||
            !offer.fresh ||
            !offer.available ||
            !(age >= 0 && age <= 900000)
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
      const count = best?.matches.size ?? 0;
      return {
        provider,
        count,
        total:
          best && count === lines.length && Number.isSafeInteger(best.subtotal)
            ? best.subtotal
            : null,
        amounts: lines.map((_, i) => best?.matches.get(i)),
      };
    })
    .sort(
      (a, b) =>
        b.count - a.count || (a.total ?? Infinity) - (b.total ?? Infinity),
    );
}
