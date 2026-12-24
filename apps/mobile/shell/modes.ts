import type { ComponentType } from "react";
import type { Provider } from "../capture";

/**
 * The tabs beside Grocery. Each exists only while its switch is on.
 *
 * Stand-ins until the modes are here. Rides' PR replaces its two lines with
 * `export { Rides } from "../rides/Rides"; export { RIDES_ON as ridesOn } from "../rides/switch";`.
 * Both stay mounted behind another tab. `active`: its tab is in front.
 */
// With "/index": on a Mac "../shop" can find Shop.tsx.
export { Shopping, shoppingOn } from "../shop/index";

export const ridesOn: boolean = false;
export const Rides: ComponentType<{ active: boolean }> = () => null;

/** The grocery store that shares its site, place and sign-in with a shop. */
export const groceryOf: Partial<Record<string, Provider>> = {
  amazon: "amazon-now",
};
