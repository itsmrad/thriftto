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
  bookable: boolean;
};

export type RapidoTrip = { pickup: string; drop: string };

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
const RANGE = /₹\s*([\d,]+)\s*[-–]\s*₹\s*([\d,]+)/;
const EXACT = /₹\s*([\d,]+)/;
const ETA = /\b(\d{1,2})\s*mins?\b/i;
const PROMO = /save\s+up\s+to|\/\s*km|per\s*km/i;
const NO_SERVICE =
  "Fare could not be calculated as no services are found for this route or location.";

function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text && text.length <= 160 ? text : null;
}

function pageText(doc: Document): string {
  const raw = doc.body?.textContent;
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function struck(node: Element): boolean {
  const tag = node.tagName.toLowerCase();
  if (tag === "s" || tag === "del" || tag === "strike") return true;
  const style = node.getAttribute("style") ?? "";
  return /line-through/i.test(style);
}

/** Visible text of a node, without struck-out prices. */
function shown(root: Element): string {
  const copy = root.cloneNode(true) as Element;
  for (const node of [...copy.querySelectorAll("s, del, strike, [style]")]) {
    if (struck(node)) node.remove();
  }
  return clean(copy.textContent) ?? "";
}

function paiseOf(raw: string): number | null {
  const n = Number(raw.replace(/,/g, ""));
  if (!Number.isInteger(n)) return null;
  const paise = n * 100;
  return paise >= MIN_PAISE && paise <= MAX_PAISE ? paise : null;
}

function fareOf(text: string): FareQuote["fare"] {
  if (PROMO.test(text)) return null;
  const range = RANGE.exec(text);
  if (range?.[1] && range[2]) {
    const from = paiseOf(range[1]);
    const to = paiseOf(range[2]);
    if (from === null || to === null || from > to) return null;
    return from === to
      ? { kind: "exact", paise: from }
      : { kind: "range", from, to };
  }
  const amounts = [...text.matchAll(new RegExp(EXACT, "g"))];
  if (amounts.length !== 1 || !amounts[0]?.[1]) return null;
  const paise = paiseOf(amounts[0][1]);
  return paise === null ? null : { kind: "exact", paise };
}

function placeOf(input: Element | null): string | null {
  if (!input) return null;
  const value =
    "value" in input && typeof input.value === "string" ? input.value : "";
  return clean(value) ?? clean(input.getAttribute("value"));
}

function samePlace(page: string, ours: string): boolean {
  const a = page.toLowerCase();
  const b = ours.toLowerCase();
  return a === b || a.startsWith(`${b},`) || b.startsWith(`${a},`);
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

function signedInPage(text: string): boolean {
  return (
    /log in to rapido/i.test(text) &&
    (/enter your phone number/i.test(text) ||
      /enter your mobile number/i.test(text))
  );
}

function vehiclesOf(doc: Document): FareQuote[] | null {
  const rows = [...doc.querySelectorAll(".card-wrap")];
  if (!rows.length) return null;
  const out: FareQuote[] = [];
  for (const row of rows) {
    const text = shown(row);
    if (!text) continue;
    const fare = fareOf(text);
    const name = clean(
      text
        .replace(RANGE, " ")
        .replace(EXACT, " ")
        .replace(ETA, " ")
        .replace(/\bvia app\b/gi, " ")
        .replace(PROMO, " ")
        .replace(/\/\s*km/gi, " "),
    );
    if (!name) continue;
    const id = slug(name);
    if (!id) continue;
    const eta = ETA.exec(text);
    const etaMin = eta ? Number(eta[1]) : null;
    out.push({
      company: "rapido",
      productId: id,
      vehicle: id,
      name,
      fare,
      etaMin: etaMin && etaMin > 0 ? etaMin : null,
      bookable: !/\bvia app\b/i.test(text),
    });
  }
  return out.length ? out : null;
}

/** Reads the fare page. Wrong places still come back as ok; the parser drops the fare. */
export function readRapidoPage(doc: Document): RapidoAnswer {
  const text = pageText(doc);
  if (signedInPage(text)) return { state: "needs-user", why: "sign-in" };
  if (text.includes("Service unavailable") && text.includes(NO_SERVICE))
    return { state: "closed", opensAt: null };

  const pickupInput = doc.querySelector(PICKUP);
  const dropInput = doc.querySelector(DROP);
  if (!pickupInput || !dropInput) return { state: "changed", code: "noPlaces" };
  if (!text.includes("Select service"))
    return { state: "changed", code: "noSelect" };
  if (!text.includes("Continue Booking"))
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
  const pickup = clean(trip.pickup);
  const drop = clean(trip.drop);
  if (!pickup || !drop) return [];
  if (!samePlace(answer.data.pickup, pickup)) return [];
  if (!samePlace(answer.data.drop, drop)) return [];
  return answer.data.vehicles.filter((row) => row.fare);
}
