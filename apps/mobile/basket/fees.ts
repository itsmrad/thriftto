import type { Provider } from "../capture.ts";

export const FEE_NOTICE = "Estimated, the store shows the final amount.";

export type StoreFees = {
  estimated: true;
  asOf: string;
  source: string;
  deliveryPaise: number | null;
  freeAtPaise: number | null;
  handlingPaise: number | null;
  smallCartPaise: number | null;
  smallBelowPaise: number | null;
  smallDeliveryPaise?: number;
};

function estimate(
  guide: string,
  deliveryPaise: number,
  freeAtPaise: number,
  handlingPaise: number,
  smallCartPaise: number,
): StoreFees {
  return {
    estimated: true,
    asOf: "2026-12-16",
    source: `https://rozmo.in/delivery-charges/${guide}/`,
    deliveryPaise,
    freeAtPaise,
    handlingPaise,
    smallCartPaise,
    smallBelowPaise: smallCartPaise ? 9900 : 0,
  };
}

export const FEE_CONFIG = {
  version: 1,
  stores: {
    // A real cart showed other fees than the guide, so they stay unknown until they are read from the store.
    blinkit: {
      ...estimate("blinkit", 0, 0, 0, 0),
      deliveryPaise: null,
      freeAtPaise: null,
      handlingPaise: null,
      smallCartPaise: null,
      smallBelowPaise: null,
    },
    zepto: estimate("zepto", 3000, 19900, 0, 0),
    instamart: estimate("swiggy-instamart", 3540, 14900, 1416, 2360),
    bigbasket: {
      ...estimate("bigbasket", 900, 19900, 800, 1500),
      smallDeliveryPaise: 2500,
    },
    "amazon-now": estimate("amazon-now", 3000, 14900, 0, 0),
    "flipkart-minutes": estimate("flipkart-minutes", 3000, 9900, 0, 0),
    jiomart: estimate("jiomart-quick", 3000, 19900, 0, 0),
  } satisfies Record<Provider, StoreFees>,
};

export function feeLines(rule: StoreFees, subtotal: number) {
  const {
    freeAtPaise,
    handlingPaise,
    smallBelowPaise,
    smallCartPaise,
    deliveryPaise,
  } = rule;
  const small = subtotal < (smallBelowPaise ?? 0);
  const penalty =
    smallBelowPaise === null && smallCartPaise !== 0
      ? null
      : small
        ? smallCartPaise
        : 0;
  const delivery =
    freeAtPaise !== null && subtotal >= freeAtPaise
      ? 0
      : freeAtPaise === null && deliveryPaise !== 0
        ? null
        : smallBelowPaise === null && rule.smallDeliveryPaise !== undefined
          ? null
          : small
            ? (rule.smallDeliveryPaise ?? deliveryPaise)
            : deliveryPaise;
  return { delivery, handling: handlingPaise, smallCart: penalty, other: null };
}

export function feesFor(rule: StoreFees, subtotal: number): number | null {
  const {
    delivery,
    handling: handlingPaise,
    smallCart: penalty,
  } = feeLines(rule, subtotal);
  return handlingPaise === null || delivery === null || penalty === null
    ? null
    : handlingPaise + delivery + penalty;
}
