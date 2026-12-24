// The last prices seen, per search words, store and confirmed place, kept on
// this phone. Nothing here logs: the words and the place stay on the phone.
import { mediaUrl, PROVIDERS, type Provider } from "./capture.ts";
import type { Area } from "./location.ts";
import type { StoreResult } from "./search.ts";
import { type ProductPacks, relevance } from "./shopping.ts";

export const SEEN_KEY = "thriftto.seenPrices";
/** Quick-commerce prices and stock change within a day: an older one misleads more than it helps. */
export const MAX_SEEN_AGE = 24 * 60 * 60_000;
/** Android can't read back one value of about 2 MB, and ₹ or Indian scripts take up to 3 bytes. */
export const MAX_SEEN_CHARS = 500_000;

// Its own field names, so that it can't pass for a quote: never "Lowest", in a total or added.
export type SeenPrice = {
  provider: Provider;
  label: string;
  variant: string;
  pack: string;
  lastPriceInr: string;
  imageUrl?: string;
  seenAt: string;
  /** The area it was read for. */
  place: string;
};

type Saved = Omit<SeenPrice, "provider" | "place">;
type Entry = {
  words: string;
  /** The area's random id, so no address is saved here. */
  scope: string;
  provider: Provider;
  items: Saved[];
};
type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

const AMOUNT = /^\d{1,14}(\.\d{1,2})?$/;

/** Also how products are told apart by name. */
const searchWords = (query: string) =>
  query.trim().toLowerCase().replace(/\s+/g, " ");

/** The known fields of one price; undefined if it can't be trusted or is too old. */
function checked(
  value: unknown,
  provider: Provider,
  now: number,
): Saved | undefined {
  if (!value || typeof value !== "object") return;
  const row = value as Record<string, unknown>;
  const { label, variant, pack, lastPriceInr, seenAt } = row;
  if (
    typeof label !== "string" ||
    typeof variant !== "string" ||
    typeof pack !== "string" ||
    typeof lastPriceInr !== "string" ||
    !AMOUNT.test(lastPriceInr) ||
    typeof seenAt !== "string"
  )
    return;
  const age = now - Date.parse(seenAt);
  if (!(age >= 0 && age <= MAX_SEEN_AGE)) return;
  const imageUrl = mediaUrl(provider, row.imageUrl as string);
  return {
    label,
    variant,
    pack,
    lastPriceInr,
    seenAt,
    ...(imageUrl && { imageUrl }),
  };
}

/** Make one of these for the app: it keeps the writes in order. */
export function seenPrices(storage: Storage, now = () => new Date()) {
  /** Rejects when storage can't be read; damaged data counts as nothing saved. */
  async function load(): Promise<Entry[]> {
    const raw = await storage.getItem(SEEN_KEY);
    let saved: unknown;
    try {
      saved = JSON.parse(raw ?? "[]");
    } catch {}
    if (!Array.isArray(saved)) return [];
    const at = now().getTime();
    return saved.flatMap((entry) => {
      const { words, scope, items, ...rest } = entry ?? {};
      const provider = PROVIDERS.find((name) => name === rest.provider);
      if (
        typeof words !== "string" ||
        typeof scope !== "string" ||
        !provider ||
        !Array.isArray(items)
      )
        return [];
      const good = items.flatMap((item) => checked(item, provider, at) ?? []);
      return good.length ? [{ words, scope, provider, items: good }] : [];
    });
  }

  /** Newest first: what no longer fits is the oldest. */
  function save(entries: Entry[]) {
    const parts: string[] = [];
    let size = 1;
    for (const entry of entries) {
      const part = JSON.stringify(entry);
      size += part.length + 1;
      if (size > MAX_SEEN_CHARS) break;
      parts.push(part);
    }
    return storage.setItem(SEEN_KEY, `[${parts.join(",")}]`);
  }

  // One write at a time, or stores answering together would undo each other.
  let last = Promise.resolve(true);
  function queued(write: () => Promise<void>) {
    last = last.then(write).then(
      () => true,
      () => false,
    );
    return last;
  }

  return {
    /** `confirmed`: the stores whose place is confirmed now. No other store's prices are given. */
    async read(
      query: string,
      area: Area | undefined,
      confirmed: readonly Provider[],
    ): Promise<SeenPrice[]> {
      const words = searchWords(query);
      if (!words || !area?.scope) return [];
      const place = area.locality ?? area.pin;
      const entries = await load().catch((): Entry[] => []);
      return entries
        .filter(
          (entry) =>
            entry.words === words &&
            entry.scope === area.scope &&
            confirmed.includes(entry.provider),
        )
        .flatMap(({ provider, items }) =>
          items.map((item) => ({ ...item, provider, place })),
        );
    },

    /** One store's answer to a search. A failed or refused one leaves what was saved. */
    keep(
      query: string,
      area: Area | undefined,
      confirmed: readonly Provider[],
      provider: Provider,
      result: StoreResult,
    ) {
      const words = searchWords(query);
      const scope = area?.scope;
      if (
        !words ||
        !scope ||
        !confirmed.includes(provider) ||
        (result.status !== "found" && result.status !== "no_results")
      )
        return Promise.resolve(true);
      return queued(async () => {
        const others = (await load()).filter(
          (entry) =>
            entry.words !== words ||
            entry.scope !== scope ||
            entry.provider !== provider,
        );
        const at = now().getTime();
        const items = (result.status === "found" ? result.items : []).flatMap(
          (item) =>
            (item.available &&
              checked(
                {
                  ...item,
                  lastPriceInr: item.priceInr,
                  seenAt: item.observedAt,
                },
                provider,
                at,
              )) ||
            [],
        );
        await save(
          items.length
            ? [{ words, scope, provider, items }, ...others]
            : others,
        );
      });
    },

    /** The store was disconnected or forgotten. */
    forgetStore: (provider: Provider) =>
      queued(() =>
        load()
          .then((entries) =>
            save(entries.filter((entry) => entry.provider !== provider)),
          )
          // What can't be read or rewritten goes whole.
          .catch(() => storage.removeItem(SEEN_KEY)),
      ),

    /** A new area, or the saved location was forgotten. */
    forgetAll: () => queued(() => storage.removeItem(SEEN_KEY)),
  };
}

export type SeenProduct = {
  key: string;
  last: SeenPrice;
  /** Every store that had it has answered now, so its price is over. */
  gone: boolean;
};

/** One tile per product, in the order and with the key that `productsByName` gives the current prices. */
export function seenProducts(
  prices: readonly SeenPrice[],
  query: string,
  answered: readonly Provider[],
): SeenProduct[] {
  const score = relevance(query);
  const byName = new Map<string, SeenPrice[]>();
  for (const price of [...prices].sort(
    (a, b) =>
      score(b) - score(a) || Number(a.lastPriceInr) - Number(b.lastPriceInr),
  )) {
    const key = JSON.stringify([price.label, price.variant].map(searchWords));
    byName.set(key, [...(byName.get(key) ?? []), price]);
  }
  return [...byName].flatMap(([key, all]) => {
    const waiting = all.find((price) => !answered.includes(price.provider));
    const last = waiting ?? all[0];
    return last ? [{ key, last, gone: !waiting }] : [];
  });
}

/** A current price takes the place of the last one. What is on screen stays where it is, and new products follow. */
export function inPlace(
  cards: readonly ProductPacks[],
  seen: readonly SeenProduct[],
  shown: readonly string[],
) {
  const place = new Map(shown.map((key, index) => [key, index]));
  const current = new Set(cards.map(({ key }) => key));
  const at = ({ key }: { key: string }) => place.get(key) ?? shown.length;
  return [
    ...cards,
    ...seen.filter(
      ({ key, gone }) => !current.has(key) && (!gone || place.has(key)),
    ),
  ].sort((a, b) => at(a) - at(b));
}

export function seenAgo(seenAt: string, now: Date) {
  const minutes = Math.floor((now.getTime() - Date.parse(seenAt)) / 60_000);
  if (minutes < 1) return "Seen just now";
  return minutes < 60
    ? `Seen ${minutes} min ago`
    : `Seen ${Math.floor(minutes / 60)} h ago`;
}
