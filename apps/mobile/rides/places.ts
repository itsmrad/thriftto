/**
 * Pickup and drop search: the same two services, spacing and input limits as map-geo.ts, keeping
 * the name, area, city, state and point as the search returned them. A place with no city comes
 * back with `city: ""` and can't be chosen.
 */

import type { RidePlace } from "../../../packages/capture/src/rides/answer.ts";
import { indiaPoint } from "../location.ts";
import { mapAgent } from "../map-geo.ts";
import { madeUp } from "./build.ts";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function part(...values: unknown[]) {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const text = value
      .replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    // No PIN code, address of a person or markup.
    if (
      text &&
      text.length <= 80 &&
      /\p{L}/u.test(text) &&
      !/[@<>]|\d{6}/.test(text)
    )
      return text;
  }
  return "";
}

/** Every place in Photon's features or Nominatim's rows, India only. */
export function everyPlace(data: unknown): RidePlace[] {
  const features = record(data).features;
  const rows = Array.isArray(features)
    ? features
    : Array.isArray(data)
      ? data
      : [];
  const out: RidePlace[] = [];
  for (const row of rows.slice(0, 12)) {
    const item = record(row);
    const photon = !!item.properties;
    const props = record(photon ? item.properties : item.address);
    const country = props.countrycode ?? props.country_code;
    if (typeof country !== "string" || country.toUpperCase() !== "IN") continue;
    const coords = record(item.geometry).coordinates;
    const point = indiaPoint(
      photon
        ? Array.isArray(coords)
          ? { latitude: coords[1], longitude: coords[0] }
          : undefined
        : { latitude: Number(item.lat), longitude: Number(item.lon) },
    );
    if (!point) continue;
    const name = part(
      photon ? props.name : item.name,
      props.street,
      props.road,
    );
    if (!name) continue;
    const city = part(props.city, props.town, props.village);
    const area = [
      props.neighbourhood,
      props.suburb,
      props.locality,
      props.district,
      props.city_district,
    ]
      .map((value) => part(value))
      .find((value) => value && value !== name && value !== city);
    out.push({
      name,
      area: area ?? "",
      city,
      state: part(props.state),
      ...point,
    });
  }
  return out;
}

/** The list a person chooses from: no line twice. */
export function ridePlaces(data: unknown) {
  const lines = new Map<string, RidePlace>();
  for (const place of everyPlace(data))
    if (!lines.has(placeLine(place))) lines.set(placeLine(place), place);
  return [...lines.values()].slice(0, 6);
}

/** Name, area and city: what tells two places with one name apart. */
export function placeLine({ name, area, city }: RidePlace) {
  return [name, area, city].filter(Boolean).join(", ");
}

export function searchable(input: string) {
  const query = input.trim();
  return query.length >= 3 &&
    query.length <= 80 &&
    !/@|(?:\d[\s()+.-]*){7}/.test(query)
    ? query
    : undefined;
}

let nextFallback = 0;

/** `"failed"` when no service answered, so the screen never says "no places" for a dead network. */
export async function searchPlaces(
  input: string,
  signal: AbortSignal,
  submitted: boolean,
  request: typeof fetch = fetch,
  origin = madeUp,
  read = ridePlaces,
): Promise<RidePlace[] | "failed"> {
  const query = searchable(input);
  if (!query) return [];
  const params = new URLSearchParams({ q: query }).toString();
  async function lookup(url: string) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal.aborted) return "failed" as const;
    signal.addEventListener("abort", abort);
    const timer = setTimeout(abort, 5000);
    try {
      const response = await request(url, {
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
        headers: { "User-Agent": mapAgent, Accept: "application/json" },
      });
      if (response.ok) return read(await response.json());
    } catch {
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    return "failed" as const;
  }
  // A build with made-up companies searches made-up places and nothing else.
  if (origin) return lookup(`${origin}/places?${params}`);
  const primary = await lookup(
    `https://photon.komoot.io/api/?${params}&lang=en&limit=10&countrycode=in`,
  );
  if (signal.aborted || !submitted || (primary !== "failed" && primary.length))
    return primary;
  const wait = nextFallback - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  if (signal.aborted || Date.now() < nextFallback) return primary;
  nextFallback = Date.now() + 1050;
  return lookup(
    `https://nominatim.openstreetmap.org/search?${params}&format=jsonv2&addressdetails=1&accept-language=en&countrycodes=in&limit=5`,
  );
}

/** Where a page's own words lie: the same search and limits, only the first service. */
export async function findPlaces(
  words: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
  origin = madeUp,
) {
  const found = await searchPlaces(
    words,
    signal,
    false,
    request,
    origin,
    everyPlace,
  );
  return found === "failed" ? [] : found;
}
