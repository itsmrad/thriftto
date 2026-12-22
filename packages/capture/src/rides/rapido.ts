// Rapido fare page. C2 replaces these local types.
export type Vehicle = string;
export type FareQuote = {
  company: "rapido";
  productId: string;
  vehicle: Vehicle;
  name: string;
  fare:
    | { kind: "exact"; paise: number }
    | { kind: "range"; from: number; to: number }
    | null;
  etaMin: number | null;
};

export type RapidoPlace = { name: string; city: string };
export type RapidoTrip = { pickup: RapidoPlace; drop: RapidoPlace };

export type RapidoPage = {
  pickup: string;
  drop: string;
  vehicles: FareQuote[];
};

export type RapidoAnswer =
  | { state: "ok"; data: RapidoPage }
  | { state: "empty" }
  | {
      state: "needs-user";
      why: "sign-in" | "location" | "check" | "choice";
    }
  | { state: "blocked" }
  | { state: "changed"; code: string }
  | { state: "closed"; opensAt: string | null };

const PICKUP = 'input[name="pickup"][placeholder="Enter your pickup"]';
const DROP = 'input[name="drop"][placeholder="Where are you going?"]';
const MIN_PAISE = 1_000;
const MAX_PAISE = 2_000_000;
const AMOUNT = String.raw`(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})`;
const RANGE = new RegExp(`^₹\\s*(${AMOUNT})\\s*[-–]\\s*₹\\s*(${AMOUNT})$`);
const EXACT = new RegExp(`^₹\\s*(${AMOUNT})$`);
const ETA = /^(\d{1,2})\s*mins?$/i;
const PROMO = /save\s+up\s+to|\/\s*km|per\s*km/i;
const NO_SERVICE =
  "Fare could not be calculated as no services are found for this route or location.";

/** Official renamings only. */
const CITY_SPELLINGS: readonly (readonly string[])[] = [
  ["bengaluru", "bangalore"],
  ["mumbai", "bombay"],
  ["kolkata", "calcutta"],
  ["chennai", "madras"],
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

const STATES =
  "andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal pradesh|" +
  "jharkhand|karnataka|kerala|madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|" +
  "punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|uttar pradesh|uttarakhand|west bengal|" +
  "andaman and nicobar islands|chandigarh|dadra and nagar haveli and daman and diu|delhi|" +
  "jammu and kashmir|ladakh|lakshadweep|puducherry";
/** What may follow the city, in this order. */
const AFTER_CITY = new RegExp(
  `^(?:, (?:${STATES}))?(?:,? \\d{6})?(?:, india)?$`,
);

function norm(value: unknown, max = 160): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return max > 0 && text.length > max ? null : text;
}

function pageText(doc: Document): string {
  return norm(doc.body?.textContent, 0) ?? "";
}

function hidden(node: Element): boolean {
  if (node.hasAttribute("hidden")) return true;
  const style = node.getAttribute("style") ?? "";
  return /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
}

function struck(node: Element): boolean {
  for (let el: Element | null = node; el; el = el.parentElement) {
    const tag = el.tagName.toLowerCase();
    if (tag === "s" || tag === "del" || tag === "strike") return true;
    if (/line-through/i.test(el.getAttribute("style") ?? "")) return true;
    if (hidden(el)) return true;
  }
  return false;
}

function paiseOf(raw: string): number | null {
  const n = Number(raw.replace(/,/g, ""));
  if (!Number.isInteger(n)) return null;
  const paise = n * 100;
  return paise >= MIN_PAISE && paise <= MAX_PAISE ? paise : null;
}

function fareOf(text: string): FareQuote["fare"] {
  const range = RANGE.exec(text);
  if (range?.[1] && range[2]) {
    const from = paiseOf(range[1]);
    const to = paiseOf(range[2]);
    if (from === null || to === null || from > to) return null;
    return from === to
      ? { kind: "exact", paise: from }
      : { kind: "range", from, to };
  }
  const exact = EXACT.exec(text);
  if (!exact?.[1]) return null;
  const paise = paiseOf(exact[1]);
  return paise === null ? null : { kind: "exact", paise };
}

function fareFromCard(card: Element): FareQuote["fare"] {
  let text = "";
  for (const node of [card, ...card.querySelectorAll("*")]) {
    if (node.closest(".card-header-wrap, .eta-indication")) continue;
    // A class can hide or strike a price through the stylesheet, which we cannot see.
    if (struck(node) || (node !== card && node.hasAttribute("class")))
      return null;
    // Joining text across markup can turn separate digits into a different fare.
    for (const child of node.childNodes) {
      if (child.nodeType !== 3 || !child.textContent?.trim()) continue;
      if (text) return null;
      text = child.textContent;
    }
  }
  return fareOf(norm(text) ?? "");
}

function etaFromCard(card: Element): number | null {
  const eta = ETA.exec(
    norm(card.querySelector(".eta-indication")?.textContent) ?? "",
  );
  const etaMin = eta ? Number(eta[1]) : null;
  return etaMin && etaMin > 0 ? etaMin : null;
}

function placeOf(input: Element | null): string | null {
  if (!input || !("value" in input) || typeof input.value !== "string")
    return null;
  return norm(input.value);
}

function citySpellings(city: string): Set<string> {
  const key = city.toLowerCase();
  for (const group of CITY_SPELLINGS) {
    if (group.includes(key)) return new Set(group);
  }
  return new Set([key]);
}

function samePlace(page: string, ours: RapidoPlace): boolean {
  const name = norm(ours.name);
  const city = norm(ours.city);
  if (!name || !city) return false;
  const [first, second = "", ...rest] = page
    .split(",")
    .map((part) => part.trim().toLowerCase());
  return (
    first === name.toLowerCase() &&
    citySpellings(city).has(second) &&
    AFTER_CITY.test(rest.map((part) => `, ${part}`).join(""))
  );
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

function loginShown(text: string): boolean {
  if (/enter verification code/i.test(text)) return true;
  if (/enter your mobile number/i.test(text)) return true;
  return (
    /log in to rapido/i.test(text) && /enter your phone number/i.test(text)
  );
}

function vehiclesOf(doc: Document): FareQuote[] | null {
  const rows = [...doc.querySelectorAll(".card-wrap")];
  if (!rows.length) return null;
  const out: FareQuote[] = [];
  for (const row of rows) {
    const name = norm(row.querySelector(".card-content")?.textContent);
    const fare = fareFromCard(row);
    if (!name || (PROMO.test(name) && !fare)) continue;
    const id = slug(name);
    if (!id) continue;
    out.push({
      company: "rapido",
      productId: id,
      vehicle: id,
      name,
      fare,
      etaMin: etaFromCard(row),
    });
  }
  return out.length ? out : null;
}

/** Reads the fare page. Wrong places still come back as ok; the parser drops the fare. */
export function readRapidoPage(doc: Document): RapidoAnswer {
  const text = pageText(doc);
  if (loginShown(text)) return { state: "needs-user", why: "sign-in" };
  // The same popup also appears when the page's own fare request fails.
  if (text.includes("Service unavailable") && text.includes(NO_SERVICE))
    return { state: "changed", code: "noService" };

  const pickupInput = doc.querySelector(PICKUP);
  const dropInput = doc.querySelector(DROP);
  if (!pickupInput || !dropInput) return { state: "changed", code: "noPlaces" };
  if (!doc.querySelector(".select-service") || !text.includes("Select service"))
    return { state: "changed", code: "noSelect" };
  if (
    !doc.querySelector("button.next-button") ||
    !text.includes("Continue Booking")
  )
    return { state: "changed", code: "noContinue" };

  const pickup = placeOf(pickupInput);
  const drop = placeOf(dropInput);
  if (!pickup || !drop) return { state: "changed", code: "emptyPlaces" };

  const vehicles = vehiclesOf(doc);
  if (!vehicles) return { state: "changed", code: "noVehicles" };
  if (!vehicles.some((row) => row.fare))
    return { state: "changed", code: "noFares" };
  return { state: "ok", data: { pickup, drop, vehicles } };
}

/** Fare quotes for our trip. A page that chose other places gives none. */
export function rapidoQuotes(
  answer: RapidoAnswer,
  trip: RapidoTrip,
): FareQuote[] {
  if (answer.state !== "ok") return [];
  if (!samePlace(answer.data.pickup, trip.pickup)) return [];
  if (!samePlace(answer.data.drop, trip.drop)) return [];
  return answer.data.vehicles.filter((row) => row.fare);
}
