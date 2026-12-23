import type { Provider } from "./capture.ts";
import type { Area } from "./location.ts";
import {
  alsoCity,
  pinFits,
  region,
  stateName,
  statePrefixes,
  unsettled,
  words,
} from "./place-words.ts";

/** What a store's page shows as its place. It can hold a home address: never log, save or send it. */
export type Header = {
  text: string;
  /** Said to a screen reader, if the store gives one. */
  label: string;
  /** Each text on its own, as the page holds it. */
  parts: string[];
};
export type Place =
  | { says: "place"; text: string }
  /** `sure`: the store's prices are for another area, so they count nowhere. Otherwise it may only be a road's name. */
  | { says: "other"; shown: string; ours: string; sure: boolean }
  | { says: "nothing" };

/**
 * The ONLY parts left out when two headers are compared: a delivery time that stands alone in its text.
 * Stores without a line were never seen with one. Everything else counts letter for letter.
 */
export const CUT: Partial<Record<Provider, RegExp>> = {
  blinkit: /^delivery in \d{1,3} ?min(?:s|utes?)?$/i,
  zepto: /^(?:delivery in )?\d{1,3} ?min(?:s|utes?)?$/i,
  instamart: /^\d{1,3} ?min(?:s|utes?)?$/i,
  "flipkart-minutes": /^(?:in )?\d{1,3} ?min(?:s|utes?)?$/i,
};
const kept = (provider: Provider, { parts }: Header) =>
  parts.filter((part) => part.trim() && !CUT[provider]?.test(part.trim()));

/** Exactly what has to stay the same for a user's yes to stand. */
export const comparedText = (provider: Provider, header: Header) =>
  JSON.stringify([kept(provider, header), header.label]);

/** The page's answer, or null when it couldn't read one place. */
export function parseHeader(json: string): Header | null {
  try {
    const { text, label, parts } = JSON.parse(json);
    return typeof text === "string" &&
      text.trim() &&
      typeof label === "string" &&
      Array.isArray(parts) &&
      parts.every((part) => typeof part === "string")
      ? { text: text.trim(), label, parts }
      : null;
  } catch {
    return null;
  }
}

/**
 * The known cities by state, each with its other names. A city that isn't here reads as a locality: then the user has to notice it.
 * Those under "" have their name in more than one state, or may have: they tell nothing about a PIN.
 */
export const citiesByState: Record<string, string> = {
  delhi: "Delhi,New Delhi",
  haryana: "Faridabad;Gurugram,Gurgaon;Panchkula;Panipat",
  punjab: "Amritsar;Jalandhar;Ludhiana;Mohali;Zirakpur",
  chandigarh: "Chandigarh",
  "jammu kashmir": "Jammu",
  "uttar pradesh":
    "Agra;Aligarh;Bareilly;Ghaziabad;Greater Noida;Jhansi;Kanpur;Lucknow;Meerut;Moradabad;Noida;Prayagraj,Allahabad;Varanasi",
  uttarakhand: "Dehradun;Haridwar",
  rajasthan: "Ajmer;Bikaner;Jaipur;Jodhpur",
  gujarat: "Ahmedabad;Rajkot;Surat;Vadodara,Baroda",
  maharashtra:
    "Kolhapur;Mumbai,Bombay;Nagpur;Nashik,Nasik;Navi Mumbai;Pune;Thane",
  goa: "Goa",
  "madhya pradesh": "Bhopal;Gwalior;Indore;Jabalpur",
  telangana: "Hyderabad;Warangal",
  "andhra pradesh": "Guntur;Vijayawada;Visakhapatnam,Vizag",
  karnataka:
    "Belagavi,Belgaum;Bengaluru,Bangalore;Hubballi,Hubli;Mangaluru,Mangalore;Mysuru,Mysore",
  "tamil nadu": "Chennai;Coimbatore;Madurai;Salem;Tiruchirappalli,Trichy",
  puducherry: "Puducherry,Pondicherry",
  kerala: "Kochi,Cochin;Kozhikode,Calicut;Thiruvananthapuram,Trivandrum",
  "west bengal": "Asansol;Kolkata,Calcutta;Siliguri",
  odisha: "Bhubaneswar;Cuttack",
  assam: "Guwahati",
  bihar: "Patna",
  jharkhand: "Dhanbad;Jamshedpur;Ranchi",
  "": "Aurangabad,Chhatrapati Sambhajinagar;Durgapur;Kota;Raipur;Secunderabad;Srinagar;Udaipur",
};
const cities = Object.entries(citiesByState)
  .flatMap(([state, entries]) =>
    entries.split(";").flatMap((entry) => {
      const names = entry.split(",");
      const city = words(names[0] ?? "");
      return names.map((name) => ({ name, city, state }));
    }),
  )
  // "Navi Mumbai" is found before "Mumbai".
  .sort((a, b) => b.name.length - a.name.length);

/** Addresses there are written with either name, so one never proves that a store is set to the other. */
const neighbours = [
  ["hyderabad", "secunderabad"],
  ["mumbai", "navi mumbai", "thane"],
  ["noida", "greater noida"],
  ["chandigarh", "mohali", "zirakpur"],
];

/** The known cities in a text, longest name first, each found only once. */
function citiesIn(text: string) {
  // The state's name holds a city.
  let left = ` ${words(text)} `.replace(/ jammu (?:and )?kashmir /g, " | ");
  return cities.filter(({ name }) => {
    const found = ` ${words(name)} `;
    if (!left.includes(found)) return false;
    left = left.replaceAll(found, " | ");
    return true;
  });
}

/** The text names a known city, by any of its names, or the one a look-up found. */
export function hasCity(text: string, found: string) {
  const city = words(found);
  return (
    citiesIn(text).length > 0 ||
    (!!city && ` ${words(text)} `.includes(` ${city} `))
  );
}
/** A typed area with the city a look-up found. It only adds to what the user typed, and only a missing city. */
export function withCity(text: string, found: string) {
  const base = text.replace(/[\s,]+$/, "");
  const full = `${base}, ${found}`;
  // An area longer than 80 characters isn't restored.
  return found &&
    /\p{L}/u.test(text) &&
    // A second part may be the user's own town: a city behind it could never be proven.
    !base.includes(",") &&
    !hasCity(text, found) &&
    full.length <= 80
    ? full
    : text;
}

const commaParts = (text: string) => text.split(/[,⌄|•·]/);
// What stands before the place on its line. A line break alone ends no part: "Delhi" over "Road" is one road.
const lead =
  /^(?:(?:deliver(?:y|ing)?(?: to| in)?|\d+ min(?:s|utes?)?|in|to|home|work|office|other)\b ?)+/;
/** The parts of a text that may be a whole place. Before a dash there may be a road: "Mumbai - Pune Highway". */
const wholeParts = (text: string) =>
  commaParts(text).map((part) =>
    words(part.replace(/^.*\s[-–]\s/s, "")).replace(lead, ""),
  );
/** The known cities that stand alone in their part: "Old Delhi Road" isn't one. */
function wholeCities(parts: string[]) {
  return cities.filter(({ name }) => parts.includes(words(name)));
}
/** The PIN that ends a part, unless it may be a house number. */
function endPin(part: string) {
  const [, before = "", pin = ""] =
    /^(.*?)(?<!\d)([1-9]\d{2}[^\S\n]*\d{3})\s*(?:india\s*)?$/is.exec(part) ??
    [];
  return /\b(?:plot|flat|house|tower|sco)\b\W*(?:\w+\W+)?$/i.test(before)
    ? ""
    : pin.replace(/\D/g, "");
}

// Words of labels, buttons and prompts, a few of them in Hindi. Text that holds nothing else names no place.
const plain = new Set(
  "home house work office hotel other others friend friends family default saved address addresses location locations area pin code pincode map delivery deliver delivering express fast current precise exact new my your the and to at in on for from of here now where change edit add select choose set up setup provide enter update detect allow enable share use please a me you we should locate getting outside tap pick spot flat no street name search पता घर लोकेशन डिलीवरी".split(
    " ",
  ),
);
const prompt =
  /\b(?:select|choose|search|getting|set|setup|provide|add|change|enter|update|detect|allow|enable|share|use|selected)\b.*\b(?:location|address|pin ?code|area)\b/;
/** The store says that it isn't there for the user now. */
const status =
  /\b(?:unavailable|closed|paused|denied|offline|unknown|no internet|open(?:s|ing) soon|outside (?:\p{L}+ )*area|(?:not|don t|can t|cannot|no) (?:\p{L}+ )?(?:deliver\p{L}*|available|possible|accepting|found))\b/u;
/** Choose, add, available, not. */
const hindi = /(?<!\S)(?:चुनें|जोड़ें|उपलब्ध|नहीं)(?!\S)/;
const signIn = /\b(?:log ?in|sign ?in|sign ?up)\b/;
const time =
  /\d.*\b(?:min(?:s|utes?)?|h(?:ou)?rs?|am|pm)\b|\b(?:today|tomorrow|tonight|slots?)\b/;

/** What a header says about the area. Only a place that nothing speaks against can be asked about. A PIN alone is enough to speak against it. */
export function placeOf(
  provider: Provider,
  header: Header | null | undefined,
  area: Pick<Area, "pin" | "locality">,
): Place {
  if (!header) return { says: "nothing" };
  const all = [header.text, header.label, ...header.parts].join("\n");
  const locality = area.locality ?? "";
  const own = words(locality.split(",")[0] ?? "");
  const rest = locality.split(",").slice(1).join(",");
  const ownCities = citiesIn(rest).length ? citiesIn(rest) : citiesIn(locality);
  const other = (shown: string, sure: boolean, ours = area.pin) => ({
    says: "other" as const,
    shown,
    ours,
    sure,
  });
  const visible = [header.text, header.label];
  const against: ReturnType<typeof other>[] = [];
  const pins =
    all
      .match(/(?<!\d)\d{3}[^\S\n]*[-‐‑–]?[^\S\n]*\d{3}(?!\d)/g)
      ?.map((found) => found.replace(/\D/g, "")) ?? [];
  const pin = pins.find((found) => found !== area.pin);
  if (pin) {
    const sure = pins.includes(area.pin)
      ? ""
      : visible.flatMap(commaParts).map(endPin).find(Boolean);
    against.push(other(sure || pin, !!sure));
  }
  // The area's own name may hold a city: "Delhi Gate" isn't Delhi.
  const isCity = citiesIn(own).some(({ name }) => words(name) === own);
  let left = ` ${words(all)} `.replace(/ (?:delhi )?ncr /g, " | ");
  if (own && !isCity) left = left.replaceAll(` ${own} `, " | ");
  const parts = visible.flatMap(wholeParts);
  const alone = wholeCities(parts);
  // Typed without a comma, the area ends in its city: "Delhi Road" has none.
  const mine = rest
    ? wholeCities(wholeParts(locality))
    : ownCities.filter(({ name }) =>
        ` ${words(locality)}`.endsWith(` ${words(name)}`),
      );
  // Without the user's own city the PIN tells the state, if no other state has PINs that begin like it.
  const states = Object.keys(statePrefixes).filter((s) => pinFits(s, area.pin));
  const home = !mine.length && states.length === 1 ? states[0] : undefined;
  const maybeMine = (c: { city: string; state: string }) =>
    c.state === home || mine.some((m) => m.city === c.city);
  // Beside the user's own city another one's name proves nothing. Delhi is a state too: the PIN tells.
  const beside = alone.some(maybeMine);
  const provesOther = (city: string, state: string) =>
    !beside &&
    (alsoCity.test(city) || !!mine.length || (!!home && !!state)) &&
    !neighbours.some(
      (names) =>
        names.includes(city) &&
        cities.some((c) => names.includes(c.city) && maybeMine(c)),
    );
  for (const { name, city, state } of citiesIn(left.replaceAll("|", "x")))
    if (
      alsoCity.test(city)
        ? !pinFits(city, area.pin)
        : !ownCities.some((mine) => mine.city === city)
    )
      against.push(
        other(
          name,
          alone.some((whole) => whole.name === name) &&
            provesOther(city, state),
          ownCities.length ? rest.split(",")[0]?.trim() || area.pin : area.pin,
        ),
      );
  left = left
    .replaceAll(" orissa ", " odisha ")
    .replace(/ (jammu|andaman|dadra|haveli|daman) and (?=\p{L})/gu, " $1 ");
  const shownStates = parts.map(stateName);
  for (const state of Object.keys(statePrefixes))
    if (left.includes(` ${state} `) && !pinFits(state, area.pin))
      against.push(
        other(
          state.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase()),
          shownStates.includes(state) &&
            (!alsoCity.test(state) || provesOther(state, state)),
        ),
      );
  const [first] = against.sort((a, b) => Number(b.sure) - Number(a.sure));
  if (first) return first;
  if (!locality) return { says: "nothing" };
  // A digit of another script could be a PIN this can't check.
  if (
    /(?!\d)\p{Nd}/u.test(all) ||
    unsettled.test(all) ||
    status.test(words(all)) ||
    hindi.test(words(all.normalize("NFC"))) ||
    signIn.test(words(all))
  )
    return { says: "nothing" };
  const shown = words(header.text).replaceAll(" ", "");
  const names = kept(provider, header)
    .flatMap((part) => part.split(/[\n,⌄|•·]| [-–] /))
    .map((part) => words(part).replace(/^deliver(?:y|ing)? (?:to|in)\b ?/, ""));
  const named =
    !names.some((part) => prompt.test(part)) &&
    names.some(
      (part) =>
        // A drawing's title or hidden text isn't what the user confirms. The pieces may touch.
        shown.includes(part.replaceAll(" ", "")) &&
        ![time, region].some((known) => known.test(part)) &&
        part
          .split(" ")
          .some((word) => /\p{L}{2}/u.test(word) && !plain.has(word)),
    );
  return named ? { says: "place", text: header.text } : { says: "nothing" };
}
