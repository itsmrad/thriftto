import type { Provider } from "../capture";

/**
 * The tabs beside Grocery. Each exists only while its switch is on.
 *
 * Both stay mounted behind another tab. `active`: its tab is in front.
 */
// With "/index": on a Mac "../shop" can find Shop.tsx.
export { Shopping, shoppingOn } from "../shop/index";

export { Rides } from "../rides/Rides";
export { RIDES_ON as ridesOn } from "../rides/switch";

/** The grocery store that shares its site, place and sign-in with a shop. */
export const groceryOf: Partial<Record<string, Provider>> = {
  amazon: "amazon-now",
};
