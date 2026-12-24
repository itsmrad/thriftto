import { type ComponentType, createElement } from "react";
import type { Provider } from "../capture";
import { TestTab } from "./test-pages";

/**
 * The tabs beside Grocery. Each exists only while its switch is on.
 *
 * Stand-ins until the modes are here. Shopping's PR replaces its two lines with
 * `export { Shopping, shoppingOn } from "../shop";`, Rides' PR with
 * `export { Rides } from "../rides/Rides"; export { RIDES_ON as ridesOn } from "../rides/switch";`.
 * Both stay mounted behind another tab. `active`: its tab is in front.
 */
export const shoppingOn: boolean = true;
export const Shopping: ComponentType<{
  active: boolean;
  /** A grocery search runs. The shops' pages have no page limit in common with the groceries'. */
  groceriesBusy: boolean;
  /** A shop's own page opened, where the place or the sign-in can change. */
  onVisit: (shop: string) => void;
}> = ({ active }) => createElement(TestTab, { name: "Shop", active });

export const ridesOn: boolean = true;
export const Rides: ComponentType<{ active: boolean }> = ({ active }) =>
  createElement(TestTab, { name: "Rides", active });

/** The grocery store that shares its site, place and sign-in with a shop. */
export const groceryOf: Partial<Record<string, Provider>> = {
  amazon: "amazon-now",
};
