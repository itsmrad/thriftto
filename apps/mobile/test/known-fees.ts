import { FEE_CONFIG } from "../basket/fees.ts";
import type { Provider } from "../capture.ts";

/** Import where a test needs sums: the real fees are unknown, so this stands in made-up known ones. */
const known: Record<Provider, [number, number, number, number]> = {
  blinkit: [3000, 19900, 900, 3000],
  zepto: [3000, 19900, 0, 0],
  instamart: [3540, 14900, 1416, 2360],
  bigbasket: [900, 19900, 800, 1500],
  "amazon-now": [3000, 14900, 0, 0],
  "flipkart-minutes": [3000, 9900, 0, 0],
  jiomart: [3000, 19900, 0, 0],
};
for (const [store, fees] of Object.entries(known)) {
  const [deliveryPaise, freeAtPaise, handlingPaise, smallCartPaise] = fees;
  Object.assign(FEE_CONFIG.stores[store as Provider], {
    deliveryPaise,
    freeAtPaise,
    handlingPaise,
    smallCartPaise,
    smallBelowPaise: smallCartPaise ? 9900 : 0,
  });
}
Object.assign(FEE_CONFIG.stores.bigbasket, { smallDeliveryPaise: 2500 });
