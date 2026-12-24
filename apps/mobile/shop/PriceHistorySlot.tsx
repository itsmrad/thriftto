import type { Offer } from "@thriftto/core/shop";

/** Empty on purpose: the price tracker fills this place under the price. */
export function PriceHistorySlot(_: { offer: Offer }) {
  return null;
}
