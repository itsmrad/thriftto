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
import { isProductId } from "./product-id.js";
import { CATALOG_PROVIDERS, type Catalog, type Observation } from "./types.js";

export const MAX_BYTES = 4 * 1024 * 1024;
export const MAX_ROWS = 10_000;
const text = z
  .string()
  .min(1)
  .max(128)
  .refine(
    (value) =>
      value === value.trim() && !/[\p{Cc}\p{Bidi_Control}]/u.test(value),
  );

const rows = z.array(z.unknown()).min(1).max(MAX_ROWS);
export const fileSchema = z.strictObject({
  authorizationRef: text,
  observations: rows,
  productIds: rows.pipe(z.array(z.string().min(1).nullable())).optional(),
});

export const observationSchema = z.strictObject({
  pin: z.string().regex(/^[1-9][0-9]{5}$/),
  provider: z.enum(CATALOG_PROVIDERS),
  storeId: text,
  sku: text,
  label: text,
  variant: text,
  pack: text,
  available: z.boolean(),
  pricePaise: z.int().positive(),
  observedAt: z.iso.datetime({ precision: 3 }),
  imageUrl: z
    .string()
    .max(2048)
    .refine((value) => {
      const url = URL.parse(value);
      return (
        url?.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !/\.svgz?$/i.test(url.pathname)
      );
    })
    .optional(),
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

export function observationKey(row: Observation) {
  return JSON.stringify([
    row.pin,
    row.provider,
    row.storeId,
    row.sku,
    row.observedAt,
  ]);
}

export function catalogIndex() {
  const sources = new Map<string, string>();
  const historyIds = new Map<string, string>();
  const products = new Map<string, string>();
  const positions = new Map<string, number>();
  const now = Date.now();
  function record(
    row: Observation,
    id: string | null | undefined,
    index: number,
  ) {
    const { provider, sku, label, variant, pack, observedAt } = row;
    const date = new Date(observedAt);
    if (date.getTime() > now || date.toISOString() !== observedAt) {
      throw new Error();
    }
    const product = JSON.stringify([label, variant, pack]);
    if (products.has(sku) && products.get(sku) !== product) throw new Error();
    if (id) {
      if (!isProductId(provider, id)) throw new Error();
      const source = JSON.stringify([provider, id]);
      if (sources.has(source) && sources.get(source) !== sku) throw new Error();
      const history = JSON.stringify([provider, row.pin, row.storeId, sku]);
      if (historyIds.has(history) && historyIds.get(history) !== id) {
        throw new Error();
      }
      sources.set(source, sku);
      historyIds.set(history, id);
    }
    products.set(sku, product);
    positions.set(observationKey(row), index);
  }
  return { positions, record };
}

export function parseCatalogFile(input: unknown, index = catalogIndex()) {
  const file = fileSchema.parse(input);
  if (file.productIds && file.productIds.length !== file.observations.length) {
    throw new Error();
  }
  const observations = file.observations.map((raw, i) => {
    const row = observationSchema.parse(raw);
    if (index.positions.has(observationKey(row))) throw new Error();
    index.record(row, file.productIds?.[i], i);
    return row;
  });
  return { ...file, observations };
}

export function loadCatalog(env: NodeJS.ProcessEnv): Catalog | undefined {
  const path = env.THRIFTTO_CATALOG_PATH;
  if (path === undefined) return undefined;
  try {
    const { observations } = parseCatalogFile(readFile(path));
    return { mode: "catalog", observations };
  } catch {
    throw new Error("Invalid catalog configuration");
  }
}
