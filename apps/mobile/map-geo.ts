import { type Coordinates, indianPin, indiaPoint } from "./location.ts";
import { mock } from "./mock-origin.ts";

export const mapOrigin = "https://map.thriftto.invalid/";
export const mapAgent =
  "thriftto/0.1.0 (com.itsmrad.thriftto; https://github.com/itsmrad/thriftto)";

export function mapMessage(url: string, raw: string) {
  if (
    ![mapOrigin, mapOrigin.slice(0, -1), "about:blank"].includes(url) ||
    typeof raw !== "string" ||
    raw.length > 100
  )
    return;
  try {
    const data = JSON.parse(raw);
    if (!data || Object.keys(data).length !== 2) return;
    return indiaPoint({ latitude: data.lat, longitude: data.lng });
  } catch {
    return;
  }
}

export type Place = { point: Coordinates; locality: string; pin: string };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function part(...values: unknown[]) {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const text = value.trim().replace(/\s+/g, " ");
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

function phase(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .match(/\bphase\s*(\d+)\b/)?.[1];
}

export function places(data: unknown, expected = ""): Place[] {
  const requested = phase(expected);
  const features = record(data).features;
  const rows = Array.isArray(features)
    ? features
    : Array.isArray(data)
      ? data
      : [data];
  const result: Place[] = [];
  for (const row of rows.slice(0, 12)) {
    const item = record(row);
    const photon = !!item.properties;
    const props = record(photon ? item.properties : item.address);
    const country = props.countrycode ?? props.country_code;
    if (typeof country !== "string" || country.toUpperCase() !== "IN") continue;
    const geometry = record(item.geometry);
    const coords = geometry.coordinates;
    if (photon && (geometry.type !== "Point" || !Array.isArray(coords)))
      continue;
    const point = indiaPoint(
      photon
        ? {
            latitude: (coords as unknown[])[1],
            longitude: (coords as unknown[])[0],
          }
        : { latitude: Number(item.lat), longitude: Number(item.lon) },
    );
    if (!point) continue;
    const city = part(
      props.city,
      props.town,
      props.village,
      props.county,
      props.state,
    );
    const area = part(
      props.neighbourhood,
      props.suburb,
      props.locality,
      photon && !props.housenumber && props.osm_key === "place" && props.name,
      props.district,
      props.city_district,
      props.borough,
      props.hamlet,
    );
    const locality = [...new Set([area, city].filter(Boolean))].join(", ");
    if (!locality || locality.length > 80) continue;
    if (requested && phase(locality) !== requested) continue;
    const postal = String(props.postcode ?? "").trim();
    const pin = indianPin.test(postal) ? postal : "";
    if (
      !result.some((place) => place.locality === locality && place.pin === pin)
    )
      result.push({ point, locality, pin });
    if (result.length === 5) break;
  }
  return result;
}

let nextFallback = 0;

export async function geocode(
  input: string | Coordinates,
  signal: AbortSignal,
  request: typeof fetch,
  submitted = false,
  selection?: Place,
) {
  if (mock)
    return [
      {
        point: { latitude: 22, longitude: 80.1 },
        locality: "Example Park",
        pin: "500001",
      },
    ];
  const query = typeof input === "string" ? input.trim() : "";
  const point = typeof input === "string" ? undefined : indiaPoint(input);
  const picked =
    point &&
    selection &&
    Math.abs(selection.point.latitude - point.latitude) < 0.0001 &&
    Math.abs(selection.point.longitude - point.longitude) < 0.0001
      ? selection
      : undefined;
  const expected = picked?.locality ?? query;
  if (
    !point &&
    (query.length < 3 ||
      query.length > 80 ||
      /@|(?:\d[\s()+.-]*){7}/.test(query))
  )
    return [];
  const params = point
    ? `lat=${point.latitude}&lon=${point.longitude}`
    : new URLSearchParams({ q: query }).toString();
  async function lookup(url: string) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal.aborted) return [];
    signal.addEventListener("abort", abort);
    const timer = setTimeout(abort, 5000);
    try {
      const response = await request(url, {
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
        headers: { "User-Agent": mapAgent, Accept: "application/json" },
      });
      if (response.ok && !signal.aborted)
        return places(await response.json(), expected);
    } catch {
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    return [];
  }
  const primary = await lookup(
    `https://photon.komoot.io/${point ? "reverse" : "api"}/?${params}&lang=en&limit=${point ? 1 : 10}${point ? "" : "&countrycode=in"}`,
  );
  if (
    signal.aborted ||
    (!point && !submitted) ||
    (point ? primary[0]?.pin : primary.length)
  )
    return primary;
  if (Date.now() < nextFallback)
    await new Promise((resolve) =>
      setTimeout(resolve, nextFallback - Date.now()),
    );
  if (signal.aborted) return primary;
  const known = primary.length || !picked ? primary : [picked];
  if (Date.now() < nextFallback) return known;
  nextFallback = Date.now() + 1050;
  const fallback = await lookup(
    `https://nominatim.openstreetmap.org/${point ? "reverse" : "search"}?${params}&format=jsonv2&addressdetails=1&accept-language=en${point ? "&zoom=16" : "&countrycodes=in&limit=5"}`,
  );
  return fallback.length || signal.aborted ? fallback : known;
}
