import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import type { CartItem } from "../cart.ts";
import {
  type Job,
  runJobs,
  type StoreResult,
  searchTarget,
  settleSearch,
} from "../search.ts";

export function planRecheck(
  cart: readonly CartItem[],
  connected: readonly Provider[],
) {
  const stores = PROVIDERS.filter((p) => connected.includes(p));
  const queries = new Map<string, string>();
  for (const item of cart) {
    const query = `${item.label} ${item.pack}`.trim().replace(/\s+/g, " ");
    const key = query.toLowerCase();
    if (query && !queries.has(key)) queries.set(key, query);
    if (queries.size === 30) break;
  }
  return [...queries.values()].flatMap((query, i) =>
    stores.map(
      (provider): Job => ({
        id: `recheck:${i}:${provider}`,
        kind: "search",
        provider,
        ...searchTarget(provider, query),
      }),
    ),
  );
}

export function startRecheck(options: {
  parallel?: number;
  pin?: string;
  cart: readonly CartItem[];
  connected: readonly Provider[];
  mount: (active: readonly Job[]) => void;
  update: (job: Job, result: StoreResult) => void;
  done: (items: ReviewItem[]) => void;
  now?: () => Date;
}) {
  return runJobs<StoreResult>({
    ...(options.parallel ? { parallel: options.parallel } : {}),
    jobs: planRecheck(options.cart, options.connected),
    mount: options.mount,
    update: options.update,
    settle: (job, event) =>
      settleSearch(job, event, options.now?.() ?? new Date(), 0, options.pin),
    timeout: (job) => ({ status: "timed_out", url: job.url }),
    done: (results) =>
      options.done(
        [...results.values()].flatMap((r) =>
          r.status === "found" ? r.items : [],
        ),
      ),
  });
}
