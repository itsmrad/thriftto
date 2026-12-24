import type { Provider, ReviewItem } from "./capture.ts";
import { paise } from "./cart.ts";
import type { PackGroup } from "./search.ts";

export const MAX_AGE = 30 * 60_000;

export function quoteAge(observedAt: string | undefined, now: Date) {
  const age = now.getTime() - Date.parse(observedAt ?? "");
  if (!Number.isFinite(age) || age < 0)
    return { stale: true, label: "Time unknown" };
  const minutes = Math.floor(age / 60_000);
  const seen = minutes < 1 ? "Seen just now" : `Seen ${minutes} min ago`;
  return {
    stale: age > MAX_AGE,
    label: age > MAX_AGE ? `${seen} · Stale` : seen,
  };
}

export function packSize(pack: string) {
  const text = pack.trim().toLowerCase().replace(/\s+/g, " ");
  const match =
    /^(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|grams?|ml|l|litres?|ltr|pcs?|pieces?|units?|eggs?|nos?)(?:\s*[x×]\s*(\d+))?$/.exec(
      text,
    );
  const packOf = /^pack of (\d+)$/.exec(text);
  if (!match && !packOf) return;
  if (match?.[1] && match[4]) return;
  const unit = match?.[3] ?? "pcs";
  const volume = unit === "ml" || unit.startsWith("l");
  const weight = unit === "kg" || unit.startsWith("g");
  const basis = volume ? "100 ml" : weight ? "100 g" : "piece";
  const size = Number(match?.[2] ?? packOf?.[1]);
  if (basis === "piece" && !Number.isInteger(size)) return;
  const count = Number(match?.[1] ?? match?.[4] ?? 1);
  // Rounded: 2.2 kg is 2200 g, not 2200.0000000000005.
  const quantity =
    Math.round(
      count * size * (unit === "kg" || unit.startsWith("l") ? 1e6 : 1e3),
    ) / 1e3;
  if (!Number.isFinite(quantity) || quantity <= 0) return;
  return { basis, quantity, count };
}

/** One key for one pack however its unit is written. "2 x 500 ml" is not "1 l"; an unread size keeps its text. */
export function packKey(pack: string) {
  const size = packSize(pack);
  return size
    ? `${size.count}:${size.quantity}:${size.basis}`
    : pack.toLowerCase().replace(/\s+/g, "");
}

export function unitPrice(pack: string, amount: number) {
  const size = packSize(pack);
  if (!size) return;
  const { basis, quantity } = size;
  const rate = (amount * (basis === "piece" ? 1 : 100)) / quantity;
  if (!Number.isFinite(rate) || rate < 0) return;
  return { basis, rate, label: `₹${(rate / 100).toFixed(2)}/${basis}` };
}

export function rankedPacks(
  packs: readonly PackGroup[],
  now: Date,
  unconfirmed: readonly Provider[],
) {
  const rows = packs.flatMap((group) => {
    const item = group.items.find(
      (item) =>
        item.available &&
        !unconfirmed.includes(item.provider) &&
        !quoteAge(item.observedAt, now).stale,
    );
    const unit = item && unitPrice(group.pack, paise(item.priceInr));
    return unit && item ? [{ item, unit }] : [];
  });
  if (
    rows.length < 2 ||
    rows.some((row) => row.unit.basis !== rows[0]?.unit.basis)
  )
    return [];
  return rows.sort((a, b) => a.unit.rate - b.unit.rate);
}

export function alternative(
  packs: readonly PackGroup[],
  selected: ReviewItem,
  now: Date,
  unconfirmed: readonly Provider[],
) {
  return packs
    .flatMap((pack) => pack.items)
    .find(
      (item) =>
        item.id !== selected.id &&
        item.label.trim().toLowerCase() ===
          selected.label.trim().toLowerCase() &&
        item.variant.trim().toLowerCase() ===
          selected.variant.trim().toLowerCase() &&
        item.available &&
        item.pin === selected.pin &&
        !unconfirmed.includes(item.provider) &&
        !quoteAge(item.observedAt, now).stale,
    );
}

export const support: Record<Provider, string> = {
  blinkit: "https://blinkit.com/faq",
  zepto: "https://www.zepto.com/s/contact-us",
  instamart: "https://www.swiggy.com/support",
  bigbasket: "https://www.bigbasket.com/contact/",
  "amazon-now": "https://www.amazon.in/gp/help/customer/display.html",
  "flipkart-minutes": "https://www.flipkart.com/helpcentre",
  jiomart: "https://www.jiomart.com/contact-us",
};
