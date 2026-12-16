import { z } from "zod";
import { mediaUrl } from "./image.js";
import {
  CATALOG_PROVIDERS,
  type Catalog,
  type Observation,
  type Provider,
} from "./types.js";

const MAX_GROUPS = 10;
const MAX_SEARCH_OFFERS = 12;
const MAX_PRICE_OFFERS = 48;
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

function tokens(text: string): string[] {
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

function indexProduct(rows: Observation[]) {
  const { sku, label, variant, pack } = firstRow(rows);
  const stores = groupBy(rows, ({ provider, storeId }) =>
    JSON.stringify([provider, storeId]),
  );
  return {
    product: { sku, label, variant, pack },
    stores: Array.from(stores.values(), (rows) => {
      const timed = rows
        .map((row) => ({ row, time: Date.parse(row.observedAt) }))
        .sort((a, b) => b.time - a.time);
      const history = timed.map(({ row }) => row);
      return {
        latest: firstRow(history),
        time: timed[0]?.time ?? Number.NaN,
        history: history.slice(0, MAX_HISTORY),
      };
    }),
  };
}

type Product = ReturnType<typeof indexProduct>;

function indexProducts(observations: Observation[]) {
  const providers = new Set(observations.map((row) => row.provider));
  const postings = new Map<string, Set<Product>>();
  for (const rows of groupBy(observations, (row) => row.sku).values()) {
    const entry = indexProduct(rows);
    const { label, variant, pack } = entry.product;
    const keys = tokens(`${label} ${variant} ${pack}`);
    keys.push(...quantities(tokens(pack)));
    for (const key of keys) {
      const posting = postings.get(key);
      if (posting) posting.add(entry);
      else postings.set(key, new Set([entry]));
    }
  }
  return { providers, postings };
}

function* matchingProducts(
  postings: Map<string, Set<Product>>,
  terms: string[],
) {
  const sets: Set<Product>[] = [];
  for (const key of [...terms, ...quantities(terms)]) {
    const posting = postings.get(key);
    if (!posting) return;
    sets.push(posting);
  }
  sets.sort((a, b) => a.size - b.size);
  const smallest = sets.shift();
  if (!smallest) return;
  for (const entry of smallest) {
    if (sets.every((set) => set.has(entry))) yield entry;
  }
}

function freshAt(time: number, now: number) {
  const age = now - time;
  return age >= 0 && age <= FRESH_MS;
}

function compare(stores: Product["stores"], now: number, limit: number) {
  const offers = stores.map(({ latest, time, history }) => {
    const { provider, storeId, pricePaise, available, observedAt } = latest;
    return {
      provider,
      storeId,
      pricePaise,
      available,
      observedAt,
      fresh: freshAt(time, now),
      history,
    };
  });
  const comparable = (offer: (typeof offers)[number]) =>
    offer.fresh && offer.available ? offer.pricePaise : Infinity;
  offers.sort((a, b) => comparable(a) - comparable(b));
  const lowestPricePaise =
    offers.find((offer) => offer.fresh && offer.available)?.pricePaise ?? null;
  const visible = offers.slice(0, limit);
  const imageUrl = visible
    .map((offer) => mediaUrl(offer.provider, offer.history[0]?.imageUrl))
    .find(Boolean);
  return {
    ...(imageUrl ? { imageUrl } : {}),
    lowestPricePaise,
    offers: visible.map((offer) => ({
      ...offer,
      history: offer.history.map(({ pricePaise, available, observedAt }) => ({
        pricePaise,
        available,
        observedAt,
      })),
      lowest: comparable(offer) === lowestPricePaise,
    })),
    truncated: offers.length > limit,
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

export type CoverageStatus =
  "in_stock" | "out_of_stock" | "stale" | "no_match" | "no_data";

export type PriceSearchResult = SearchResult & {
  coverage: { provider: Provider; status: CoverageStatus }[];
};

type Coverage = Map<Provider, CoverageStatus>;

function recordCoverage(
  coverage: Coverage,
  stores: Product["stores"],
  now: number,
) {
  for (const {
    latest: { provider, available },
    time,
  } of stores) {
    const current = coverage.get(provider);
    if (current === "in_stock") continue;
    if (freshAt(time, now)) {
      coverage.set(provider, available ? "in_stock" : "out_of_stock");
    } else if (current === "no_match") {
      coverage.set(provider, "stale");
    }
  }
}

function createIndexedSearch(
  catalog: Catalog | undefined,
  clock: () => number,
) {
  const byPin = new Map<string, ReturnType<typeof indexProducts>>();
  for (const [pin, rows] of groupBy(
    catalog?.observations ?? [],
    (row) => row.pin,
  )) {
    byPin.set(pin, indexProducts(rows));
  }

  return (input: unknown, coverage?: Coverage): SearchResult => {
    const parsed = request.safeParse(input);
    if (!parsed.success) throw new InvalidSearchError("Invalid PIN or query");
    const { pin, query } = parsed.data;
    const terms = tokens(query);
    if (!terms.length) throw new InvalidSearchError("No searchable terms");
    if (!catalog) throw new DataUnavailableError("No catalog configured");

    const index = byPin.get(pin);
    const now = clock();
    const groups: SearchResult["groups"] = [];
    let truncated = false;
    if (index) {
      if (coverage) {
        for (const provider of index.providers)
          coverage.set(provider, "no_match");
      }
      if (coverage) {
        const inStock: Product[] = [];
        const others: Product[] = [];
        let count = 0;
        for (const entry of matchingProducts(index.postings, terms)) {
          count++;
          recordCoverage(coverage, entry.stores, now);
          const tier = entry.stores.some(
            ({ latest, time }) => latest.available && freshAt(time, now),
          )
            ? inStock
            : others;
          if (tier.length < MAX_GROUPS) tier.push(entry);
        }
        for (const { product, stores } of [...inStock, ...others].slice(
          0,
          MAX_GROUPS,
        )) {
          groups.push({
            ...product,
            ...compare(stores, now, MAX_PRICE_OFFERS),
          });
        }
        truncated = count > MAX_GROUPS;
      } else {
        for (const { product, stores } of matchingProducts(
          index.postings,
          terms,
        )) {
          if (groups.length < MAX_GROUPS) {
            groups.push({
              ...product,
              ...compare(stores, now, MAX_SEARCH_OFFERS),
            });
          } else {
            truncated = true;
            break;
          }
        }
      }
    }
    return {
      mode: catalog.mode,
      pin,
      query,
      currency: "INR",
      comparison: "item-price-only",
      fees: "unknown",
      groups,
      truncated,
    };
  };
}

export function createCatalogSearch(
  catalog: Catalog | undefined,
  clock = () => Date.now(),
) {
  return createSearches(catalog, clock).search;
}

export function createPriceSearch(
  catalog: Catalog | undefined,
  clock = () => Date.now(),
) {
  return createSearches(catalog, clock).prices;
}

export function createSearches(
  catalog: Catalog | undefined,
  clock = () => Date.now(),
) {
  const indexed = createIndexedSearch(catalog, clock);
  const search = (input: unknown): SearchResult => indexed(input);
  const prices = (input: unknown): PriceSearchResult => {
    const statuses: Coverage = new Map();
    const result = indexed(input, statuses);
    return {
      ...result,
      coverage: CATALOG_PROVIDERS.map((provider) => ({
        provider,
        status: statuses.get(provider) ?? "no_data",
      })),
    };
  };
  return { search, prices };
}
