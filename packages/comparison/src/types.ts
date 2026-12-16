export const CATALOG_PROVIDERS = [
  "blinkit",
  "zepto",
  "instamart",
  "bigbasket",
  "amazon-now",
  "flipkart-minutes",
  "jiomart",
] as const;
export type Provider = (typeof CATALOG_PROVIDERS)[number];

export type Observation = {
  pin: string;
  provider: Provider;
  storeId: string;
  sku: string;
  label: string;
  variant: string;
  pack: string;
  imageUrl?: string | undefined;
  available: boolean;
  pricePaise: number;
  observedAt: string;
};

export type Catalog = {
  mode: "catalog";
  observations: Observation[];
};
