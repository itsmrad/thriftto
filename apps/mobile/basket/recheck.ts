import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import type { CartItem } from "../cart.ts";
import { quoteAge } from "../quotes.ts";
import {
  type Job,
  PRODUCTION_PARALLEL,
  runJobs,
  type StoreResult,
  searchTarget,
  searchText,
  settleSearch,
  walled,
} from "../search.ts";

export const RECHECK_LIMIT = 14;
export type RecheckJob = Extract<Job, { kind: "search" }> & { keys: string[] };

export function recheckQueue(
  cart: readonly CartItem[],
  connected: readonly Provider[],
  now: Date,
) {
  const stores = PROVIDERS.filter((p) => connected.includes(p));
  const targets = new Map<string, RecheckJob>();
  const stale = (item: CartItem) => quoteAge(item.observedAt, now).stale;
  for (const item of [
    ...cart.filter(stale),
    ...cart.filter((i) => !stale(i)),
  ]) {
    const query = `${searchText(item.label)} ${item.pack}`
      .trim()
      .replace(/\s+/g, " ");
    if (!query) continue;
    for (const provider of stores) {
      const target = searchTarget(provider, query);
      const key = JSON.stringify([
        provider,
        target.url,
        target.storefrontQuery,
      ]);
      const prior = targets.get(key);
      if (prior) prior.keys.push(item.key);
      else
        targets.set(key, {
          id: `recheck:${targets.size}:${provider}`,
          kind: "search",
          provider,
          ...target,
          keys: [item.key],
        });
    }
  }
  return [...targets.values()];
}

export function planRecheck(
  cart: readonly CartItem[],
  connected: readonly Provider[],
) {
  return recheckQueue(cart, connected, new Date()).slice(0, RECHECK_LIMIT);
}

export function startRecheck(options: {
  parallel?: number;
  jobs?: readonly RecheckJob[];
  pin?: string;
  cart: readonly CartItem[];
  connected: readonly Provider[];
  mount: (active: readonly Job[]) => void;
  update: (job: Job, result: StoreResult) => void;
  moved?: ((job: Job) => void) | undefined;
  away?: ((job: Job) => void) | undefined;
  done: (items: ReviewItem[]) => void;
  now?: () => Date;
}) {
  return runJobs<StoreResult>({
    parallel: options.parallel === 1 ? 1 : PRODUCTION_PARALLEL,
    jobs:
      options.jobs?.slice(0, RECHECK_LIMIT) ??
      planRecheck(options.cart, options.connected),
    mount: options.mount,
    update: options.update,
    moved: options.moved,
    away: options.away,
    settle: (job, event) =>
      settleSearch(job, event, options.now?.() ?? new Date(), 0, options.pin),
    timeout: (job) => ({ status: "timed_out", url: job.url }),
    refused: walled,
    done: (results) =>
      options.done(
        [...results.values()].flatMap((r) =>
          r.status === "found" ? r.items : [],
        ),
      ),
  });
}
