import type { Provider } from "../capture";

/**
 * The tabs beside Grocery. Each exists only while its switch is on.
 *
 * Both stay mounted behind another tab. `active`: its tab is in front.
 */
export { Rides } from "../rides/Rides";
export { RidesSoon } from "../rides/Soon";
export { RIDES_ON as ridesOn, RIDES_SOON as ridesSoon } from "../rides/switch";
// With "/index": on a Mac "../shop" can find Shop.tsx.
export { Shopping, shoppingOn } from "../shop/index";

/** The grocery store that shares its site, place and sign-in with a shop. */
export const groceryOf: Partial<Record<string, Provider>> = {
  amazon: "amazon-now",
};
