/**
 * Whether the two addresses a company's page shows are the places the person chose. The page picks
 * its own place for our name, so its fares can be for another trip.
 */
import type {
  RidePlace,
  RideTrip,
} from "../../../packages/capture/src/rides/answer.ts";
import type { Coordinates } from "../location.ts";

/** `unsure`: the fares may be shown, with the note that the places need a look. */
export type Match = "same" | "unsure" | "elsewhere";
const FAR_M = 2000;

/** One city under two names. */
const CITIES = [
  ["bengaluru", "bangalore"],
  ["mumbai", "bombay"],
  ["kolkata", "calcutta"],
  ["chennai", "madras"],
  ["delhi", "new delhi"],
  ["puducherry", "pondicherry"],
  ["kochi", "cochin"],
  ["vadodara", "baroda"],
  ["thiruvananthapuram", "trivandrum"],
  ["gurugram", "gurgaon"],
  ["mysuru", "mysore"],
  ["mangaluru", "mangalore"],
  ["belagavi", "belgaum"],
  ["hubballi", "hubli"],
  ["prayagraj", "allahabad"],
];
const STATES = new Set(
  (
    "andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal pradesh|" +
    "jharkhand|karnataka|kerala|madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|" +
    "punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|uttar pradesh|uttarakhand|west bengal|" +
    "andaman and nicobar islands|chandigarh|dadra and nagar haveli and daman and diu|delhi|" +
    "jammu and kashmir|ladakh|lakshadweep|puducherry"
  ).split("|"),
);

/** Towns of the state Puducherry far from the city Puducherry. */
const TOWNS = ["karaikal", "mahe", "mahé", "yanam"];

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

function sameCity(a: string, b: string) {
  const [x, y] = [plain(a), plain(b)];
  return (
    x === y || CITIES.some((names) => names.includes(x) && names.includes(y))
  );
}

/** What the words alone say. The end of an address is city, state, PIN and "India", in that order. */
export function compareWords(address: string, ours: RidePlace): Match {
  const parts = address.split(",").map(plain);
  if (parts.at(-1) === "india") parts.pop();
  const last = parts
    .pop()
    ?.replace(/(?:^|[\s-])\d{3} ?\d{3}$/, "")
    .trim();
  if (last) parts.push(last);
  const state = plain(ours.state);
  const end = parts.at(-1) ?? "";
  const named = STATES.has(end) || (!!state && end === state);
  let shown = "";
  if (named && sameCity(parts.at(-2) ?? "", ours.city)) {
    shown = end;
    parts.pop();
  } else if (!sameCity(end, ours.city)) return "elsewhere";
  if (
    sameCity(ours.city, "puducherry") &&
    parts.some((part) => TOWNS.includes(part))
  )
    return "elsewhere";
  if (shown && state && shown !== state) return "elsewhere";
  parts.pop();
  const [name, area, ...more] = parts;
  return name === plain(ours.name) &&
    !more.length &&
    // Without an area on both sides it may be another place of that name.
    area &&
    area === plain(ours.area) &&
    shown &&
    state
    ? "same"
    : "unsure";
}

export function metres(a: Coordinates, b: Coordinates) {
  const middle = ((a.latitude + b.latitude) * Math.PI) / 360;
  return (
    Math.hypot(
      a.latitude - b.latitude,
      (a.longitude - b.longitude) * Math.cos(middle),
    ) * 111_195
  );
}

/** Every place the search knows for these words, or none when it can't tell. */
export type Find = (words: string) => Promise<readonly RidePlace[]>;

async function comparePlace(address: string, ours: RidePlace, find: Find) {
  const words = compareWords(address, ours);
  if (words === "elsewhere") return words;
  const name = address.split(",")[0]?.trim() ?? "";
  // Its position is known only from places of just that name, in our city.
  const known = (await find(`${name}, ${ours.city}`)).filter(
    (place) =>
      plain(place.name) === plain(name) && sameCity(place.city, ours.city),
  );
  const far = known.filter((place) => metres(place, ours) > FAR_M).length;
  if (known.length && far === known.length) return "elsewhere";
  return known.length && !far ? words : "unsure";
}

export async function comparePlaces(
  { pickup, drop }: { pickup: string; drop: string },
  trip: RideTrip,
  find: Find,
): Promise<Match> {
  const first = (address: string) => plain(address.split(",")[0] ?? "");
  const [from, to] = [plain(trip.pickup.name), plain(trip.drop.name)];
  // One address for both, or the trip the other way round.
  if (
    plain(pickup) === plain(drop) ||
    (from !== to && first(pickup) === to && first(drop) === from)
  )
    return "elsewhere";
  const matches = [
    compareWords(pickup, trip.pickup),
    compareWords(drop, trip.drop),
  ];
  if (matches.includes("elsewhere")) return "elsewhere";
  for (const [i, end] of (["pickup", "drop"] as const).entries()) {
    matches[i] = await comparePlace({ pickup, drop }[end], trip[end], find);
    if (matches[i] === "elsewhere") return "elsewhere";
  }
  return matches.includes("unsure") ? "unsure" : "same";
}
