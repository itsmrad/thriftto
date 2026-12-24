import "./known-fees.ts";
import { FEE_CONFIG } from "../basket/fees.ts";

/** As known-fees, but for tests of what one store's unknown fees do to the others: Blinkit's and Zepto's stay unknown. */
for (const store of ["blinkit", "zepto"] as const)
  Object.assign(FEE_CONFIG.stores[store], {
    deliveryPaise: null,
    freeAtPaise: null,
    handlingPaise: null,
    smallCartPaise: null,
    smallBelowPaise: null,
  });
