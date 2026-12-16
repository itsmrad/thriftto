import { z } from "zod";

const privateText =
  /[<>=@:{}]|https?|\b(?:address|phone|account|cookies?|password|token|flat|apartment|street|road|lane|sector|nagar|colony|pincode|deliver to|house no|block|tower|society|mobile|login|otp|session)\b|(?:\p{N}[\s().+-]*){6}/iu;
const text = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .refine((value) => !privateText.test(value.normalize("NFKC")));
const offer = z.strictObject({ title: text(120), pack: text(40) });
const money = z.int().positive().max(100_000_000);
export const request = z.discriminatedUnion("task", [
  z.strictObject({ task: z.literal("status") }),
  z.strictObject({ task: z.literal("basket"), query: text(400) }),
  z.strictObject({ task: z.literal("match"), offers: z.tuple([offer, offer]) }),
  z.strictObject({
    task: z.literal("savings"),
    totalPaise: money,
    savingsPaise: money,
    orders: z.int().min(1).max(7),
  }),
]);
const product = (max: number) =>
  text(max).refine(
    (value) => !/₹|\$|\b(?:inr|rs|rupees?|price|cost)\b/i.test(value),
  );
export const basket = z.strictObject({
  intents: z
    .array(
      z.strictObject({
        query: product(60),
        packHint: product(24).nullable(),
        qty: z.int().min(1).max(10),
      }),
    )
    .max(6),
});
export const match = z.strictObject({ same: z.boolean() });
export const explanation = z.strictObject({
  sentence: z.string().min(1).max(160),
});
export const status = z.strictObject({ available: z.literal(true) });
export type Intent = z.infer<typeof basket>["intents"][number];
export type Request = z.infer<typeof request>;

type Description = z.infer<typeof offer>;
function identity({ title, pack }: Description) {
  const words =
    title
      .normalize("NFKC")
      .toLowerCase()
      .replace(/(\d)\s+(ml|kg|g|l|pcs?)\b/g, "$1$2")
      .match(/[\p{L}\p{M}\p{N}]+(?:\.\d+)?/gu) ?? [];
  const normalized = words.filter(
    (word) => !["homogenised", "homogenized", "pouch"].includes(word),
  );
  const size = pack
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/(\d)\s+(ml|kg|g|l|pcs?)\b/g, "$1$2")
    .replace(/\s*[x×]\s*/g, "x");
  if (!normalized.length || !/\d/.test(size)) return;
  return JSON.stringify([normalized[0], normalized.sort(), size]);
}

export function compatible(a: Description, b: Description) {
  const first = identity(a);
  return !!first && first === identity(b);
}
