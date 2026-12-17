import type { CoverageStatus } from "@thriftto/comparison";
import { z } from "zod";
import { type Provider, stores } from "./stores.ts";
import { unitPrice } from "./units.ts";

export { stores };
export const statuses = {
  in_stock: "In stock",
  out_of_stock: "Out of stock",
  no_match: "No match",
  no_data: "No prices yet",
  stale: "Price may be old",
} satisfies Record<CoverageStatus, string>;

const text = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\p{Cc}\p{Bidi_Control}]+$/u);
const provider = z.enum(Object.keys(stores) as Provider[]);
const point = z.object({
  pricePaise: z.int().positive(),
  available: z.boolean(),
  observedAt: z.iso.datetime({ precision: 3 }),
});
const group = z.object({
  sku: text,
  label: text,
  variant: text,
  pack: text,
  truncated: z.boolean(),
  offers: z
    .array(
      point.extend({
        provider,
        storeId: text,
        fresh: z.boolean(),
        history: z.array(point).max(5),
      }),
    )
    .min(1)
    .max(48),
});
export type Group = z.infer<typeof group>;
const count = Object.keys(stores).length;
const result = z.object({
  pin: z.string(),
  query: z.string(),
  mode: z.literal("catalog"),
  currency: z.literal("INR"),
  truncated: z.boolean(),
  groups: z.array(group).max(10),
  coverage: z
    .array(
      z.object({
        provider,
        status: z.enum(Object.keys(statuses) as CoverageStatus[]),
      }),
    )
    .length(count)
    .refine((rows) => new Set(rows.map((row) => row.provider)).size === count),
});

export async function prices(pin: string, query: string) {
  if (!/^[1-9]\d{5}$/.test(pin))
    return "Enter a six-digit Indian PIN starting with 1–9.";
  if (
    query.length < 2 ||
    query.length > 80 ||
    /[\p{Cc}\p{Cf}]/u.test(query) ||
    !/[\p{L}\p{N}]/u.test(query)
  )
    return "Enter a grocery name with 2–80 characters.";
  const port = process.env.THRIFTTO_API_PORT ?? "3000";
  const unavailable =
    "Prices are unavailable right now. Please search again later.";
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) return unavailable;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v2/prices`, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin, query }),
    });
    if (!response.ok) return unavailable;
    const data = result.parse(await response.json());
    return data.pin === pin && data.query === query ? data : unavailable;
  } catch {
    return unavailable;
  }
}

export function snapshotExpiry(groups: Group[]) {
  const dates = groups.flatMap((group) =>
    group.offers
      .filter((offer) => offer.fresh)
      .map((offer) => Date.parse(offer.observedAt) + 900_001),
  );
  return dates.length ? Math.min(...dates) : null;
}

export function rank(group: Group, now = Date.now()) {
  const offers = group.offers.map((offer) => {
    const age = now - Date.parse(offer.observedAt);
    return offer.fresh && !(age >= 0 && age <= 900_000)
      ? { ...offer, fresh: false }
      : offer;
  });
  const eligible = offers
    .filter((o) => o.available && o.fresh)
    .sort((a, b) => a.pricePaise - b.pricePaise);
  const lowest = eligible[0]?.pricePaise;
  const highest = eligible.at(-1)?.pricePaise;
  return {
    offers: [...eligible, ...offers.filter((o) => !o.available || !o.fresh)],
    lowest,
    savings: lowest && highest ? highest - lowest : 0,
  };
}

export function seen(time: string, now: number) {
  const minutes = Math.floor((now - Date.parse(time)) / 60000);
  if (minutes < 0) return "Time unavailable";
  if (!minutes) return "Seen just now";
  if (minutes < 60) return `Seen ${minutes} min ago`;
  if (minutes < 1440) return `Seen ${Math.floor(minutes / 60)} hr ago`;
  return `Seen ${Math.floor(minutes / 1440)} d ago`;
}

export function comparablePacks(groups: Group[], now = Date.now()) {
  const rows = groups.flatMap((group) => {
    const { lowest, offers } = rank(group, now);
    if (!lowest || !offers[0]) return [];
    const rate = unitPrice(group.pack, lowest);
    if (!rate) return [];
    const key = JSON.stringify([group.label, group.variant, rate.basis]);
    return [{ key, group, rate, lowest, provider: offers[0].provider }];
  });
  const sets = new Map<string, typeof rows>();
  for (const row of rows) {
    const set = sets.get(row.key) ?? [];
    set.push(row);
    sets.set(row.key, set);
  }
  return [...sets.values()]
    .filter((set) => new Set(set.map((row) => row.group.pack)).size > 1)
    .map((set) => set.sort((a, b) => a.rate.paise - b.rate.paise));
}
