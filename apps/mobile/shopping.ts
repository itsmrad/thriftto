import type { Provider, ReviewItem } from "./capture.ts";
import { addToCart, type CartItem, MAX_QUANTITY, setQuantity } from "./cart.ts";
import { groupByPack, type PackGroup } from "./search.ts";

export type ProductPacks = { key: string; packs: PackGroup[] };

export function productsByName(
  items: readonly ReviewItem[],
  connected: readonly Provider[],
) {
  const byName = new Map<string, ReviewItem[]>();
  for (const item of items) {
    if (!connected.includes(item.provider)) continue;
    const key = JSON.stringify(
      [item.label, item.variant].map((text) =>
        text.trim().toLowerCase().replace(/\s+/g, " "),
      ),
    );
    const matches = byName.get(key) ?? [];
    matches.push(item);
    byName.set(key, matches);
  }
  return [...byName].map(([key, items]) => ({
    key,
    packs: groupByPack(items),
  }));
}

export function availableQuantity(cart: readonly CartItem[], item: ReviewItem) {
  if (!item.available) return 0;
  const current = cart.find(
    (entry) => entry.key === `${item.provider}:${item.productId}`,
  );
  return MAX_QUANTITY - (current?.quantity ?? 0);
}

export function addSelection(
  cart: readonly CartItem[],
  item: ReviewItem,
  count: number,
) {
  const limit = availableQuantity(cart, item);
  if (!Number.isInteger(count) || count < 1 || count > limit) return [...cart];
  return setQuantity(
    addToCart(cart, item),
    `${item.provider}:${item.productId}`,
    MAX_QUANTITY - limit + count,
  );
}

export type OrderSession = { providers: Provider[]; index: number };

export function nextOrder(session: OrderSession, cart: readonly CartItem[]) {
  const index = session.providers.findIndex(
    (provider, index) =>
      index > session.index && cart.some((item) => item.provider === provider),
  );
  return index < 0 ? undefined : { ...session, index };
}
