import {
  acceptCapture,
  PROVIDERS,
  type Provider,
  pageProvider,
  type ReviewItem,
  toJsonl,
} from "./capture.ts";

/**
 * Public search-results links. None has been loaded by thriftto yet, so all are unverified.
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
    url: (q) => `https://www.bigbasket.com/ps/?q=${q}`,
    source:
      "Commonly linked BigBasket /ps/?q= search path; no first-party link found",
    verified: false,
  },
  "amazon-now": {
    url: (q) => `https://www.amazon.in/s?k=${q}&i=nowstore`,
    source:
      "Public Amazon Now store search link https://www.amazon.in/s?k=*&i=nowstore (desidime.com)",
    verified: false,
  },
  "flipkart-minutes": {
    url: (q) => `https://www.flipkart.com/search?q=${q}&marketplace=HYPERLOCAL`,
    source:
      "Public example https://www.flipkart.com/search?q=atta&marketplace=HYPERLOCAL (apify.com Flipkart Minutes docs)",
    verified: false,
  },
  jiomart: {
    url: (q) => `https://www.jiomart.com/search/${q}`,
    source: "Indexed JioMart page https://www.jiomart.com/search/chicken",
    verified: false,
  },
};

export const MAX_PARALLEL = 7;
export const STORE_TIMEOUT_MS = 15_000;
export const SETTLE_MS = 8_000;
export const CONNECTED_KEY = "thriftto.connectedStores";
export const KEPT_KEY = "thriftto.keptObservations";
const MAX_KEPT = 500;

export function searchUrl(provider: Provider, query: string) {
  return SEARCH_PAGES[provider].url(encodeURIComponent(query.trim()));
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

/** A page a hidden WebView loads once: a store search, or one item's add-to-cart. */
export type Job =
  | { id: string; kind: "search"; provider: Provider; url: string }
  | {
      id: string;
      kind: "cart";
      provider: Provider;
      url: string;
      productId: string;
      quantity: number;
      priceInr: string;
    };

export type JobEvent =
  | { type: "message"; data: string; url: string }
  | { type: "error"; url: string };

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function runJobs<T>(options: {
  jobs: readonly Job[];
  mount: (active: readonly Job[]) => void;
  settle: (job: Job, event: JobEvent) => T | undefined;
  timeout: (job: Job) => T;
  update: (job: Job, result: T) => void;
  done: (results: ReadonlyMap<string, T>) => void;
  timeoutMs?: number;
  timers?: Timers;
  parallel?: number;
  abort?: (result: T) => boolean;
}) {
  const timers = options.timers ?? realTimers;
  const queue = [...options.jobs];
  const active = new Map<string, { job: Job; timer: unknown }>();
  const results = new Map<string, T>();
  let stopped = false;

  function finish(id: string, result: T) {
    const run = active.get(id);
    if (!run || stopped) return;
    timers.clear(run.timer);
    active.delete(id);
    results.set(id, result);
    options.update(run.job, result);
    if (options.abort?.(result)) queue.length = 0;
    fill();
  }

  function fill() {
    while (queue.length && active.size < (options.parallel ?? MAX_PARALLEL)) {
      const job = queue.shift() as Job;
      const timer = timers.set(
        () => finish(job.id, options.timeout(job)),
        options.timeoutMs ?? STORE_TIMEOUT_MS,
      );
      active.set(job.id, { job, timer });
    }
    options.mount([...active.values()].map((run) => run.job));
    if (!active.size && !queue.length) {
      stopped = true;
      options.done(results);
    }
  }

  fill();
  return {
    event(id: string, event: JobEvent) {
      const run = active.get(id);
      if (!run) return;
      const result = options.settle(run.job, event);
      if (result !== undefined) finish(id, result);
    },
    cancel() {
      if (stopped) return;
      stopped = true;
      for (const run of active.values()) timers.clear(run.timer);
      active.clear();
      queue.length = 0;
      options.mount([]);
    },
  };
}

export type Attention = "login" | "location" | "captcha" | "error";

export type StoreResult =
  | { status: "found"; items: ReviewItem[] }
  | { status: "no_results" }
  | { status: "attention"; reason: Attention; url: string }
  | { status: "timed_out"; url: string };

export const STATUS_TEXT: Record<StoreResult["status"] | "loading", string> = {
  loading: "Searching…",
  found: "Found",
  no_results: "No matching items",
  attention: "Needs attention",
  timed_out: "Didn’t load in time",
};

export const ATTENTION_TEXT: Record<Attention, string> = {
  login: "Sign in again on the store",
  location: "Set your delivery location on the store",
  captcha: "The store wants you to complete a check",
  error: "The store page didn’t load",
};

export function settleSearch(
  job: Job,
  event: JobEvent,
  now: Date,
): StoreResult | undefined {
  if (event.type === "error")
    return { status: "attention", reason: "error", url: job.url };
  if (pageProvider(event.url) !== job.provider) return undefined;
  const result = acceptCapture(event.data, job.provider, now);
  if ("error" in result) return undefined;
  if (result.page !== "ok")
    return { status: "attention", reason: result.page, url: event.url };
  return result.items.length
    ? { status: "found", items: result.items }
    : { status: "no_results" };
}

export function startSearch(options: {
  query: string;
  connected: readonly Provider[];
  mount: (active: readonly Job[]) => void;
  update: (provider: Provider, result: StoreResult) => void;
  done: (items: ReviewItem[]) => void;
  now?: () => Date;
  timers?: Timers;
}) {
  const jobs = PROVIDERS.filter((provider) =>
    options.connected.includes(provider),
  ).map(
    (provider): Job => ({
      id: provider,
      kind: "search",
      provider,
      url: searchUrl(provider, options.query),
    }),
  );
  return runJobs<StoreResult>({
    jobs,
    mount: options.mount,
    settle: (job, event) =>
      settleSearch(job, event, options.now?.() ?? new Date()),
    timeout: (job) => ({ status: "timed_out", url: job.url }),
    update: (job, result) => options.update(job.provider, result),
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
  pack: string;
  items: ReviewItem[];
  best: ReadonlySet<string>;
};

export function groupByPack(items: readonly ReviewItem[]): PackGroup[] {
  const groups = new Map<string, ReviewItem[]>();
  for (const item of items) {
    const key = item.pack.toLowerCase().replace(/\s+/g, " ").trim();
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const paise = (item: ReviewItem) => Math.round(Number(item.priceInr) * 100);
  return [...groups.entries()]
    .map(([pack, group]) => {
      const sorted = [...group].sort(
        (a, b) =>
          Number(b.available) - Number(a.available) || paise(a) - paise(b),
      );
      const cheapest = sorted.find((item) => item.available);
      const best = new Set(
        cheapest
          ? sorted
              .filter(
                (item) => item.available && paise(item) === paise(cheapest),
              )
              .map((item) => item.id)
          : [],
      );
      return { pack, items: sorted, best };
    })
    .sort((a, b) => {
      const low = (group: PackGroup) =>
        group.best.size ? paise(group.items[0] as ReviewItem) : Infinity;
      return low(a) - low(b) || b.items.length - a.items.length;
    });
}

export async function deliver(options: {
  items: readonly ReviewItem[];
  pin: string | undefined;
  token: string | undefined;
  endpoint: string | undefined;
  send: (endpoint: string, token: string, body: string) => Promise<void>;
  read: () => Promise<string | null>;
  write: (value: string) => Promise<void>;
}): Promise<"none" | "sent" | "kept"> {
  if (!options.items.length) return "none";
  const body =
    options.pin && options.token && options.endpoint
      ? toJsonl([...options.items], options.pin)
      : undefined;
  if (body && options.token && options.endpoint) {
    try {
      await options.send(options.endpoint, options.token, body);
      return "sent";
    } catch {}
  }
  let kept: unknown[] = [];
  try {
    const value: unknown = JSON.parse((await options.read()) ?? "[]");
    if (Array.isArray(value)) kept = value;
  } catch {}
  await options.write(
    JSON.stringify(
      [
        ...kept,
        ...options.items.map((item) => ({ ...item, pin: options.pin ?? null })),
      ].slice(-MAX_KEPT),
    ),
  );
  return "kept";
}
