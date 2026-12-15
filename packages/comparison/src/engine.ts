import { z } from "zod";
import type { Catalog, Observation } from "./types.js";

const MAX_GROUPS = 10;
const MAX_OFFERS = 12;
const MAX_HISTORY = 5;
const FRESH_MS = 15 * 60_000;

export class InvalidSearchError extends Error {}
export class DataUnavailableError extends Error {}

const request = z.strictObject({
  pin: z.string().regex(/^[1-9][0-9]{5}$/),
  query: z
    .string()
    .regex(/^[^\p{Cc}\p{Cf}]*$/u)
    .trim()
    .min(2)
    .max(80),
});

function tokens(text: string) {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/\p{L}[\p{L}\p{M}]*|\p{N}+(?:\.\p{N}+)?|\.\p{N}+/gu) ?? []
  );
}

function quantities(words: string[]) {
  const pairs: string[] = [];
  for (const [i, word] of words.entries()) {
    const unit = words[i + 1];
    if (
      unit &&
      /^[.\p{N}]/u.test(word) &&
      /^(mg|g|gm|kg|ml|l|ltr|litres?|liters?|pcs?|pieces?|packs?)$/.test(unit)
    ) {
      pairs.push(word + unit);
    }
  }
  return pairs;
}

function firstRow(rows: Observation[]) {
  if (!rows[0]) throw new Error("Empty observation group");
  return rows[0];
}

function groupBy(rows: Observation[], key: (row: Observation) => string) {
  const groups = new Map<string, Observation[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

function indexProducts(observations: Observation[]) {
  const products = groupBy(observations, (row) => row.sku);
  return Array.from(products.values(), (rows) => {
    const { sku, label, variant, pack } = firstRow(rows);
    const stores = groupBy(rows, ({ provider, storeId }) =>
      JSON.stringify([provider, storeId]),
    );
    return {
      product: { sku, label, variant, pack },
      words: new Set(tokens(`${label} ${variant} ${pack}`)),
      quantities: new Set(quantities(tokens(pack))),
      stores: Array.from(stores.values(), (history) =>
        history
          .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))
          .slice(0, MAX_HISTORY),
      ),
    };
  });
}

function compare(stores: Observation[][], now: number) {
  const offers = stores.map((rows) => {
    const { provider, storeId, pricePaise, available, observedAt } =
      firstRow(rows);
    const age = now - Date.parse(observedAt);
    const fresh = age >= 0 && age <= FRESH_MS;
    return {
      provider,
      storeId,
      pricePaise,
      available,
      observedAt,
      fresh,
      history: rows.map(({ pricePaise, available, observedAt }) => ({
        pricePaise,
        available,
        observedAt,
      })),
    };
  });
  const comparable = (offer: (typeof offers)[number]) =>
    offer.fresh && offer.available ? offer.pricePaise : Infinity;
  offers.sort((a, b) => comparable(a) - comparable(b));
  const lowestPricePaise =
    offers.find((offer) => offer.fresh && offer.available)?.pricePaise ?? null;
  return {
    lowestPricePaise,
    offers: offers.slice(0, MAX_OFFERS).map((offer) => ({
      ...offer,
      lowest: comparable(offer) === lowestPricePaise,
    })),
    truncated: offers.length > MAX_OFFERS,
  };
}

export type SearchResult = {
  mode: Catalog["mode"];
  pin: string;
  query: string;
  currency: "INR";
  comparison: "item-price-only";
  fees: "unknown";
  groups: (Pick<Observation, "sku" | "label" | "variant" | "pack"> &
    ReturnType<typeof compare>)[];
  truncated: boolean;
};

export function createCatalogSearch(
  catalog: Catalog | undefined,
  clock = () => Date.now(),
) {
  const byPin = new Map<string, ReturnType<typeof indexProducts>>();
  for (const [pin, rows] of groupBy(
    catalog?.observations ?? [],
    (row) => row.pin,
  )) {
    byPin.set(pin, indexProducts(rows));
  }

  return (input: unknown): SearchResult => {
    const parsed = request.safeParse(input);
    if (!parsed.success) throw new InvalidSearchError("Invalid PIN or query");
    const { pin, query } = parsed.data;
    const terms = tokens(query);
    if (!terms.length) throw new InvalidSearchError("No searchable terms");
    if (!catalog) throw new DataUnavailableError("No catalog configured");

    const required = quantities(terms);
    const matches = (byPin.get(pin) ?? []).filter(
      ({ words, quantities }) =>
        terms.every((term) => words.has(term)) &&
        required.every((pair) => quantities.has(pair)),
    );
    const now = clock();
    return {
      mode: catalog.mode,
      pin,
      query,
      currency: "INR",
      comparison: "item-price-only",
      fees: "unknown",
      groups: matches.slice(0, MAX_GROUPS).map(({ product, stores }) => ({
        ...product,
        ...compare(stores, now),
      })),
      truncated: matches.length > MAX_GROUPS,
    };
  };
}
