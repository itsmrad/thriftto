import {
  compatible,
  match,
  type Request,
  request,
  type SplitRequest,
} from "@thriftto/comparison/assist";
import type { Provider, ReviewItem } from "./capture.ts";
import { groupByPack } from "./search.ts";
import type { autoAdjust, ProductPacks } from "./shopping.ts";
import { allowedTransport, pricesEndpoint } from "./transport.ts";

export type Ask = (input: Request, signal: AbortSignal) => Promise<unknown>;
export function splitRequest(
  plan: ReturnType<typeof autoAdjust> | undefined,
): SplitRequest | undefined {
  if (!plan?.split) return;
  // The service words this comparison as a plain saving, so it is asked only when every fee was read.
  const { single } = plan;
  if (single && !plan.plain) return;
  const { orders, assignments } = plan.split;
  const split: SplitRequest["split"] = [];
  for (const { provider, itemsPaise, feesPaise, freeAtPaise } of orders) {
    if (feesPaise === null) return;
    const labels = assignments
      .filter(({ offer }) => offer.provider === provider)
      .map(({ item }) =>
        item.quantity > 1 ? `${item.quantity} × ${item.label}` : item.label,
      );
    split.push({
      provider,
      items: labels.slice(0, 3),
      more: Math.max(0, labels.length - 3),
      itemsPaise,
      feesPaise,
      freeDelivery: freeAtPaise !== null && itemsPaise >= freeAtPaise,
    });
  }
  const input = {
    task: "savings" as const,
    single: single
      ? { provider: single.provider, totalPaise: single.totalPaise }
      : null,
    split,
  };
  return request.safeParse(input).success ? input : undefined;
}
export function withConsent(
  send: Ask,
  confirm: (task: Request["task"], signal: AbortSignal) => Promise<boolean>,
): Ask {
  let allowed = false;
  return async (input, signal) => {
    if (signal.aborted) return;
    if (input.task !== "status" && !allowed) {
      if (!(await confirm(input.task, signal)) || signal.aborted) return;
      allowed = true;
    }
    return send(input, signal);
  };
}

export function assistantEndpoint(prices = pricesEndpoint()) {
  if (!prices) return;
  const url = new URL(prices);
  if (!allowedTransport(prices, url)) return;
  url.pathname = url.pathname.replace(/\/prices$/, "/assist");
  url.search = "";
  url.hash = "";
  return url.toString();
}

export async function assist(
  input: Request,
  signal: AbortSignal,
  unavailable: () => void,
  fetchImpl: typeof fetch,
  installId?: string,
) {
  const url = assistantEndpoint();
  const body = request.safeParse(input).data;
  if (!url || !body) return;
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (signal.aborted) return;
  signal.addEventListener("abort", stop);
  const timer = setTimeout(stop, 11_000);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(installId && { "X-Thriftto-Install": installId }),
      },
      body: JSON.stringify(body),
    });
    if (
      response.status === 503 &&
      !signal.aborted &&
      (input.task === "basket" || input.task === "status")
    )
      unavailable();
    if (response.ok) return (await response.json()) as unknown;
  } catch {
    return;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

const describe = (item: ReviewItem) => ({
  title:
    item.variant && item.variant !== item.label
      ? `${item.label} ${item.variant}`
      : item.label,
  pack: item.pack,
});
const size = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export async function matchProducts(
  products: ProductPacks[],
  unconfirmed: readonly Provider[],
  ask: (input: Request) => Promise<unknown>,
) {
  const result = products.slice();
  let attempts = 0;
  for (const [i, left] of result.entries()) {
    const a = left.packs[0]?.items[0];
    if (!a || left.packs.length !== 1) continue;
    for (let j = i + 1; j < result.length; j++) {
      const right = result[j];
      const b = right?.packs[0]?.items[0];
      if (
        !b ||
        !right ||
        right.packs.length !== 1 ||
        a.provider === b.provider ||
        size(a.pack) !== size(b.pack)
      )
        continue;
      if (a.pin !== b.pin || !compatible(describe(a), describe(b))) continue;
      if (++attempts > 3) return result;
      const answer = await ask({
        task: "match",
        offers: [describe(a), describe(b)],
      });
      if (answer === undefined) return result;
      if (!match.safeParse(answer).data?.same) continue;
      const items = [...left.packs, ...right.packs].flatMap(
        (group) => group.items,
      );
      result[i] = {
        key: left.key,
        packs: groupByPack(items, unconfirmed, size),
      };
      result.splice(j, 1);
      break;
    }
  }
  return result;
}
