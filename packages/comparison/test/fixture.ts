import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import {
  CATALOG_PROVIDERS,
  type Catalog,
  type Observation,
} from "../dist/types.js";
export const PROVIDERS = CATALOG_PROVIDERS.filter(
  (provider) => provider !== "jiomart",
);

export const AREAS = [
  { pin: "560001", city: "Bengaluru", area: "MG Road" },
  { pin: "400001", city: "Mumbai", area: "Fort" },
  { pin: "500001", city: "Hyderabad", area: "Abids" },
] as const;

type Sample = readonly [
  sku: string,
  label: string,
  variant: string,
  pack: string,
  basePaise: number,
  cheapestIndex: number,
];

const milk: Sample[] = [
  ["toned-500", "Dairy Milk", "Toned", "500 ml", 2900, 0],
  ["toned-1000", "Dairy Milk", "Toned", "1 L", 5500, 1],
];

const groceries: Sample[] = [
  ...milk,
  ["eggs-6", "Eggs", "White", "6 pcs", 4800, 2],
  ["eggs-12", "Eggs", "White", "12 pcs", 9200, 3],
  ["atta-5", "Atta", "Whole Wheat", "5 kg", 24500, 4],
  ["rice-1", "Rice", "Basmati", "1 kg", 11900, 1],
  ["rice-5", "Rice", "Basmati", "5 kg", 54900, 2],
  ["bread-400", "Bread", "Whole Wheat", "400 g", 4500, 3],
  ["oil-1", "Cooking Oil", "Sunflower", "1 L", 14900, 4],
  ["paneer-200", "Paneer", "Fresh", "200 g", 8900, 0],
];

function samples(
  areas: readonly { pin: string }[],
  products: Sample[],
  now: number,
): Catalog {
  const observations: Observation[] = [];
  for (const [areaIndex, { pin }] of areas.entries()) {
    for (const [sku, label, variant, pack, base, cheapest] of products) {
      for (const [index, provider] of PROVIDERS.entries()) {
        const available = provider !== "flipkart-minutes";
        const offset = available ? Math.abs(index - cheapest) : -2;
        for (const daysAgo of [2, 1, 0]) {
          observations.push({
            pin,
            provider,
            storeId: `sample-${provider}`,
            sku: `sample-${sku}`,
            label: `Sample ${label}`,
            variant,
            pack,
            available,
            pricePaise: base + (areaIndex + offset + daysAgo) * 100,
            observedAt: new Date(now - daysAgo * 86_400_000).toISOString(),
          });
        }
      }
    }
  }
  return { mode: "catalog", observations };
}

export function milkCatalog() {
  return samples([AREAS[0]], milk, Date.now());
}

export function sampleCatalog(now: number) {
  return samples(AREAS, groceries, now);
}

export function catalogEnv(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "catalog.json");
  writeFileSync(
    path,
    JSON.stringify({
      authorizationRef: "test",
      observations: milkCatalog().observations,
    }),
  );
  return { THRIFTTO_CATALOG_PATH: path };
}
