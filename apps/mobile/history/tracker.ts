// Price history and the watch list, in AsyncStorage: one key per listing and one
// small index. It never opens a page itself.
import {
  type ListingKey,
  type Offer,
  SHOP_STORES,
  type Watch,
} from "@thriftto/core/shop";
import {
  CLOCK_SLACK_MS,
  type Fall,
  type Item,
  lastPrice,
  latest,
  priced,
  record,
  standing,
  story,
  type Unread,
} from "./history.ts";

/** What is needed of AsyncStorage. */
export type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  multiGet(
    keys: readonly string[],
  ): Promise<readonly (readonly [string, string | null])[]>;
  multiSet(pairs: [string, string][]): Promise<void>;
  multiRemove(keys: readonly string[]): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
};

/** The page read the caller does; AmazonRead and "unreached" fit. */
export type ProductRead =
  | { state: "ok"; data: { offers: Offer[] } }
  | { state: "empty" | "needs-user" | "blocked" | "changed" }
  /** "groceries": others came first each time, so the page was never read to its end. */
  | { state: "unreached"; why: "offline" | "timeout" | "groceries" };
export type ReadProduct = (key: ListingKey) => Promise<ProductRead>;

export const WATCH_LIMIT = 10;
/** Listings kept. With KEPT_POINTS this holds history under 1 MB: Android gives
 *  AsyncStorage 6 MB in all, shared with the grocery basket. */
export const KEPT_LISTINGS = 150;
export const CHECK_EVERY_MS = 6 * 3_600_000;
const TITLE_MAX = 150;
const URL_MAX = 300;
const ID_MAX = 120;
const INDEX = "thriftto.prices";
const PREFIX = "thriftto.price:";

/** Index row: listing id, last seen, watched. */
type Row = [id: string, seenAt: number, watched: 0 | 1];
/** A value saved by a newer app is left exactly as it is. */
type Kept = Item | "newer" | undefined;

const idOf = (key: ListingKey) =>
  JSON.stringify([key.store, key.storeProductId, key.variantKey]);

const finite = (value: unknown) => Number.isFinite(value);

function parse(id: string, raw: string | null): Kept {
  if (raw === null) return;
  try {
    const item = JSON.parse(raw) as Item;
    if ((item.v as number) > 1) return "newer";
    // Anything odd is no history: better no price than a wrong one.
    return item.v === 1 &&
      idOf(item.key) === id &&
      typeof item.title === "string" &&
      Object.values(item.lines).every((line) =>
        line.points.every(
          (p) =>
            p.length === 5 &&
            p.every(finite) &&
            Number.isSafeInteger(p[2]) &&
            p[2] > 0 &&
            p[0] <= p[1],
        ),
      )
      ? item
      : undefined;
  } catch {
    return;
  }
}

/** A new item for a shop listing; undefined for one that is not kept. */
function fresh(offer: Offer): Item | undefined {
  const { key, title, delivery } = offer;
  const id = idOf(key);
  if (!(SHOP_STORES as readonly string[]).includes(key.store)) return;
  if (offer.place !== null || !title || id.length > ID_MAX) return;
  // The PIN is never written.
  if (delivery?.pin && `${id}${title}`.includes(delivery.pin)) return;
  return { v: 1, key, title: "", imageUrl: null, lines: {} };
}

function describe(item: Item, offer: Offer) {
  // Never cut through a surrogate pair.
  item.title = offer.title.slice(0, TITLE_MAX).replace(/[\uD800-\uDBFF]$/, "");
  const image = offer.imageUrl;
  const pin = offer.delivery?.pin;
  if (image && image.length <= URL_MAX && !(pin && image.includes(pin)))
    item.imageUrl = image;
}

export type Watched = Watch & {
  title: string;
  imageUrl: string | null;
  targetPaise: number | null;
  current: ReturnType<typeof story>["current"];
  soldOutAt: string | null;
  /** The price is not known to be everyone's; a guest's can be such a one. */
  signedIn: boolean;
  /** The last look on opening. "failed" reads "Couldn't check"; "cut-short" is
   *  one that never ended, because the app was closed. */
  check: {
    at: string;
    state: "checking" | "cut-short" | "ok" | "failed";
    why: Unread | null;
  } | null;
  fall: Fall | null;
};

/** A look this young still counts. One from a fast clock doesn't. */
export const recent = (at: string, now: number) => {
  const since = now - Date.parse(at);
  return since > -CLOCK_SLACK_MS && since < CHECK_EVERY_MS;
};

const STOPS: readonly (Unread | null)[] = ["needs-user", "blocked", "changed"];

/** The shops to leave alone, each with the look that ended there: they refused,
 *  asked for the user or couldn't be read, so none of their products is due. */
export function resting(list: readonly Watched[], now: number) {
  const shops = new Map<string, NonNullable<Watched["check"]>>();
  for (const { key, check } of list)
    if (check && STOPS.includes(check.why) && recent(check.at, now))
      shops.set(key.store, check);
  return shops;
}

/** Whether a round may load the product's page. */
export const isDue = (
  { key, check }: Watched,
  rests: ReturnType<typeof resting>,
  now: number,
) => !rests.has(key.store) && !(check && recent(check.at, now));

export type Tracker = ReturnType<typeof priceHistory>;

export function priceHistory(storage: Storage, now: () => number = Date.now) {
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of listeners)
      try {
        listener();
      } catch {
        // The value is saved: a screen's fault neither undoes that nor stops the others.
      }
  };

  // One job at a time. A job that fails gives its fallback.
  let last: Promise<unknown> = Promise.resolve();
  function queued<T>(job: () => Promise<T>, fallback: T): Promise<T> {
    const result = last.then(job).catch(() => fallback);
    last = result;
    return result;
  }

  async function load(ids: readonly string[]) {
    if (!ids.length) return new Map<string, Kept>();
    const pairs = await storage.multiGet(ids.map((id) => PREFIX + id));
    const found = new Map(pairs);
    return new Map(
      ids.map((id) => [id, parse(id, found.get(PREFIX + id) ?? null)]),
    );
  }

  /** The index, rebuilt from the values if it is gone or broken. Throws for a
   *  newer app's index, so that nothing of it is touched. */
  async function index(): Promise<Row[]> {
    const raw = await storage.getItem(INDEX);
    let saved: { v?: number; rows?: Row[] } | undefined;
    try {
      saved = JSON.parse(raw ?? "null") ?? undefined;
    } catch {}
    if ((saved?.v ?? 0) > 1) throw new Error("history from a newer app");
    if (saved?.v === 1 && Array.isArray(saved.rows)) return saved.rows;
    const keys = await storage.getAllKeys();
    const ids = keys
      .filter((key) => key.startsWith(PREFIX))
      .map((key) => key.slice(PREFIX.length));
    return [...(await load(ids))].map(([id, item]) =>
      typeof item === "object"
        ? [id, latest(item, now())?.at ?? 0, item.watched ? 1 : 0]
        : [id, 0, 0],
    );
  }

  /** Writes the changed items and drops what is over the cap. */
  async function write(rows: Row[], changed: Map<string, Item>) {
    const byId = new Map(rows.map((row) => [row[0], row]));
    for (const [id, item] of changed)
      byId.set(id, [id, now(), item.watched ? 1 : 0]);
    const all = [...byId.values()].sort((a, b) => b[2] - a[2] || b[1] - a[1]);
    const keep = all.slice(0, KEPT_LISTINGS);
    const over = all.slice(KEPT_LISTINGS);
    const gone: string[] = [];
    if (over.length) {
      const old = await load(over.map((row) => row[0]));
      for (const row of over)
        if (old.get(row[0]) === "newer") keep.push(row);
        else gone.push(row[0]);
    }
    // In this order a kill at any point leaves no value outside the index.
    if (gone.length) await storage.multiRemove(gone.map((id) => PREFIX + id));
    await storage.setItem(INDEX, JSON.stringify({ v: 1, rows: keep }));
    const dropped = new Set(gone);
    await storage.multiSet(
      [...changed]
        .filter(([id]) => !dropped.has(id))
        .map(([id, item]) => [PREFIX + id, JSON.stringify(item)]),
    );
    tell();
  }

  /** The items flagged as watched that still say so themselves. */
  async function watchedItems(rows: Row[]) {
    const items = await load(rows.filter((r) => r[2]).map((r) => r[0]));
    return [...items.values()].filter(
      (item): item is Item => typeof item === "object" && !!item.watched,
    );
  }

  /** Takes sightings into the items, then writes once. */
  async function take(offers: readonly Offer[]) {
    const rows = await index();
    const items = await load([...new Set(offers.map((o) => idOf(o.key)))]);
    const changed = new Map<string, Item>();
    let kept = 0;
    for (const offer of offers) {
      const id = idOf(offer.key);
      const known = items.get(id);
      // Also guards a listing already kept.
      const blank = fresh(offer);
      if (known === "newer" || !blank) continue;
      const item = known ?? blank;
      if (record(item, offer, now())) kept++;
      // A listing with nothing to say takes no room.
      else if (!known) continue;
      describe(item, offer);
      items.set(id, item);
      changed.set(id, item);
    }
    if (changed.size) await write(rows, changed);
    return kept;
  }

  /** Changes one listing, if it is there and ours. */
  const edit = (key: ListingKey, change: (item: Item) => void) =>
    queued(async () => {
      const id = idOf(key);
      const rows = await index();
      const item = (await load([id])).get(id);
      if (typeof item !== "object") return null;
      change(item);
      await write(rows, new Map([[id, item]]));
      return item;
    }, null);

  /** The listing whose page is being read now. */
  let reading: string | undefined;

  const view = (item: Item): Watched => {
    const { current, soldOutAt, signedIn } = story(item, now());
    const check = item.check;
    return {
      key: item.key,
      addedAt: new Date(item.watched?.at ?? 0).toISOString(),
      title: item.title,
      imageUrl: item.imageUrl,
      targetPaise: item.watched?.targetPaise ?? null,
      current,
      soldOutAt,
      signedIn,
      check: check
        ? {
            at: new Date(check.at).toISOString(),
            state:
              check.ok === null
                ? reading === idOf(item.key)
                  ? "checking"
                  : "cut-short"
                : check.ok
                  ? "ok"
                  : "failed",
            why: check.why ?? null,
          }
        : null,
      fall: standing(item, now()),
    };
  };

  /** Newest first; null when the history can't be read. */
  const watched = () =>
    queued<Watched[] | null>(
      async () =>
        (await watchedItems(await index()))
          .sort((a, b) => (b.watched?.at ?? 0) - (a.watched?.at ?? 0))
          .map(view),
      null,
    );

  async function round(readProduct: ReadProduct, turn: () => Promise<void>) {
    offline = false;
    const fallen: Watched[] = [];
    const list = (await watched()) ?? [];
    const rests = resting(list, now());
    const stopped = new Set<string>();
    // Longest unchecked first, so a stopped round doesn't always starve the same.
    list.sort((a, b) => (a.check?.at ?? "").localeCompare(b.check?.at ?? ""));
    for (const listed of list) {
      const { key } = listed;
      if (stopped.has(key.store) || !isDue(listed, rests, now())) continue;
      // Before the mark: an app closed while it waits has cost no look.
      await turn();
      // Marked before the read: with no mark saved, no page is read.
      let old: Item["check"];
      const before = await edit(key, (it) => {
        // Unwatched since the round began.
        if (!it.watched) return;
        old = it.check;
        it.check = { at: now(), ok: null };
      });
      if (!before?.watched) continue;
      reading = idOf(key);
      // A read that breaks may have loaded the page: only a reader that says
      // "offline" itself gets the old mark back.
      const read = await readProduct(key).catch(
        (): ProductRead => ({ state: "unreached", why: "timeout" }),
      );
      // Offline: nothing more is tried.
      if (read.state === "unreached" && read.why === "offline") {
        await edit(key, (it) => {
          if (old) it.check = old;
          else delete it.check;
        });
        offline = true;
        break;
      }
      // The mark stays as it is: the look was cut short.
      if (read.state === "unreached" && read.why === "groceries") break;
      if (read.state !== "ok" && read.state !== "empty") stopped.add(key.store);
      const offer =
        read.state === "ok"
          ? read.data.offers.find((o) => idOf(o.key) === idOf(key))
          : undefined;
      if (offer) await queued(() => take([offer]), 0);
      const item = await edit(key, (it) => {
        const ok = !!offer && (priced(offer) || offer.inStock === false);
        it.check = { at: now(), ok };
        if (!ok) it.check.why = read.state === "ok" ? "empty" : read.state;
      });
      // The read may have been saved by the caller too: compare with before,
      // line by line, so that signing in or out is no news.
      const seen = latest(item ?? undefined, now());
      const had = seen && before.lines[seen.name]?.fall;
      const fall = item?.watched && standing(item, now());
      // A new fall, or the one already told now at the target.
      if (fall && (!had || fall.targetAt !== had.targetAt))
        fallen.push(view(item));
    }
    return fallen;
  }

  let checking: Promise<Watched[]> | undefined;
  /** The last round ended for want of a connection. */
  let offline = false;

  return {
    /** Gives the number of sightings kept. Never rejects. */
    save: (offers: readonly Offer[]) => queued(() => take(offers), 0),
    /** Null when the history can't be read. */
    read: (key: ListingKey) =>
      queued(async () => {
        const item = (await load([idOf(key)])).get(idOf(key));
        await index();
        return item === "newer" ? null : story(item, now());
      }, null),
    watch(offer: Offer, targetPaise: number | null = null) {
      return queued<"watched" | "full" | "failed">(async () => {
        const id = idOf(offer.key);
        const rows = await index();
        const known = (await load([id])).get(id);
        const blank = fresh(offer);
        if (known === "newer" || !blank) return "failed";
        const item = known ?? blank;
        if (!item.watched && (await watchedItems(rows)).length >= WATCH_LIMIT)
          return "full";
        record(item, offer, now());
        describe(item, offer);
        const before = item.watched;
        item.watched = {
          at: before?.at ?? now(),
          targetPaise: targetPaise ?? before?.targetPaise ?? null,
        };
        for (const line of Object.values(item.lines)) {
          const last = lastPrice(line);
          if (!line.base && last) line.base = last;
        }
        // The same target has had its notice already.
        if (before?.told && item.watched.targetPaise === before.targetPaise)
          item.watched.told = true;
        await write(rows, new Map([[id, item]]));
        return "watched";
      }, "failed");
    },
    unwatch: async (key: ListingKey) =>
      (await edit(key, (item) => {
        // The mark of the last look stays: watched again, its 6 hours go on.
        delete item.watched;
        for (const line of Object.values(item.lines)) {
          delete line.fall;
          delete line.base;
        }
      })) !== null,
    watched,
    /** Calls `listener` after each change; gives back the way to stop that. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** What the round on opening is doing, or how the last one ended. */
    status: (): "checking" | "offline" | "idle" =>
      checking ? "checking" : offline ? "offline" : "idle",
    /** Looks at each watched product once, one after another. Gives the ones
     *  whose price has just fallen. `turn` resolves when the next look may start. */
    checkWatched(
      readProduct: ReadProduct,
      turn = () => Promise.resolve(),
    ): Promise<Watched[]> {
      checking ??= round(readProduct, turn)
        .catch(() => [])
        .finally(() => {
          checking = undefined;
          reading = undefined;
          tell();
        });
      return checking;
    },
  };
}
