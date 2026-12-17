import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  catalogIndex,
  fileSchema,
  MAX_BYTES,
  MAX_ROWS,
  observationKey,
  observationSchema,
  parseCatalogFile,
} from "./catalog.js";
import { productId } from "./product-id.js";

const offerSchema = observationSchema
  .omit({ pricePaise: true, imageUrl: true })
  .extend({
    quickDeliveryConfirmed: z.literal(true).optional(),
    productUrl: z.string(),
    priceInr: z.string().regex(/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/),
  });

export function importOffers(
  input: string,
  authorizationRef: string,
  existing?: unknown,
) {
  try {
    const { catalog, report } = classifyOffers(
      input,
      authorizationRef,
      existing,
    );
    if (report.rejected.length) throw new Error();
    return catalog;
  } catch {
    throw new Error("Invalid offer feed or catalog");
  }
}

export function classifyOffers(
  input: string,
  authorizationRef: string,
  existing?: unknown,
) {
  fileSchema.shape.authorizationRef.parse(authorizationRef);
  if (Buffer.byteLength(input) > MAX_BYTES) throw new Error();
  const lines = input.split("\n", MAX_ROWS + 2);
  if (lines.at(-1) === "") lines.pop();
  if (!lines.length || lines.length > MAX_ROWS) throw new Error();

  const index = catalogIndex();
  const file =
    existing === undefined ? undefined : parseCatalogFile(existing, index);
  if (file && file.authorizationRef !== authorizationRef) throw new Error();
  const observations = file?.observations ?? [];
  const productIds = file?.productIds ?? observations.map(() => null);
  const catalog = { authorizationRef, observations, productIds };
  let bytes = Buffer.byteLength(JSON.stringify(catalog));
  const rejected: {
    line: number;
    reason: "invalid json" | "invalid observation";
  }[] = [];

  for (const [i, line] of lines.entries()) {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      rejected.push({ line: i + 1, reason: "invalid json" });
      continue;
    }
    try {
      const { productUrl, priceInr, quickDeliveryConfirmed, ...fields } =
        offerSchema.parse(raw);
      const needsConfirmation =
        fields.provider === "bigbasket" || fields.provider === "jiomart";
      if (needsConfirmation !== (quickDeliveryConfirmed === true)) {
        throw new Error();
      }
      const id = productId(fields.provider, productUrl);
      const [whole, fraction = ""] = priceInr.split(".");
      const pricePaise = observationSchema.shape.pricePaise.parse(
        Number(`${whole}${fraction.padEnd(2, "0")}`),
      );
      const row = { ...fields, pricePaise };
      const position = index.positions.get(observationKey(row));
      let nextBytes = bytes + Buffer.byteLength(JSON.stringify(id));
      if (position === undefined) {
        if (observations.length >= MAX_ROWS) throw new Error();
        nextBytes +=
          Buffer.byteLength(JSON.stringify(row)) +
          (observations.length ? 2 : 0);
      } else {
        if (
          !isDeepStrictEqual(observations[position], row) ||
          (productIds[position] !== null && productIds[position] !== id)
        ) {
          throw new Error();
        }
        nextBytes -= Buffer.byteLength(JSON.stringify(productIds[position]));
      }
      if (nextBytes > MAX_BYTES) throw new Error();
      const target = position ?? observations.length;
      index.record(row, id, target);
      observations[target] = row;
      productIds[target] = id;
      bytes = nextBytes;
    } catch {
      rejected.push({ line: i + 1, reason: "invalid observation" });
    }
  }
  return {
    catalog,
    report: { accepted: lines.length - rejected.length, rejected },
  };
}
