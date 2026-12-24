import { FEE_CONFIG } from "../basket/fees.ts";

/** Import where a test needs sums: the real fees of these stores are unknown, so this stands in made-up known ones. */
Object.assign(FEE_CONFIG.stores.blinkit, {
  deliveryPaise: 3000,
  freeAtPaise: 19900,
  handlingPaise: 900,
  smallCartPaise: 3000,
  smallBelowPaise: 9900,
});
Object.assign(FEE_CONFIG.stores.zepto, {
  deliveryPaise: 3000,
  freeAtPaise: 19900,
  handlingPaise: 0,
  smallCartPaise: 0,
  smallBelowPaise: 0,
});
