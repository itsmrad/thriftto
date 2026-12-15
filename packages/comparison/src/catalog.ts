import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { z } from "zod";
import { type Catalog, type Observation, PROVIDERS } from "./types.js";

const MAX_BYTES = 4 * 1024 * 1024;
const text = z
  .string()
  .min(1)
  .max(128)
  .refine(
    (value) =>
      value === value.trim() && !/[\p{Cc}\p{Bidi_Control}]/u.test(value),
  );

const fileSchema = z.strictObject({
  authorizationRef: text,
  observations: z.array(z.unknown()).min(1).max(10_000),
});

const observationSchema = z.strictObject({
  pin: z.string().regex(/^[1-9][0-9]{5}$/),
  provider: z.enum(PROVIDERS),
  storeId: text,
  sku: text,
  label: text,
  variant: text,
  pack: text,
  available: z.boolean(),
  pricePaise: z.int().positive(),
  observedAt: z.iso.datetime({ precision: 3 }),
});

function readFile(path: string): unknown {
  if (!isAbsolute(path)) throw new Error();
  const file = realpathSync(path);
  const repo = realpathSync(new URL("../../../", import.meta.url));
  const fromRepo = relative(repo, file);
  if (!fromRepo.startsWith(`..${sep}`) && !isAbsolute(fromRepo)) {
    throw new Error();
  }
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > MAX_BYTES) {
      throw new Error();
    }
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    if (offset !== stat.size) throw new Error();
    const json = new TextDecoder("utf-8", { fatal: true }).decode(
      buffer.subarray(0, offset),
    );
    return JSON.parse(json);
  } finally {
    closeSync(fd);
  }
}

function parseCatalog(input: unknown): Catalog {
  const file = fileSchema.parse(input);
  const products = new Map<string, string>();
  const seen = new Set<string>();
  const now = Date.now();
  const observations = file.observations.map((raw) => {
    const row = observationSchema.parse(raw);
    const { pin, provider, storeId, sku, label, variant, pack, observedAt } =
      row;
    const date = new Date(observedAt);
    if (date.getTime() > now || date.toISOString() !== observedAt) {
      throw new Error();
    }
    const product = JSON.stringify([label, variant, pack]);
    if (products.has(sku) && products.get(sku) !== product) throw new Error();
    products.set(sku, product);
    const key = JSON.stringify([pin, provider, storeId, sku, observedAt]);
    if (seen.has(key)) throw new Error();
    seen.add(key);
    return row;
  });
  return { mode: "catalog", observations };
}

function demoCatalog(): Catalog {
  const now = Date.now();
  const observations: Observation[] = [];
  for (const [index, provider] of PROVIDERS.entries()) {
    const available = provider !== "flipkart-minutes";
    for (const [ml, price] of [
      [500, available ? 2900 + index * 100 : 2700],
      [1000, available ? 5500 + Math.abs(index - 1) * 100 : 5300],
    ] as const) {
      for (const daysAgo of [2, 1, 0]) {
        observations.push({
          pin: "560001",
          provider,
          storeId: `sample-${provider}`,
          sku: `sample-toned-${ml}`,
          label: "Sample Dairy Milk",
          variant: "Toned",
          pack: ml === 500 ? "500 ml" : "1 L",
          available,
          pricePaise: price + daysAgo * 100,
          observedAt: new Date(now - daysAgo * 86_400_000).toISOString(),
        });
      }
    }
  }
  return { mode: "demo", observations };
}

export function loadCatalog(env: NodeJS.ProcessEnv): Catalog | undefined {
  const { SWIFTTO_DEMO: demo, SWIFTTO_CATALOG_PATH: path } = env;
  if (demo === undefined && path === undefined) return undefined;
  if (demo === "1" && path === undefined) return demoCatalog();
  if (demo === undefined && path) {
    try {
      return parseCatalog(readFile(path));
    } catch {
      throw new Error("Invalid catalog configuration");
    }
  }
  throw new Error("Invalid catalog configuration");
}
