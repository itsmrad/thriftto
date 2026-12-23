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

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const phase = (text: string) => plain(text).match(/\bphase\s*(\d+)\b/)?.[1];
/** "Sector 25A" is 25a. "Sector 25 A" and "25-A" can mean 25a or 25. */
function sectors(text: string) {
  const [, number, letter] =
    plain(text).match(/\bsector\s*(\d+[a-z]?)\b(?: ([a-z])\b)?/) ?? [];
  return [number && letter && number + letter, number].filter(Boolean);
}

/** "DLF 5" is how the map names "DLF Phase 5": the same number, and no word the user didn't type. */
function shortPhase(name: string, expected: string) {
  const words = plain(name).split(" ");
  const asked = plain(expected).split(" ");
  return (
    words.length > 1 &&
    words.at(-1) === phase(expected) &&
    words.every((word) => asked.includes(word)) &&
    !/\b(?:sector|block|pocket|ward|stage|tower)\b/.test(words.join(" "))
  );
}

export function places(data: unknown, expected = ""): Place[] {
  const requested = phase(expected);
  const inPhase = (name: string) =>
    phase(name) === requested || shortPhase(name, expected);
  const wanted = sectors(expected);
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
    const names = [
      props.neighbourhood,
      props.suburb,
      props.locality,
      photon &&
        !props.housenumber &&
        (props.osm_key === "place" ||
          // An area's outline, not a whole city's or state's.
          (props.osm_key === "boundary" &&
            /^(?:district|locality)$/.test(String(props.type)))) &&
        props.name,
      props.district,
      props.city_district,
      props.borough,
      props.hamlet,
    ]
      .map((name) => part(name))
      .filter(Boolean);
    if (requested && ![...names, city].some(inPhase)) continue;
    const shown = names.flatMap(sectors);
    if (
      wanted.length &&
      shown.length &&
      !shown.some((one) => wanted.includes(one))
    )
      continue;
    const own = requested && names.find(inPhase);
    const area =
      // Saved as the user and the stores write it, so another phase there still reads as another one.
      (own && (phase(own) ? own : own.replace(/\s*(\d+)$/, " Phase $1"))) ||
      // "HUDA Sector 43" in "Sector 43".
      (wanted.length === 1 &&
        sectors(names[0] ?? "").includes(wanted[0]) &&
        names.find((name) => plain(name) === `sector ${wanted[0]}`)) ||
      names[0];
    const locality = [...new Set([area, city].filter(Boolean))].join(", ");
    if (!locality || locality.length > 80) continue;
    const postal = String(props.postcode ?? "").trim();
    const pin = indianPin.test(postal) ? postal : "";
    if (
      !result.some((place) => place.locality === locality && place.pin === pin)
    )
      result.push({ point, locality, pin });
  }
  // The same area with its PIN says more.
  return result
    .filter(
      ({ locality, pin }) =>
        pin ||
        !result.some((other) => other.pin && other.locality === locality),
    )
    .slice(0, 5);
}

/** The same place as the map's own names may have it, or the same text. */
const mapWording = (query: string) =>
  query.replace(/\bphase[\s-]*(?=\d)/i, "").replace(/\bgurugram\b/i, "Gurgaon");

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
  let answered = false;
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
      if (response.ok && !signal.aborted) {
        const found = places(await response.json(), expected);
        answered = true;
        return found;
      }
    } catch {
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    return [];
  }
  const photon = (asked: string) =>
    lookup(
      `https://photon.komoot.io/${point ? "reverse" : "api"}/?${asked}&lang=en&limit=${point ? 1 : 10}${point ? "" : "&countrycode=in"}`,
    );
  let primary = await photon(params);
  const other = mapWording(query);
  // A service that refused or didn't answer isn't asked again.
  if (!point && answered && !primary.length && other !== query)
    primary = await photon(new URLSearchParams({ q: other }).toString());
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
