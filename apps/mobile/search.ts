import {
  asAddress,
  NOW_HOME,
  nowListing,
  STILL_LOADING,
  searchDestinations,
} from "./bridge.ts";
import {
  acceptCapture,
  COMPARED,
  type HoursOnly,
  isHoursOnly,
  mediaUrl,
  PROVIDERS,
  type Provider,
  pageProvider,
  type ReviewItem,
  STORES,
  toJsonl,
  type UploadResult,
  unsentObservations,
} from "./capture.ts";
import { closedMinutes } from "./minutes-hours.ts";
import { sensitivePath } from "./paths.ts";
import { CONTAINERS, SPELLINGS } from "./product-words.ts";
import { packKey } from "./quotes.ts";

export const ADDRESS_PAGES: Partial<Record<Provider, string>> = {
  "amazon-now": NOW_HOME,
  "flipkart-minutes":
    "https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL",
};

// Done reads no sign-in or check page, at any depth, and no account page at the start of the path.
const UNREAD =
  /^\/(?:account|my-account|profile|ap|ax|errors)(?:\/|$)|\/(?:log-?in|sign-?in|sign-?up|register|auth|captcha|challenge)(?:\/|$)/i;

/** Whether Done may read this page, which the store moved on to by itself. */
export function doneReads(
  provider: Provider,
  href: string,
  addressUrl: string,
) {
  const url = URL.parse(href);
  const home = URL.parse(addressUrl);
  if (!url || url.origin !== home?.origin || url.username || url.password)
    return false;
  // The rest of these two sites is another shop, with a place of its own.
  if (
    (provider === "flipkart-minutes" &&
      url.searchParams.getAll("marketplace").join() !== "HYPERLOCAL") ||
    (provider === "instamart" && !/^\/instamart(?:\/|$)/.test(url.pathname))
  )
    return false;
  // A route after "#" is a page of its own, on the address page too.
  const route = /^#!?(\/.*)/.exec(url.hash)?.[1];
  if (
    route &&
    (UNREAD.test(route) || sensitivePath(new URL(route, url.origin).href))
  )
    return false;
  if (
    url.pathname === home.pathname ||
    (provider === "flipkart-minutes" &&
      url.pathname === "/hyperlocal-preview-page")
  )
    return true;
  // Payment, cart and order pages are the sensitive ones.
  return !UNREAD.test(url.pathname) && !sensitivePath(href);
}

export function minutesFallback(href: string, status: number) {
  if (status !== 404) return;
  const query = URL.parse(href)?.searchParams.get("q");
  if (!query || href !== searchUrl("flipkart-minutes", query)) return;
  return `https://www.flipkart.com/hyperlocal/pr?q=${asAddress(encodeURIComponent(query))}&marketplace=HYPERLOCAL&sid=search.flipkart.com`;
}

/**
 * Public route patterns. Only automatic providers are offered for connected search.
 * Sources are public pages that link to the pattern.
 */
export const SEARCH_PAGES: Record<
  Provider,
  { url: (query: string) => string; source: string; verified: false }
> = {
  blinkit: {
    url: (q) => `https://blinkit.com/s/?q=${q}`,
    source:
      "Saved Blinkit listing canonical https://blinkit.com/s/ and public links like https://blinkit.com/s/?q=Huckleberry",
    verified: false,
  },
  zepto: {
    url: (q) => `https://www.zepto.com/search?query=${q}`,
    source:
      "Saved Zepto listing canonical https://www.zepto.com/search; browse.sh zepto.com search skill",
    verified: false,
  },
  instamart: {
    url: (q) => `https://www.swiggy.com/instamart/search?query=${q}`,
    source:
      "Public outgoing link https://www.swiggy.com/instamart/search?query=Ekvee (urlscan.io)",
    verified: false,
  },
  bigbasket: {
    // With an order and a page named, the page asks for its list once more by itself: the document's first cards can
    // belong to a store hours away, the second ones to the nearest (seen 25 Dec 2026).
    url: (q) =>
      `https://www.bigbasket.com/ps/?q=${q}&sorted_on=relevance&page=1`,
    source:
      "Commonly linked BigBasket /ps/?q= search path; no first-party link found",
    verified: false,
  },
  "amazon-now": {
    url: () => NOW_HOME,
    source: "Amazon Now storefront search control; no query URL.",
    verified: false,
  },
  "flipkart-minutes": {
    url: (q) => `https://www.flipkart.com/search?q=${q}&marketplace=HYPERLOCAL`,
    source:
      "Public example https://www.flipkart.com/search?q=atta&marketplace=HYPERLOCAL (apify.com Flipkart Minutes docs)",
    verified: false,
  },
  jiomart: {
    url: (q) => `https://www.jiomart.com/products?q=${q}`,
    source:
      "JioMart desktop search form and saved rendered results at /products?q=milk",
    verified: false,
  },
};

export const MAX_PARALLEL = 7;
export const PRODUCTION_PARALLEL = 2;
// Keep the delivery pickers apart, including on a manual Instamart resync.
// Unrelated stores can use the other slot without changing queue or retry order.
const separatePickers = new Set<Provider>([
  "bigbasket",
  "jiomart",
  "flipkart-minutes",
  "instamart",
]);

export function activeSyncStores(queue: readonly Provider[]) {
  const active = queue.slice(0, PRODUCTION_PARALLEL);
  // JioMart's location check stays alone, as it did before this branch.
  if (active.includes("jiomart")) return active.slice(0, 1);
  return active.filter((store) => separatePickers.has(store)).length > 1
    ? active.slice(0, 1)
    : active;
}

export const STORE_TIMEOUT_MS = 15_000;
export const SETTLE_MS = 8_000;
const SLOW_STORES: Partial<Record<Provider, number>> = {
  zepto: 20_000,
  instamart: 20_000,
  "amazon-now": 30_000,
  jiomart: 30_000,
  // Their first products have come later than 20 s after the search.
  bigbasket: 30_000,
  // Its page has ended 17.8 s after the opening, and its products come after that.
  blinkit: 30_000,
};
export const storeTimeout = (provider: Provider) =>
  SLOW_STORES[provider] ?? STORE_TIMEOUT_MS;
/** How long a background search page waits for cards after document end. */
export const settleMs = (provider: Provider) =>
  SETTLE_MS + storeTimeout(provider) - STORE_TIMEOUT_MS;
/** A page that has begun may stay open this long in all, beside the stores after it. */
export const LATE_PAGE_MS = 120_000;
let latePlace: { close: () => void } | undefined;
/** The one place in the app for a page beside the two that work. Returns its release, or nothing if it's taken. */
export function takeLatePlace(close: () => void) {
  if (latePlace) return;
  const place = { close };
  latePlace = place;
  return () => {
    if (latePlace === place) latePlace = undefined;
  };
}
export const closeLatePage = () => latePlace?.close();
export const CONNECTED_KEY = "thriftto.storeAccess";
export const KEPT_KEY = "thriftto.keptObservations";
const MAX_KEPT = 500;

export const QUERY_SIZE =
  /\b\d+(?:\.\d+)?\s*(?:kg|g|gm|gms|grams?|l|ltr|litres?|ml|pcs?|pieces?)\b/i;

/** A store may write two spaces as one, so none are sent. */
const oneSpaced = (text: string) => text.trim().replace(/\s+/g, " ");

export function searchUrl(provider: Provider, query: string) {
  const whole = oneSpaced(query);
  const terms =
    provider === "zepto" ? oneSpaced(whole.replace(QUERY_SIZE, " ")) : whole;
  return SEARCH_PAGES[provider].url(
    asAddress(encodeURIComponent(/\p{L}/u.test(terms) ? terms : whole)),
  );
}

export function searchTarget(provider: Provider, query: string) {
  const url = searchUrl(provider, query);
  return provider === "amazon-now"
    ? { url, storefrontQuery: oneSpaced(query) }
    : { url };
}

const SIZES = new RegExp(
  `\\b(?:\\d+\\s*[x×]\\s*)?${QUERY_SIZE.source.replace("\\b", "")}|\\bpac?k of \\d+\\b`,
  "gi",
);
const spelled = (word: string) => {
  const lower = word.toLowerCase();
  return Object.hasOwn(SPELLINGS, lower) ? (SPELLINGS[lower] ?? lower) : lower;
};
const wordsIn = (text: string) =>
  text
    .split(/[\s()[\]{}|]+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[,;:.–-]+$/gu, ""))
    .filter(Boolean);
const isContainer = (word = "") => Object.hasOwn(CONTAINERS, spelled(word));
/** The user's words as they are sent: no store needs brackets, and an address with them may be written in another way. */
const withoutBrackets = (query: string) =>
  query
    .replace(/[()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim() || query;
/**
 * A store's own name for a product as a search for it at every store: without brackets, sizes and what it comes in, as
 * others write those differently, and each word once. The brand and every other word stay. A container stands alone in
 * brackets, or at the end if it can't be the product there: a water bottle and a face pack can.
 */
export function searchText(label: string) {
  const words = wordsIn(
    label
      .replace(SIZES, " ")
      .replace(/[([][^()[\]]*[)\]]/g, (part) =>
        wordsIn(part).every(isContainer) ? " " : part,
      ),
  );
  for (;;) {
    const [before, last] = [words.at(-2), words.at(-1)].map((word) =>
      spelled(word ?? ""),
    );
    const packed = CONTAINERS[last ?? ""] === "" && before === "tetra";
    if (!packed && !["tetra", "brick", "pouch", "carton"].includes(last ?? ""))
      break;
    words.pop();
  }
  const once = new Map(words.map((word) => [spelled(word), word]));
  return [...once.values()].join(" ") || label.trim();
}

export function parseConnected(raw: string | null): Provider[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value)
      ? PROVIDERS.filter((provider) => value.includes(provider))
      : [];
  } catch {
    return [];
  }
}

type Closed = NonNullable<ReturnType<typeof closedMinutes>>;
export type Connection = "connected" | "address" | "login" | "retry" | Closed;
export type Connections = Partial<Record<Provider, Connection>>;

export function openStoreCount(states: Connections) {
  return (
    COMPARED.length - Number(typeof states["flipkart-minutes"] === "object")
  );
}

export function initialConnection(_provider: Provider): Connection {
  return "address";
}

export function setupPage(
  provider: Provider,
  access: Connection = initialConnection(provider),
) {
  const address =
    access === "address" ||
    access === "connected" ||
    (access === "retry" && initialConnection(provider) === "address");
  return {
    provider,
    uri: (address && ADDRESS_PAGES[provider]) || STORES[provider].start,
    mode: address ? ("address" as const) : ("connect" as const),
  };
}

export function connectionState(result: StoreResult): Connection {
  if (result.status === "closed") return result;
  if (
    result.status === "found" &&
    result.items.some((item) => Number(item.priceInr) > 0)
  )
    return "connected";
  // Nothing quick for the check's one search is no fault of the set-up.
  if (result.status === "no_results" && result.says) return "connected";
  if (result.status === "attention") {
    if (result.reason === "quickService") return "connected";
    if (result.reason === "location") return "address";
    if (result.reason === "login") return "login";
  }
  return "retry";
}

export function restoreConnections(
  raw: string | null,
  verified: string | null,
  legacy: string | null,
  scope?: string,
): Connections {
  const states: Connections = {};
  if (raw === null) {
    for (const provider of parseConnected(legacy)) states[provider] = "retry";
    for (const provider of parseConnected(verified))
      states[provider] = "connected";
    return states;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return states;
    const stored = (value as { scope?: unknown }).scope;
    if (stored !== undefined && stored !== scope) {
      if (typeof stored !== "string" || !scope) return states;
      const old = JSON.parse(stored);
      if (!Array.isArray(old) || old[0] !== scope) return states;
    }
    for (const provider of PROVIDERS) {
      const state = (value as Record<string, unknown>)[provider];
      if (
        state === "connected" ||
        state === "address" ||
        state === "login" ||
        state === "retry"
      )
        states[provider] =
          state === "login" &&
          (provider === "flipkart-minutes" || provider === "amazon-now")
            ? "address"
            : state;
      else if (
        provider === "flipkart-minutes" &&
        state &&
        typeof state === "object" &&
        "opens" in state &&
        typeof state.opens === "string" &&
        "until" in state
      ) {
        const closed = closedMinutes(`closed:${state.opens}`, new Date());
        // Open again since: it needs a check, but stays known.
        states[provider] =
          closed && closed.until === state.until
            ? closed
            : initialConnection(provider);
      }
    }
  } catch {
    return {};
  }
  return states;
}

/** A page a hidden WebView loads once: a store search, or one item's add-to-cart. */
export type Job =
  | {
      id: string;
      kind: "search";
      provider: Provider;
      url: string;
      storefrontQuery?: string;
    }
  | {
      id: string;
      kind: "cart";
      provider: Provider;
      url: string;
      productId: string;
      label?: string;
      pack?: string;
      searchOnly?: true;
      quantity: number;
      priceInr: string;
    };

export type JobEvent =
  | {
      type: "message";
      data: string;
      url: string;
      readback?: true;
      /** Sent with the code that only our script knows, and that it uses before its first tap only. */
      untapped?: true;
      listingUrl?: string;
      /** The page surely shows another place. */
      away?: true;
    }
  | {
      type: "loading";
      url: string;
      switched?: true;
      /** The store is changing its delivery address by itself. */
      moved?: true;
      /** The page itself has begun: not a new load. */
      alive?: true;
    }
  | {
      type: "error";
      url: string;
      statusCode?: number;
      reason?: "blocked" | "captcha" | "navigation" | "location" | "login";
    };

export function searchNavigation(provider: Provider, href: string) {
  if (sensitivePath(href)) return false;
  if (pageProvider(href) === provider) return true;
  const url = URL.parse(href);
  return (
    provider === "blinkit" &&
    url?.origin === "https://www.blinkit.com" &&
    !url.username &&
    !url.password
  );
}

function diagnosticPath(provider: Provider, href: string) {
  if (provider === "amazon-now" && href === NOW_HOME)
    return "www.amazon.in/tez/browse/home";
  const url = URL.parse(href);
  if (!url || !searchNavigation(provider, href)) return "route unavailable";
  const path = url.pathname;
  const safe =
    /^\/(?:s|ps|products|search|tez\/browse|instamart\/search|login|signin|sign-in|account\/login|ap\/signin|captcha|challenge)?\/?$/i.test(
      path,
    );
  return (
    url.hostname +
    (safe ? path : path.startsWith("/search/") ? "/search/…" : "/…")
  );
}

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const ends = new WeakMap<Job, number>();
/** When the job's time runs out, in epoch ms. It belongs to the job, so a page loaded again keeps it. */
export const jobEnds = (job: Job) => ends.get(job);

export function runJobs<T>(options: {
  jobs: readonly Job[];
  /** `late` is one of `active`, but it no longer counts as working. */
  mount: (active: readonly Job[], late?: Job) => void;
  settle: (job: Job, event: JobEvent) => T | undefined;
  timeout: (job: Job) => T;
  update: (job: Job, result: T, late?: boolean) => void;
  /**
   * At its time limit a page stays open in the late place: up to LATE_PAGE_MS, or twice its limit if it hasn't begun.
   * With that place taken, one page that has begun keeps its own, up to twice its limit. No page is opened for this.
   * One that hadn't begun at its limit leaves the late place when another that had needs it.
   */
  late?: boolean;
  /** The user waits for this store alone: a page with a sign of life keeps its place just as long. */
  patient?: boolean;
  /** The store is changing its delivery address by itself, so its place is no longer known. */
  moved?: ((job: Job) => void) | undefined;
  /** Once, when nothing works any more. A late page may still be open. */
  done: (results: ReadonlyMap<string, T>) => void;
  timeoutMs?: number;
  timers?: Timers;
  parallel?: number;
  abort?: (result: T) => boolean;
  /** A result after which that store's waiting jobs are dropped; the others go on. */
  refused?: (result: T) => boolean;
  /** The store's page shows another place. Its waiting jobs are dropped at once; the others go on. */
  away?: ((job: Job) => void) | undefined;
}) {
  const timers = options.timers ?? realTimers;
  const queue = [...options.jobs];
  type Run = {
    job: Job;
    timer: unknown;
    switched?: true;
    alive?: true;
    /** What the reader had to say so far. */
    last?: T;
    /** It is past its limit. */
    extended?: true;
    /** It hadn't begun at its limit. */
    tardy?: true;
    /** Set while the page is the late one. */
    release?: (() => void) | undefined;
  };
  const active = new Map<string, Run>();
  const results = new Map<string, T>();
  let stopped = false;
  let told = false;

  function drop(provider: Provider) {
    for (let i = queue.length - 1; i >= 0; i--)
      if (queue[i]?.provider === provider) queue.splice(i, 1);
  }

  /** `outside`: closed by the app, not by its own answer or time. Nothing else changes its place then. */
  function finish(id: string, result: T, outside = false) {
    const run = active.get(id);
    if (!run || stopped) return;
    timers.clear(run.timer);
    run.release?.();
    active.delete(id);
    results.set(id, result);
    options.update(run.job, result, !!run.release);
    if (options.abort?.(result)) queue.length = 0;
    if (options.refused?.(result)) drop(run.job.provider);
    fill(outside);
  }

  const limitMs = (job: Job) => options.timeoutMs ?? storeTimeout(job.provider);

  function limit(job: Job) {
    const ms = limitMs(job);
    ends.set(job, Date.now() + ms);
    return timers.set(() => expire(job, ms), ms);
  }

  const spent = (job: Job) =>
    limitMs(job) - ((ends.get(job) ?? 0) - Date.now());

  const lateRun = () => [...active.values()].find((run) => run.release);
  /** The one page past its limit that still has a working place. */
  const keptRun = () =>
    [...active.values()].find((run) => run.extended && !run.release);
  const place = (job: Job) =>
    takeLatePlace(() => finish(job.id, options.timeout(job), true));

  /** `run` gets the late place of `other`, which goes on in the working place or ends. */
  function takeOver(run: Run, other: Run, goesOn: boolean) {
    other.release?.();
    other.release = undefined;
    run.release = place(run.job);
    if (goesOn) extend(other);
    else finish(other.job.id, options.timeout(other.job));
  }

  /** A page past its limit, `ms` after its opening, gets the rest of its longer time. */
  function extend(run: Run, ms = spent(run.job)) {
    const { job } = run;
    const all =
      run.alive && (run.release || options.patient)
        ? LATE_PAGE_MS
        : Math.min(LATE_PAGE_MS, 2 * limitMs(job));
    timers.clear(run.timer);
    run.timer = timers.set(
      () => {
        const late = options.late ? lateRun() : undefined;
        if (late?.tardy && late !== run && !run.tardy) {
          takeOver(run, late, false);
          return extend(run);
        }
        // Closed while it still loads: its reader's word so far is no answer.
        finish(job.id, options.timeout(job));
      },
      Math.max(0, all - ms),
    );
  }

  function begun(run: Run) {
    if (run.alive) return;
    run.alive = true;
    if (run.extended) extend(run);
  }

  /** `ms` after its opening the page has shown nothing yet: at its limit, or when its reader says so. */
  function expire(job: Job, ms: number) {
    const run = active.get(job.id);
    if (!run) return;
    if (!run.alive) run.tardy = true;
    if (options.late) {
      // One page is kept at most, so that another place stays free for the stores that wait.
      const stays =
        !!run.alive &&
        !keptRun() &&
        (!queue.length || (options.parallel ?? MAX_PARALLEL) > 1);
      run.release = place(job);
      const other = run.release ? undefined : lateRun();
      // Instamart is known to be slow, so it needs the longer wait.
      if (
        other &&
        run.alive &&
        (job.provider === "instamart" || (other.tardy && !stays))
      )
        takeOver(run, other, !!other.alive && stays);
      if (!run.release && !stays)
        return finish(job.id, run.last ?? options.timeout(job));
    } else if (
      !options.patient ||
      // These pages may begin only after that. Until they do they get twice the limit, then the longer time.
      (!run.alive && !["bigbasket", "jiomart"].includes(job.provider))
    )
      return finish(job.id, run.last ?? options.timeout(job));
    run.extended = true;
    extend(run, ms);
    // A page that keeps its place changes nothing: mounting an add again would forget that it may have tapped.
    if (run.release) fill();
  }

  function fill(outside = false) {
    const kept = options.late && !outside ? keptRun() : undefined;
    if (kept) {
      kept.release = place(kept.job);
      if (kept.release) extend(kept);
    }
    const late = lateRun()?.job;
    const working = () => active.size - Number(!!late);
    while (working() < (options.parallel ?? MAX_PARALLEL)) {
      // One page per store: a refusal must be known before that store is asked again.
      const busy = new Set([...active.values()].map((run) => run.job.provider));
      const next = queue.findIndex((job) => !busy.has(job.provider));
      if (next < 0) break;
      const [job] = queue.splice(next, 1) as [Job];
      active.set(job.id, { job, timer: limit(job) });
    }
    options.mount(
      [...active.values()].map((run) => run.job),
      late,
    );
    if (working() || queue.length) return;
    stopped = !late;
    if (!told) {
      told = true;
      options.done(results);
    }
  }

  fill();
  return {
    event(id: string, event: JobEvent) {
      const run = active.get(id);
      if (!run) return;
      if (
        event.type === "loading" &&
        event.switched &&
        !run.switched &&
        !run.extended &&
        (run.job.kind === "cart" ||
          run.job.provider === "flipkart-minutes" ||
          run.job.provider === "amazon-now") &&
        event.url === run.job.url
      ) {
        run.switched = true;
        timers.clear(run.timer);
        run.timer = limit(run.job);
      }
      // Said at once: the search may be stopped before it has a result.
      if (event.type === "loading" && event.moved) options.moved?.(run.job);
      if (event.type === "message" && event.away) {
        drop(run.job.provider);
        options.away?.(run.job);
      }
      if (event.type === "loading" && event.alive) begun(run);
      const unfinished =
        event.type === "message" && event.data.startsWith(STILL_LOADING);
      const result = options.settle(
        run.job,
        unfinished
          ? { ...event, data: event.data.slice(STILL_LOADING.length) }
          : event,
      );
      if (result === undefined) return;
      if (!unfinished || !(options.late || options.patient))
        return finish(id, result);
      begun(run);
      run.last = result;
      if (run.extended) return;
      timers.clear(run.timer);
      expire(run.job, spent(run.job));
    },
    /** Closes this store's page and says nothing of it. The other stores go on. */
    end(provider: Provider) {
      if (stopped) return;
      drop(provider);
      for (const [id, run] of active)
        if (run.job.provider === provider) {
          timers.clear(run.timer);
          run.release?.();
          active.delete(id);
        }
      fill();
    },
    cancel() {
      if (stopped) return;
      stopped = true;
      for (const run of active.values()) {
        timers.clear(run.timer);
        run.release?.();
      }
      active.clear();
      queue.length = 0;
      options.mount([]);
    },
  };
}

export type Attention =
  | "login"
  | "location"
  | "captcha"
  | "blocked"
  | "error"
  | "unreadable"
  | "quickService"
  | "unverified"
  /** Its place may have changed on a shop's page, which took its answer. No page says this. */
  | "leftOut"
  /** The store's page left the search: see `left`. No page says this. */
  | "noList";

type StoreSays = "laterOnly" | "notHere" | HoursOnly;

export type StoreResult = {
  diagnostic?: string;
  session?: import("./session.ts").Session;
} & (
  | Closed
  | {
      status: "found";
      items: ReviewItem[];
      /** Other cards couldn't be confirmed: if no item fits the search, this is the answer, not "no matches". */
      unconfirmed?: { reason: Attention; url: string };
      says?: StoreSays;
      /** None has every searched word: these are the store's closest. */
      close?: true;
    }
  /** `says`: the store's own words for why there is nothing to compare. */
  /** `others`: products were read, and none is like the searched one. */
  | { status: "no_results"; says?: StoreSays; others?: true }
  /**
   * `busy`: HTTP 503 or a page that stayed empty, so the set-up doesn't ask the store again by itself.
   * `share`: the place waits for the user's tap on the store's own "Share location".
   */
  | {
      status: "attention";
      reason: Attention;
      url: string;
      busy?: true;
      share?: true;
      /** Its page went to an address that isn't this search, as for words the store has no list for. */
      left?: true;
    }
  | { status: "timed_out"; url: string }
);

/** What a store's answer says about one search: products that don't fit it are no answer while other cards couldn't be confirmed. */
export function fitting(
  outcome: StoreResult,
  fits: (item: ReviewItem) => unknown,
): StoreResult {
  if (outcome.status !== "found") return outcome;
  const items = outcome.items.filter(fits);
  if (items.length) return { ...outcome, items };
  return {
    ...(outcome.unconfirmed
      ? { status: "attention", ...outcome.unconfirmed }
      : {
          status: "no_results",
          ...(outcome.says ? { says: outcome.says } : { others: true }),
        }),
    ...(outcome.diagnostic ? { diagnostic: outcome.diagnostic } : {}),
  };
}

/** The row of a store whose page left the search says to try other words. Only there: a set-up's own search isn't the user's. */
export const saysNoList = (result: StoreResult): StoreResult =>
  result.status === "attention" && result.left
    ? { ...result, reason: "noList" }
    : result;

/** Whether a store answered a search, with products or without. */
export const replied = (result: StoreResult | "loading" | undefined) =>
  typeof result === "object" &&
  (result.status === "found" || result.status === "no_results");

/** Every store the app compares without an answer in these results; one that isn't connected never counts as answered. */
export function missingStores(
  results: Partial<Record<Provider, StoreResult | "loading">>,
  connected: readonly Provider[],
) {
  return COMPARED.filter(
    (provider) => !connected.includes(provider) || !replied(results[provider]),
  );
}

export const STATUS_TEXT: Record<StoreResult["status"] | "loading", string> = {
  loading: "Searching…",
  closed: "Closed",
  found: "Found",
  no_results: "No matching items",
  attention: "Needs attention",
  timed_out: "Didn’t load in time",
};

/** The chip of a store that answered with products. */
export function foundText({
  items: { length },
  close,
}: Extract<StoreResult, { status: "found" }>) {
  return close
    ? `${length} close match${length === 1 ? "" : "es"}`
    : `${length} found`;
}

/** The chip of a store that answered without products. */
export function emptyText(result: { says?: StoreSays; others?: true }) {
  if (result.others) return "Nothing with these words";
  if (isHoursOnly(result.says)) {
    const [from, to] = result.says.slice("hoursOnly:".length).split("-");
    return `BigBasket delivers in ${from === to ? `about ${from}` : `${from} to ${to}`} ${to === "1" ? "hour" : "hours"} here`;
  }
  if (result.says === "notHere") return "JioMart doesn’t deliver here";
  return result.says ? "Only later delivery for this search" : "No matches";
}

/** The store answered, only without quick delivery: that says nothing against its place. */
export function lateText(
  provider: Provider,
  result: StoreResult | "loading" | undefined,
) {
  if (typeof result !== "object") return;
  if (result.status === "no_results" && result.says) return emptyText(result);
  if (result.status === "attention" && result.reason === "quickService")
    return `Couldn’t confirm quick delivery at ${STORES[provider].name}`;
}

/** Beside a search that didn't ask the store. The set-up only asked for milk, so its hours aren't told. */
export function setUpText(provider: Provider, result?: StoreResult) {
  const { name } = STORES[provider];
  const why =
    result?.status === "no_results" &&
    (result.says === "laterOnly" || isHoursOnly(result.says))
      ? `${name} had only later delivery`
      : result?.status === "attention" && result.reason === "quickService"
        ? `Couldn’t confirm quick delivery at ${name}`
        : undefined;
  return why && `${why} when you set it up. Search again to check`;
}

/** After a refusal. Why and for how long isn't known; elsewhere on the phone the store may open as usual. */
export const INSTAMART_BUSY =
  "Instamart doesn’t open inside thriftto right now";
export const ATTENTION_TEXT: Record<Attention, string> = {
  login: "Sign in on the store",
  location: "Set your delivery location on the store",
  captcha: "The store wants you to complete a check",
  blocked: "The store blocked this search",
  error: "The store page didn’t load",
  unreadable: "Couldn’t read this store’s results",
  quickService: "Prices found, but quick delivery wasn’t confirmed",
  unverified: "Prices unverified",
  noList: "No list for these words. Try others",
  leftOut: "Not in these results, as its location may have changed",
};

/** What stands for a store that a trip to Shop left out, until it is searched once more. */
export const leftOutResult = (provider: Provider): StoreResult => ({
  status: "attention",
  reason: "leftOut",
  url: STORES[provider].start,
});
export const leftOut = (result: StoreResult | "loading" | undefined) =>
  typeof result === "object" &&
  result.status === "attention" &&
  result.reason === "leftOut";

/** The store refused us, or wants a check: nothing but the user's tap loads it again. */
export function stopped(result: StoreResult | "loading" | undefined) {
  return (
    typeof result === "object" &&
    result.status === "attention" &&
    (result.reason === "captcha" || result.reason === "blocked")
  );
}

/** The store's next page would say the same: a refusal, a check, a sign-in or a sheet over the page. */
export const walled = (result: StoreResult) =>
  stopped(result) ||
  (result.status === "attention" &&
    (result.reason === "login" || result.reason === "unverified"));

export function instamartRefused(
  provider: Provider,
  result: StoreResult | "loading" | undefined,
) {
  return (
    provider === "instamart" &&
    typeof result === "object" &&
    result.status === "attention" &&
    result.reason === "blocked"
  );
}

export type Stops = Partial<Record<Provider, StoreResult>>;

/** Those of `stores` that stopped the app since `before`, and why, in the user's words. */
export function stoppedSince(
  before: Stops,
  stops: Stops,
  stores: readonly Provider[],
) {
  const left = PROVIDERS.filter(
    (p) => stores.includes(p) && stops[p] && stops[p] !== before[p],
  );
  const why = left.flatMap((provider) => {
    const result = stops[provider];
    if (result?.status !== "attention") return [];
    return instamartRefused(provider, result)
      ? `${INSTAMART_BUSY}.`
      : `${STORES[provider].name}: ${ATTENTION_TEXT[result.reason]}.`;
  });
  return { left, why: why.join(" ") };
}

const listings = new WeakMap<ReviewItem, string>();
export function listingFor(item: ReviewItem) {
  return listings.get(item);
}

export function settleSearch(
  job: Job,
  event: JobEvent,
  now: Date,
  elapsed = 0,
  pin?: string,
): StoreResult | undefined {
  if (event.type === "loading") return;
  const describe = (page: string, cards: number, reason: string) =>
    `${diagnosticPath(job.provider, event.url)} · ${page} · ${elapsed} ms · ${cards} cards · ${reason}`;
  if (event.type === "error")
    return {
      status: "attention",
      reason:
        event.reason === "blocked" ||
        event.reason === "captcha" ||
        event.reason === "location" ||
        event.reason === "login"
          ? event.reason
          : "error",
      url:
        job.kind === "search" &&
        job.provider === "flipkart-minutes" &&
        event.url === job.url &&
        event.statusCode === 404
          ? (minutesFallback(job.url, event.statusCode) ?? job.url)
          : job.url,
      ...(event.statusCode === 503 && { busy: true as const }),
      ...(job.kind === "search" &&
        event.reason === "navigation" && { left: true as const }),
      diagnostic: describe(event.reason ?? "error", 0, "not parsed"),
    };
  if (
    !(
      job.kind === "search" &&
      job.provider === "amazon-now" &&
      job.storefrontQuery &&
      event.url === NOW_HOME &&
      job.url === NOW_HOME
    ) &&
    !searchNavigation(job.provider, event.url)
  )
    return undefined;
  if (job.provider === "flipkart-minutes") {
    const closed = closedMinutes(event.data, now);
    if (closed) return closed;
  }
  const result = acceptCapture(event.data, job.provider, now);
  // The page says no more after its one answer, so an unusable one can't wait for a better.
  if ("error" in result)
    return {
      status: "attention",
      reason: "unreadable",
      url: job.url,
      diagnostic: describe("ok", 0, "parserError"),
    };
  const count =
    result.diagnostic?.cards ?? result.items.length + result.dropped.length;
  const session = result.session ? { session: result.session } : {};
  const reason = result.diagnostic?.reason ?? "none";
  const quickUnknown =
    (job.provider === "bigbasket" || job.provider === "jiomart") &&
    (result.dropped.length > 0 || reason === "quickServiceUnknown");
  const quickMissing = quickUnknown && !result.items.length;
  const synthetic = result.items.filter((item) => item.searchOnly).length;
  const diagnostic = describe(
    result.page,
    count,
    result.page !== "ok"
      ? "not captured"
      : quickMissing
        ? "quickServiceUnknown"
        : !result.items.length && count && reason === "none"
          ? "candidate rejected"
          : reason,
  ).concat(
    result.diagnostic?.unread ? " · prices unread" : "",
    result.diagnostic?.empty ? " · store says none" : "",
    typeof __DEV__ !== "undefined" && __DEV__ && result.diagnostic?.facts
      ? ` · sign-in: ${result.diagnostic.facts}`
      : "",
    typeof __DEV__ !== "undefined" && __DEV__ && result.diagnostic?.delivery
      ? ` · delivery: ${result.diagnostic.delivery}`
      : "",
  );
  const counts = result.items.length
    ? ` · ${result.items.length - synthetic} real / ${synthetic} synthetic`
    : "";
  if (result.page !== "ok")
    return {
      status: "attention",
      reason: result.page,
      ...session,
      url: job.url,
      diagnostic,
    };
  const says =
    (job.provider === "jiomart" &&
      !result.dropped.length &&
      (reason === "laterOnly" || reason === "notHere")) ||
    (job.provider === "bigbasket" && isHoursOnly(reason))
      ? { says: reason }
      : undefined;
  if (says && !result.items.length)
    return { status: "no_results", ...says, diagnostic, ...session };
  // Without products only the store's own words prove "No matches".
  if (
    !result.items.length &&
    (count || quickMissing || !result.diagnostic?.empty)
  )
    return {
      status: "attention",
      reason: quickMissing
        ? "quickService"
        : // It did load, but a sheet lay over it: loading it again only shows that again.
          result.diagnostic?.facts?.startsWith("covered")
          ? "unverified"
          : "unreadable",
      url: job.url,
      diagnostic,
      ...session,
    };
  const items = pin
    ? result.items.map((item) => ({ ...item, pin }))
    : result.items;
  if (job.kind === "search" && job.provider !== "blinkit") {
    const listing =
      job.provider === "amazon-now" && job.storefrontQuery
        ? nowListing(job.storefrontQuery)
        : event.listingUrl &&
            // Only as we open it does BigBasket's page ask for its cards once more, and an add needs that, too.
            job.provider !== "bigbasket" &&
            searchDestinations(job.url).includes(event.listingUrl)
          ? event.listingUrl
          : job.url;
    for (const item of items)
      if (job.provider !== "instamart" || item.searchOnly)
        listings.set(item, listing);
  }
  return items.length
    ? {
        status: "found",
        items,
        // Not the number of cards: that includes adverts the reader skips on purpose.
        ...says,
        ...(!says &&
          (result.dropped.length > 0 || reason !== "none") && {
            unconfirmed: {
              reason: quickUnknown ? "quickService" : "unverified",
              url: job.url,
            },
          }),
        diagnostic: diagnostic + counts,
        ...session,
      }
    : { status: "no_results", diagnostic, ...session };
}

/** Says each of the stores once, when the first page for it starts to load. */
export function onFirstPage(
  stores: readonly Provider[],
  tell: (started: Provider[]) => void,
) {
  const waiting = new Set(stores);
  return (active: readonly Job[]) => {
    const started = active
      .map((job) => job.provider)
      .filter((provider) => waiting.delete(provider));
    if (started.length) tell(started);
  };
}

export function startSearch(options: {
  parallel?: number;
  timeoutMs?: number;
  pin?: string;
  query: string;
  connected: readonly Provider[];
  mount: (active: readonly Job[], late?: Job) => void;
  update: (provider: Provider, result: StoreResult, late?: boolean) => void;
  late?: boolean;
  patient?: boolean;
  moved?: (provider: Provider) => void;
  done: (items: ReviewItem[]) => void;
  now?: () => Date;
  timers?: Timers;
}) {
  // An add asks the store at this same address again.
  const query = withoutBrackets(options.query);
  const jobs = PROVIDERS.filter((provider) =>
    options.connected.includes(provider),
  ).map(
    (provider): Job => ({
      id: provider,
      kind: "search",
      provider,
      ...searchTarget(provider, query),
    }),
  );
  const now = options.now ?? (() => new Date());
  const starts = new Map<string, number>();
  const elapsed = (id: string, time: Date) =>
    Math.max(0, time.getTime() - (starts.get(id) ?? time.getTime()));
  const paths = new Map<string, string>();
  const loads = new Map<string, number>();
  const statuses = new Map<string, number>();
  /** Their document has begun. */
  const begun = new Set<string>();
  return runJobs<StoreResult>({
    jobs,
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.parallel ? { parallel: options.parallel } : {}),
    ...(options.late ? { late: true } : {}),
    ...(options.patient ? { patient: true } : {}),
    mount: (active, late) => {
      for (const job of active)
        if (!starts.has(job.id)) starts.set(job.id, now().getTime());
      options.mount(active, late);
    },
    settle: (job, event) => {
      if (event.type === "loading") {
        paths.set(job.id, diagnosticPath(job.provider, event.url));
        if (!event.switched && !event.moved && !event.alive)
          loads.set(job.id, (loads.get(job.id) ?? 0) + 1);
        if (event.alive) begun.add(job.id);
        return;
      }
      if (event.type === "error" && event.statusCode)
        statuses.set(job.id, event.statusCode);
      const time = now();
      return settleSearch(job, event, time, elapsed(job.id, time), options.pin);
    },
    timeout: (job) => ({
      status: "timed_out",
      url: job.url,
      diagnostic: `${paths.get(job.id) ?? diagnosticPath(job.provider, job.url)} · timeout · ${Math.max(storeTimeout(job.provider), elapsed(job.id, now()))} ms · 0 cards · no response${begun.has(job.id) ? " · page had begun" : ""}`,
    }),
    moved: (job) => options.moved?.(job.provider),
    update: (job, result, late) => {
      // For development only: no screen shows this line or reads it out.
      if (typeof __DEV__ !== "undefined" && __DEV__ && result.diagnostic) {
        const status = statuses.get(job.id);
        console.log(
          `[thriftto-search] ${job.provider}: ${result.diagnostic} · loads ${loads.get(job.id) ?? 0}${status ? ` · status ${status}` : ""}`,
        );
      }
      options.update(job.provider, result, late);
    },
    done: (results) =>
      options.done(
        [...results.values()].flatMap((result) =>
          result.status === "found" ? result.items : [],
        ),
      ),
    ...(options.timers ? { timers: options.timers } : {}),
  });
}

export type PackGroup = {
  imageUrl?: string;
  imageProvider?: Provider;
  pack: string;
  items: ReviewItem[];
};

export function groupByPack(
  items: readonly ReviewItem[],
  unconfirmed: readonly Provider[],
  normalize = (pack: string) => pack.toLowerCase().replace(/\s+/g, " ").trim(),
): PackGroup[] {
  const groups = new Map<string, ReviewItem[]>();
  for (const item of items) {
    const key = packKey(item.pack);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const paise = (item: ReviewItem) => Math.round(Number(item.priceInr) * 100);
  const rank = (item?: ReviewItem) =>
    !item?.available ? 2 : Number(unconfirmed.includes(item.provider));
  return [...groups.entries()]
    .map(([, group]) => {
      // The heading is one store's own text; each row keeps its own.
      const pack = normalize(group[0]?.pack ?? "");
      const sorted = [...group].sort(
        (a, b) => rank(a) - rank(b) || paise(a) - paise(b),
      );
      const result: PackGroup = { pack, items: sorted };
      for (const item of sorted) {
        const image = mediaUrl(item.provider, item.imageUrl);
        if (image) {
          result.imageUrl = image;
          result.imageProvider = item.provider;
          break;
        }
      }
      return result;
    })
    .sort((a, b) => {
      const low = (group: PackGroup) =>
        group.items[0]?.available ? paise(group.items[0]) : Infinity;
      return (
        rank(a.items[0]) - rank(b.items[0]) ||
        low(a) - low(b) ||
        b.items.length - a.items.length
      );
    });
}

export async function deliver(options: {
  active?: () => boolean;
  items: readonly ReviewItem[];
  pin: string | undefined;
  token: string | undefined;
  endpoint: string | undefined;
  send: (
    endpoint: string,
    token: string,
    body: string,
  ) => Promise<void> | Promise<UploadResult>;
  read: () => Promise<string | null>;
  write: (value: string) => Promise<void>;
}): Promise<"none" | "sent" | "kept"> {
  if (!options.items.length || options.active?.() === false) return "none";
  let unsent = options.items;
  const body =
    options.pin && options.token && options.endpoint
      ? toJsonl([...options.items], options.pin)
      : undefined;
  if (body && options.token && options.endpoint) {
    try {
      const result = await options.send(options.endpoint, options.token, body);
      if (!result) return "sent";
      unsent = unsentObservations(options.items, result);
      if (!unsent.length) return "sent";
    } catch {}
  }
  let kept: unknown[] = [];
  try {
    const value: unknown = JSON.parse((await options.read()) ?? "[]");
    if (Array.isArray(value)) kept = value;
  } catch {}
  if (options.active?.() === false) return "none";
  await options.write(
    JSON.stringify(
      [
        ...kept,
        ...unsent.map((item) => ({ ...item, pin: options.pin ?? null })),
      ].slice(-MAX_KEPT),
    ),
  );
  return "kept";
}
