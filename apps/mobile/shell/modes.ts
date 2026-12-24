import type { ComponentType } from "react";
import type { Provider } from "../capture";

/**
 * The tabs beside Grocery. Each exists only while its switch is on.
 *
 * Shopping's two lines are stand-ins until the mode is here; its PR replaces them with
 * `export { Shopping, shoppingOn } from "../shop";`.
 * Both modes stay mounted behind another tab. `active`: its tab is in front.
 */
export const shoppingOn: boolean = false;
export const Shopping: ComponentType<{
  active: boolean;
  /** A grocery search runs. The shops' pages have no page limit in common with the groceries'. */
  groceriesBusy: boolean;
  /** A shop's own page opened, where the place or the sign-in can change. */
  onVisit: (shop: string) => void;
}> = () => null;

export { Rides } from "../rides/Rides";
export { RIDES_ON as ridesOn } from "../rides/switch";

/** The grocery store that shares its site, place and sign-in with a shop. */
export const groceryOf: Partial<Record<string, Provider>> = {
  amazon: "amazon-now",
};
