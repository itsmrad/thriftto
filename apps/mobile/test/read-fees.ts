import "./known-fees.ts";
import { FEE_CONFIG } from "../basket/fees.ts";

/** Import where a test needs a Blinkit cart of ₹29 whose every fee was read. Nothing in the app reads fees yet. */
Object.assign(FEE_CONFIG.stores.blinkit, {
  bill: {
    observedAt: "2026-12-15T10:00:00.000Z",
    itemsPaise: 2900,
    fees: { delivery: 0, handling: 0, smallCart: 0, other: 0 },
    minimum: { state: "unknown" },
  },
});
