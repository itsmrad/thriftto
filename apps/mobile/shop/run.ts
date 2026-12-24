import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AmazonRead } from "@thriftto/capture";
import { readShopLink } from "@thriftto/core/links";
import {
  type ListingKey,
  type Offer,
  pageReadSchema,
} from "@thriftto/core/shop";
import { type Adapter, pageAnswerSchema } from "@thriftto/core/source";
import { randomUUID } from "expo-crypto";
import { pageScripts, sources } from "../capture.bundle.ts";
import { createLimiter } from "../engine/limiter.ts";

/** One shop. A second one is a `<name>-source.ts` and a `<name>-inject.ts` beside Amazon's. */
export type ShopSource = Adapter & {
  name: string;
  /** Hosts of its product pictures. One from elsewhere is not shown. */
  pictures: readonly string[];
  /** Nothing: the shop can't be searched for these words. */
  search: (words: string) => string | undefined;
  product: (id: string) => string;
  /** The page at `href` is the one asked for, perhaps under a longer address. */
  shows: (asked: string, href: string) => boolean;
};
export type ShopRead =
  | Exclude<AmazonRead, { state: "blocked" | "needs-user" }>
  | { state: "blocked"; retryAt: string }
  | { state: "needs-user"; why: "sign-in" }
  | { state: "needs-user"; why: "check"; retryAt: string }
  | { state: "unreached"; why: "offline" | "timeout" | "groceries" };
/** Ended for a grocery search. It loads again after it. */
type GaveWay = { state: "gave-way" };
type Answer =
  | Exclude<ShopRead, { retryAt: string }>
  | { state: "blocked" }
  | { state: "needs-user"; why: "check" }
  | GaveWay;
type PageKind = "search" | "product";
export type Load = {
  id: string;
  source: ShopSource;
  page: PageKind;
  url: string;
  end: (answer: Answer) => void;
};

export const shops = (sources as readonly Adapter[]).filter(
  (source): source is ShopSource => source.mode === "shopping",
);
export const LOAD_MS = 30_000;
/** Loads for one tap: the first, and two more after grocery searches. */
const MAX_LOADS = 3;
const MAX_MESSAGE = 1_000_000;

// Only this screen's pages count here: Amazon Now loads its own pages on the same site.
export const limiter = createLimiter({
  storage: {
    read: () => AsyncStorage.getItem("thriftto:shop-pauses"),
    write: (value) => AsyncStorage.setItem("thriftto:shop-pauses", value),
  },
});

let loads: readonly Load[] = [];
const listeners = new Set<() => void>();
function show(next: readonly Load[]) {
  loads = next;
  for (const listener of listeners) listener();
}
export const mountedLoads = () => loads;
export function onLoads(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

let busy = false;
let inFront = false;
/** Reads the user asked for that have not ended. */
let asking = 0;
/** The page the price tracker's round reads. It gives way to all others. */
let looking: AbortController | undefined;
let waiting: (() => void)[] = [];
const quiet = () => inFront && !busy && !asking;
function settle() {
  if (!quiet()) return looking?.abort();
  const go = waiting;
  waiting = [];
  for (const next of go) next();
}
/** Shop is what the user looks at: its tab is in front, and so is the app. */
export function setInFront(next: boolean) {
  inFront = next;
  settle();
}
/** Resolves when Shop is in front and neither the user nor the groceries wait for a page. */
export async function myTurn() {
  while (!quiet()) await new Promise<void>((go) => waiting.push(go));
}

/** While the groceries search, no page starts and those being read are ended. */
export function giveWay(next: boolean) {
  if (next === busy) return;
  busy = next;
  limiter.set({ active: !busy });
  if (busy) for (const load of loads) load.end({ state: "gave-way" });
  settle();
}

/** The one result of a page. It never rejects, and only a grocery search makes it load again. */
export async function readPage(
  ...asked: Parameters<typeof loadPage>
): Promise<ShopRead> {
  asking++;
  settle();
  try {
    for (let load = 0; load < MAX_LOADS; load++) {
      const read = await loadPage(...asked);
      if (read.state !== "gave-way") return read;
    }
    return { state: "unreached", why: "groceries" };
  } finally {
    asking--;
    settle();
  }
}

function loadPage(
  source: ShopSource,
  page: PageKind,
  url: string,
  signal?: AbortSignal,
) {
  return new Promise<ShopRead | GaveWay>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    let slot: { release: () => void } | undefined;
    const finish = (read: () => ShopRead | GaveWay) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", quit);
      show(loads.filter((load) => load !== mine));
      // First the pause, then the place: the next read of this shop must find it paused.
      const result = read();
      slot?.release();
      resolve(result);
    };
    const time = (at: number) => new Date(at).toISOString();
    const quit = () => finish(() => ({ state: "unreached", why: "timeout" }));
    const mine: Load = {
      id: randomUUID(),
      source,
      page,
      url,
      end: (answer) =>
        finish(() => {
          if (answer.state === "blocked")
            return {
              state: "blocked",
              retryAt: time(limiter.pause(source.site)),
            };
          // A check is a refusal too. Finishing it doesn't end the pause, so the time is said.
          if (answer.state === "needs-user" && answer.why === "check")
            return { ...answer, retryAt: time(limiter.pause(source.site)) };
          if (answer.state === "ok" || answer.state === "empty")
            limiter.good(source.site);
          return answer;
        }),
    };
    if (signal?.aborted) return quit();
    signal?.addEventListener("abort", quit);
    slot = limiter.acquire(source, "read", {
      start() {
        timer = setTimeout(quit, LOAD_MS);
        show([...loads, mine]);
      },
      stop: quit,
      refused: (retryAt) =>
        finish(() => ({ state: "blocked", retryAt: time(retryAt) })),
    });
    if (done) slot.release();
  });
}

/** What the app puts into a page of the shop. The code goes to no other host. */
export function pageCode({ id, source, page }: Load) {
  return `(()=>{if(window!==top||location.protocol!=="https:"||!${JSON.stringify(source.hosts)}.includes(location.hostname))return;
const thriftto=${JSON.stringify({ id, page })};
${pageScripts[source.id] ?? ""}
})();true;`;
}

function onHost(hosts: readonly string[], href: string) {
  const url = URL.parse(href);
  return (
    url?.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    hosts.includes(url.hostname)
  );
}
export const onShop = (source: ShopSource, href: string) =>
  onHost(source.hosts, href);

/** The address and the key are of one product. */
function names({ key, url }: Offer) {
  const link = readShopLink(url);
  return (
    link.status === "product" &&
    link.store === key.store &&
    link.productId === key.storeProductId
  );
}

const answerSchema = pageAnswerSchema(pageReadSchema);
const misread = (code: string): Answer => ({ state: "changed", code });

/**
 * Checks a message from the page. `undefined`: not from our script, so it counts for nothing.
 * `sender` is the page's address, on Android only its origin.
 */
export function pageAnswer(
  load: Load,
  sender: string,
  message: string,
  now = new Date(),
): Answer | undefined {
  const { source, page, url } = load;
  if (!onShop(source, sender)) return;
  if (message.length > MAX_MESSAGE) return misread("tooLong");
  let said: { id?: unknown; href?: unknown; answer?: unknown } | null;
  try {
    said = JSON.parse(message);
  } catch {
    return;
  }
  if (said?.id !== load.id) return;
  const parsed = answerSchema.safeParse(said.answer);
  if (!parsed.success) return misread("badAnswer");
  const answer = parsed.data;
  const at = now.toISOString();
  switch (answer.state) {
    case "needs-user":
      return answer.why === "sign-in" || answer.why === "check"
        ? { state: "needs-user", why: answer.why }
        : misread("badAnswer");
    case "closed":
      return misread("badAnswer");
    case "blocked":
    case "changed":
      return answer;
  }
  if (
    typeof said.href !== "string" ||
    !onShop(source, said.href) ||
    !source.shows(url, said.href)
  )
    return misread("otherPage");
  if (answer.state === "empty")
    return page === "search" ? { state: "empty", at } : misread("badAnswer");
  const { offers } = answer.data;
  const ids = new Set(offers.map((offer) => offer.key.storeProductId));
  if (
    !offers.length ||
    ids.size !== offers.length ||
    offers.some(
      (offer) =>
        offer.key.store !== source.id ||
        !names(offer) ||
        offer.seen.page !== page ||
        offer.seen.by !== "this-phone" ||
        (page === "product" && !source.shows(url, offer.url)),
    )
  )
    return misread("badAnswer");
  return {
    state: "ok",
    at,
    data: {
      ...answer.data,
      offers: offers.map((offer) => ({
        ...offer,
        imageUrl:
          offer.imageUrl && onHost(source.pictures, offer.imageUrl)
            ? offer.imageUrl
            : null,
        seen: { ...offer.seen, at },
      })),
    },
  };
}

/** The shop's own page of a product, or nothing for a link that isn't one. */
export function productLink(href: string) {
  const link = readShopLink(href);
  return link.status === "product" ? link.url : undefined;
}

/** The shop and the page of a product, while the app still knows both. */
export function pageOf(key: ListingKey) {
  const source = shops.find((shop) => shop.id === key.store);
  const url = source && productLink(source.product(key.storeProductId));
  return url ? { source, url } : undefined;
}
const BAD_KEY: ShopRead = { state: "changed", code: "badKey" };

/** A product the user opened. It needs `<ShopPages />` on screen, which `<Shopping />` brings. */
export async function readProduct(
  key: ListingKey,
  signal?: AbortSignal,
): Promise<ShopRead> {
  const page = pageOf(key);
  return page ? readPage(page.source, "product", page.url, signal) : BAD_KEY;
}

/** For the price tracker's round: it waits for its turn, and again when others come in between. */
export async function readWatched(key: ListingKey): Promise<ShopRead> {
  const page = pageOf(key);
  if (!page) return BAD_KEY;
  for (let load = 0; load < MAX_LOADS; load++) {
    await myTurn();
    looking = new AbortController();
    const { signal } = looking;
    const read = await loadPage(page.source, "product", page.url, signal);
    const cut = read.state === "unreached" && signal.aborted;
    if (read.state !== "gave-way" && !cut) return read;
  }
  return { state: "unreached", why: "groceries" };
}
