import type { CoverageStatus, PriceSearchResult } from "@thriftto/comparison";
import { PROVIDERS } from "./capture.ts";
import { indianPin } from "./location.ts";

export type LiveArea = { pin: string; city: string };

export const COVERAGE: Record<CoverageStatus, string> = {
  in_stock: "In stock",
  out_of_stock: "Out of stock",
  stale: "Prices out of date",
  no_match: "No matching item",
  no_data: "No prices yet",
};

export function pricesEndpoint(env?: { EXPO_PUBLIC_PRICES_ENDPOINT?: string }) {
  const raw = env
    ? env.EXPO_PUBLIC_PRICES_ENDPOINT
    : process.env.EXPO_PUBLIC_PRICES_ENDPOINT;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return undefined;
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.pathname.endsWith("/v2/prices") ? raw : undefined;
  } catch {
    return undefined;
  }
}

export function liveArea(input: string): LiveArea | string {
  const pin = input.trim();
  return indianPin.test(pin)
    ? { pin, city: "Deliver to" }
    : "Enter six digits, starting with 1–9.";
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 200;
const paise = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;
const time = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const provider = (value: unknown) =>
  (PROVIDERS as readonly unknown[]).includes(value);

function point(value: unknown) {
  return (
    record(value) &&
    paise(value.pricePaise) &&
    typeof value.available === "boolean" &&
    time(value.observedAt)
  );
}

function offer(value: unknown) {
  return (
    point(value) &&
    record(value) &&
    provider(value.provider) &&
    text(value.storeId) &&
    typeof value.fresh === "boolean" &&
    typeof value.lowest === "boolean" &&
    Array.isArray(value.history) &&
    value.history.every(point)
  );
}

function group(value: unknown) {
  return (
    record(value) &&
    text(value.sku) &&
    text(value.label) &&
    text(value.variant) &&
    text(value.pack) &&
    (value.lowestPricePaise === null || paise(value.lowestPricePaise)) &&
    typeof value.truncated === "boolean" &&
    Array.isArray(value.offers) &&
    value.offers.every(offer)
  );
}

function valid(value: unknown, pin: string): value is PriceSearchResult {
  return (
    record(value) &&
    value.pin === pin &&
    value.currency === "INR" &&
    typeof value.truncated === "boolean" &&
    Array.isArray(value.groups) &&
    value.groups.every(group) &&
    Array.isArray(value.coverage) &&
    value.coverage.length === PROVIDERS.length &&
    value.coverage.every(
      (entry) =>
        record(entry) &&
        provider(entry.provider) &&
        Object.hasOwn(COVERAGE, String(entry.status)),
    ) &&
    new Set(value.coverage.map((entry) => entry.provider)).size ===
      PROVIDERS.length
  );
}

const invalid = "Use 2–80 characters with a word or number.";
const unavailable = "Live prices are unavailable. Search again to retry.";

export async function livePrices(
  endpoint: string,
  pin: string,
  input: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<PriceSearchResult | string> {
  const query = input.trim();
  if (!query) return "Enter a grocery to compare.";
  if (
    query.length < 2 ||
    query.length > 80 ||
    /[\p{Cc}\p{Cf}]/u.test(input) ||
    !/[\p{L}\p{N}]/u.test(query)
  )
    return invalid;
  if (!indianPin.test(pin)) return "Enter six digits, starting with 1–9.";
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ pin, query }),
      signal,
    });
    if (response.status === 400) return invalid;
    if (!response.ok) return unavailable;
    const data: unknown = await response.json();
    return valid(data, pin) ? data : unavailable;
  } catch (error) {
    if (signal.aborted) throw error;
    return unavailable;
  }
}
