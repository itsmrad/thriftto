export const PROVIDERS = [
  "blinkit",
  "zepto",
  "instamart",
  "bigbasket",
  "amazon-now",
  "flipkart-minutes",
] as const;

export type DemoProvider = (typeof PROVIDERS)[number];
export const CATALOG_PROVIDERS = [...PROVIDERS, "jiomart"] as const;
export type Provider = (typeof CATALOG_PROVIDERS)[number];

export type Observation = {
  pin: string;
  provider: Provider;
  storeId: string;
  sku: string;
  label: string;
  variant: string;
  pack: string;
  available: boolean;
  pricePaise: number;
  observedAt: string;
};

export type Catalog = {
  mode: "demo" | "catalog";
  observations: Observation[];
};
