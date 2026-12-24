/** Everything outside shop/ imports from here only. */
export { Shopping } from "./Shopping";

/** This branch only, never merged: on in a development build, where index.ts then opens the look kit alone. */
export const shoppingOn: boolean = typeof __DEV__ !== "undefined" && __DEV__;
