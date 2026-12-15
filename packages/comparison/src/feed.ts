import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  MAX_BYTES,
  MAX_ROWS,
  observationKey,
  observationSchema,
  parseCatalogFile,
} from "./catalog.js";
import { productId } from "./product-id.js";

const offerSchema = observationSchema.omit({ pricePaise: true }).extend({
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
    if (Buffer.byteLength(input) > MAX_BYTES) throw new Error();
    const lines = input.split("\n", MAX_ROWS + 2);
    if (lines.at(-1) === "") lines.pop();
    if (!lines.length || lines.length > MAX_ROWS) throw new Error();

    const file =
      existing === undefined ? undefined : parseCatalogFile(existing);
    if (file && file.authorizationRef !== authorizationRef) throw new Error();
    const observations = file?.observations ?? [];
    const productIds = file?.productIds ?? observations.map(() => null);
    const positions = new Map(
      observations.map((row, index) => [observationKey(row), index]),
    );

    for (const line of lines) {
      const { productUrl, priceInr, quickDeliveryConfirmed, ...fields } =
        offerSchema.parse(JSON.parse(line));
      const needsConfirmation =
        fields.provider === "bigbasket" || fields.provider === "jiomart";
      if (needsConfirmation !== (quickDeliveryConfirmed === true)) {
        throw new Error();
      }
      const id = productId(fields.provider, productUrl);
      const [whole, fraction = ""] = priceInr.split(".");
      const pricePaise = Number(`${whole}${fraction.padEnd(2, "0")}`);
      const row = { ...fields, pricePaise };
      const key = observationKey(row);
      const index = positions.get(key);
      if (index === undefined) {
        positions.set(key, observations.length);
        observations.push(row);
        productIds.push(id);
      } else {
        if (
          !isDeepStrictEqual(observations[index], row) ||
          (productIds[index] !== null && productIds[index] !== id)
        ) {
          throw new Error();
        }
        productIds[index] = id;
      }
    }

    const result = parseCatalogFile({
      authorizationRef,
      observations,
      productIds,
    });
    if (Buffer.byteLength(JSON.stringify(result)) > MAX_BYTES)
      throw new Error();
    return result;
  } catch {
    throw new Error("Invalid offer feed or catalog");
  }
}
