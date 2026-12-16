import type { PriceSearchResult } from "@thriftto/comparison";

export type Provider = PriceSearchResult["coverage"][number]["provider"];
export const stores = {
  blinkit: "Blinkit",
  zepto: "Zepto",
  instamart: "Instamart",
  bigbasket: "BigBasket",
  "amazon-now": "Amazon Now",
  "flipkart-minutes": "Flipkart Minutes",
  jiomart: "JioMart",
} satisfies Record<Provider, string>;
