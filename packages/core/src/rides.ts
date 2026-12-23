// Ride types and the one state function: (state, event) -> { state, effects }. Everything is plain JSON.
// The function never loads a page or stores anything itself; the app carries out the effects in order.

import { z } from "zod";
import { type IsoTime, isoTimeSchema, type Paise, text } from "./shop.js";
import type { PageAnswer, SourceId } from "./source.js";

export const RIDE_COMPANIES = [
  "uber",
  "ola",
  "rapido",
] as const satisfies readonly SourceId[];
export type Company = (typeof RIDE_COMPANIES)[number];
export type Platform = "ios" | "android";

/** One end of a trip. `state` is an Indian state or union territory. */
const tripEndSchema = z.strictObject({
  name: text(200),
  city: text(100),
  state: text(64).nullable(),
});
const tripSchema = z.strictObject({ from: tripEndSchema, to: tripEndSchema });
export type TripEnd = z.infer<typeof tripEndSchema>;
export type Trip = z.infer<typeof tripSchema>;

/** Name, city and state must all be there and agree. A missing part never matches. */
export function samePlace(ours: TripEnd, page: TripEnd) {
  const plain = (value: string | null) =>
    value?.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  return (["name", "city", "state"] as const).every(
    (part) => !!plain(ours[part]) && plain(ours[part]) === plain(page[part]),
  );
}

export type NoFare =
  | "missing"
  | "changed"
  | "second-amount"
  | "other-place"
  /** "Couldn't load, try again". Never "closed". */
  | "no-service"
  | "same-cards";
export type Fare =
  | { kind: "exact"; paise: Paise; at: IsoTime }
  | { kind: "range"; from: Paise; to: Paise; at: IsoTime }
  | { kind: "none"; why: NoFare };

/** One company's answer. A card's id is its words, never its amount; two cards with one id get no fare. */
export function faresById(
  cards: readonly { id: string; fare: Fare }[],
): Record<string, Fare> {
  return Object.fromEntries(
    cards.map(({ id, fare }) => [
      id,
      cards.filter((card) => card.id === id).length > 1
        ? { kind: "none", why: "same-cards" }
        : fare,
    ]),
  );
}

/** On needs the date of the check that turned it on. */
export type Ability =
  { on: false; checkedOn: string | null } | { on: true; checkedOn: string };
export type Abilities = Record<
  "fares" | "signIn" | "request" | "status" | "cancel",
  Ability
> & {
  /** Date of the check that found sign-in can't work here. A phone never sets it. */
  loginUnsupported: string | null;
};
/** What holds on this phone's platform. `signInUrl` is apart from the fare and booking pages. */
export type Rules = Record<Company, Abilities & { signInUrl: string | null }>;

const off: Ability = { on: false, checkedOn: null };
const OFF: Abilities = {
  fares: off,
  signIn: off,
  request: off,
  status: off,
  cancel: off,
  loginUnsupported: null,
};
export const RIDE_DATA: Record<
  Company,
  { signInUrl: string | null } & Record<Platform, Abilities>
> = {
  uber: { signInUrl: null, ios: OFF, android: OFF },
  ola: { signInUrl: null, ios: OFF, android: OFF },
  rapido: { signInUrl: null, ios: OFF, android: OFF },
};
export function rulesFor(platform: Platform): Rules {
  const one = (company: Company) => ({
    ...RIDE_DATA[company][platform],
    signInUrl: RIDE_DATA[company].signInUrl,
  });
  return { uber: one("uber"), ola: one("ola"), rapido: one("rapido") };
}

export type SignIn = "signed-in" | "needs-sign-in" | "failed" | "unknown";

/** What a ride page says about the current ride. `empty` means: signed in, and there is none. */
export const ridePageSchema = z.strictObject({
  ride: z.enum([
    "searching",
    "assigned",
    "cancelled",
    "no-driver",
    "completed",
  ]),
});
export type RidePage = z.infer<typeof ridePageSchema>;

type RideBase = {
  /** Also the press id. One confirmation makes a new one for each company. */
  id: string;
  company: Company;
  /**
   * Null: we can't say this ride was confirmed and sent here (broken saved data, or it was on the
   * page before our press). Its page is never opened.
   */
  trip: Trip | null;
  vehicle: string | null;
  checkedAt: IsoTime;
};
export type Ride = RideBase &
  (
    | {
        /** Nothing is pressed: the confirm step. `waiting` for the engine's answer. */
        state: "not-sent";
        waiting: boolean;
        asked: string[];
      }
    | {
        state: "sending";
        step: "saving" | "pressed" | "taken";
        asked: string[];
      }
    | { state: "unknown"; noRideSince: IsoTime | null; noRideTwice: boolean }
    /** `open`: the user is on the company's page to cancel there. */
    | { state: "cancelling"; open: boolean }
    | {
        state:
          | "searching"
          | "assigned"
          | "cancel-failed"
          | "cancelled"
          | "no-driver"
          | "completed"
          /** Not sent for good: given up before a press, or the page showed none and the user agreed. */
          | "no-ride";
      }
  );
export type RideState = Ride["state"];

const SETTLED: readonly string[] = [
  "cancelled",
  "no-driver",
  "completed",
  "no-ride",
];
export const isSettled = (state: RideState) => SETTLED.includes(state);
/** A ride that was, or may have been, sent and has not ended. */
const isLive = (state: RideState) => state !== "not-sent" && !isSettled(state);

/** A company has one of these at a time, so it can never have two unsettled rides or sign in under one. */
export type Slot =
  /** Covered until the sign-in address is what the page shows: the old page may hold a trip. */
  | { page: "to-sign-in" }
  | { page: "signing-in" }
  /** Signed in. Covered until the fare page is confirmed. */
  | { page: "to-fares" }
  | { page: "ride"; ride: Ride };

export type State = {
  rules: Rules;
  pages: Partial<Record<Company, Slot>>;
  /** Press ids already spent while the app runs. */
  used: string[];
};

/** Whether taps reach the company's page. Worked out from the state, never stored. */
export type Cover =
  | { cover: "covered" }
  | { cover: "signing-in" }
  | { cover: "confirmed-ride"; rideId: string };

export function coverOf(state: State, company: Company): Cover {
  const slot = state.pages[company];
  if (slot?.page === "signing-in") return { cover: "signing-in" };
  if (
    slot?.page === "ride" &&
    slot.ride.state === "cancelling" &&
    slot.ride.open
  )
    return { cover: "confirmed-ride", rideId: slot.ride.id };
  return { cover: "covered" };
}

export type Event =
  /** The switch file changed. */
  | { type: "rules"; rules: Rules }
  /** User tap. */
  | { type: "sign-in"; company: Company }
  /** The sign-in address is what the page shows now. */
  | { type: "sign-in-shown"; company: Company }
  | { type: "sign-in-result"; company: Company; outcome: SignIn }
  | { type: "fares-page"; company: Company; confirmed: boolean }
  /** The user's Book and confirmation. `asked`: unknown rides elsewhere that the user was asked about. */
  | {
      type: "confirm";
      company: Company;
      rideId: string;
      trip: Trip;
      vehicle: string;
      asked: string[];
      at: IsoTime;
    }
  /** The engine made the page `searching`, or refused to. */
  | { type: "ready"; company: Company; rideId: string }
  | { type: "busy"; company: Company; rideId: string }
  /** The write asked for by `save.ack` finished. */
  | { type: "saved"; company: Company; rideId: string; ok: boolean }
  | {
      type: "press";
      company: Company;
      rideId: string;
      answer: "accepted" | "refused";
    }
  /** Any answer of the ride page, the first or a later one. `paused`: the site is paused right now. */
  | {
      type: "answer";
      company: Company;
      rideId: string;
      answer: PageAnswer<RidePage>;
      at: IsoTime;
      paused: boolean;
    }
  /** No answer, no network, or the page died. */
  | { type: "lost"; company: Company }
  /** User tap. */
  | { type: "cancel"; company: Company; rideId: string; at: IsoTime }
  /** The user left the company's page. */
  | { type: "left"; company: Company }
  /** The user says there is no ride. */
  | { type: "no-ride"; company: Company; rideId: string };

export type Effect =
  /** Page kind in the engine. Never `release` or `close` a page any other way than these say. */
  | { type: "become"; company: Company; kind: "searching" | "locked" | "held" }
  /** Write `raw`, one write at a time. With `ack`, send `saved` once it is stored or has failed. */
  | { type: "save"; raw: string; ack?: { company: Company; rideId: string } }
  /** The only press there is. */
  | {
      type: "press";
      company: Company;
      rideId: string;
      trip: Trip;
      vehicle: string;
    }
  /** Read the ride page (again), covered. Opens it if it is gone. */
  | { type: "read"; company: Company; rideId: string }
  /** The engine's `show`. Whether taps get through is `coverOf`. */
  | { type: "show"; company: Company }
  | { type: "open-sign-in"; company: Company; url: string }
  | { type: "open-fares"; company: Company }
  /** A settled ride's page. */
  | { type: "release"; company: Company }
  /** A sign-in page, where no ride exists. */
  | { type: "close"; company: Company };

export type Step = { state: State; effects: Effect[] };

export const initial = (rules: Rules): State => ({
  rules,
  pages: {},
  used: [],
});

const rideAt = (state: State, company: Company) => {
  const slot = state.pages[company];
  return slot?.page === "ride" ? slot.ride : undefined;
};

/** Rides the user must be asked about before a request goes to `company`. */
export function unknownElsewhere(state: State, company: Company): string[] {
  return RIDE_COMPANIES.flatMap((other) => {
    const ride = rideAt(state, other);
    return other !== company && ride?.state === "unknown" ? [ride.id] : [];
  });
}

/** Checked at the confirmation and again right before the press. */
function mayAsk(state: State, company: Company, asked: string[]) {
  const { request, status, cancel } = state.rules[company];
  return (
    request.on &&
    status.on &&
    cancel.on &&
    unknownElsewhere(state, company).every((id) => asked.includes(id))
  );
}

/** A read older than this no longer says what is on the page. */
const STALE_MS = 20_000;

const savedSchema = z.object({ v: z.literal(1), rides: z.array(z.unknown()) });
/** Strict, so nothing but these fields is ever saved: a confirmation must fit it too. */
const savedRideSchema = z.strictObject({
  id: text(128),
  company: z.enum(RIDE_COMPANIES),
  trip: tripSchema.nullable(),
  vehicle: text(128).nullable(),
  state: z.string(),
  checkedAt: isoTimeSchema,
});

/** The saved form. Never a fare, driver, plate, PIN or account. */
function savedForm(state: State) {
  const rides = RIDE_COMPANIES.flatMap((company) => {
    const ride = rideAt(state, company);
    if (!ride || !isLive(ride.state)) return [];
    const { id, trip, vehicle, state: name, checkedAt } = ride;
    return [{ id, company, trip, vehicle, state: name, checkedAt }];
  });
  return JSON.stringify({ v: 1, rides });
}

const base = ({ id, company, trip, vehicle, checkedAt }: RideBase) => ({
  id,
  company,
  trip,
  vehicle,
  checkedAt,
});

function unknown(ride: Ride, noRideAt: IsoTime | null): Ride {
  const before = ride.state === "unknown" ? ride : undefined;
  const since = noRideAt && (before?.noRideSince ?? noRideAt);
  return {
    ...base(ride),
    state: "unknown",
    noRideSince: since,
    // Two signed-in reads with no ride, 15 s apart.
    noRideTwice:
      !!noRideAt &&
      !!since &&
      (!!before?.noRideTwice ||
        Date.parse(noRideAt) - Date.parse(since) >= 15_000),
  };
}

function answered(ride: Ride, answer: PageAnswer<RidePage>, at: IsoTime): Ride {
  if (isSettled(ride.state)) return ride;
  const shown = answer.state === "ok" ? answer.data.ride : undefined;
  const live = shown === "searching" || shown === "assigned";
  const read =
    answer.state === "ok" || answer.state === "empty"
      ? { ...ride, checkedAt: at }
      : ride;
  // Before our press, a ride on the page is one we must not add to.
  if (
    ride.state === "not-sent" ||
    (ride.state === "sending" && ride.step === "saving")
  )
    return live ? unknown({ ...read, trip: null, vehicle: null }, null) : ride;
  if (live) {
    if (ride.state === "cancelling")
      return ride.open
        ? { ...base(read), state: "cancelling", open: true }
        : { ...base(read), state: "cancel-failed" };
    if (ride.state === "cancel-failed")
      return { ...base(read), state: "cancel-failed" };
    return { ...base(read), state: shown };
  }
  // Right after a press, an ended ride on the page is more likely an older one.
  if (shown && ride.state !== "sending") return { ...base(read), state: shown };
  return unknown(read, answer.state === "empty" ? at : null);
}

type RideEvent = Extract<
  Event,
  {
    type:
      | "ready"
      | "busy"
      | "saved"
      | "press"
      | "answer"
      | "lost"
      | "cancel"
      | "left"
      | "no-ride";
  }
>;

function move(
  state: State,
  ride: Ride,
  event: RideEvent,
  effects: Effect[],
): Ride {
  const { company, id: rideId } = ride;
  switch (event.type) {
    case "ready":
      if (ride.state !== "not-sent" || !ride.waiting) return ride;
      if (!mayAsk(state, company, ride.asked))
        return { ...ride, waiting: false };
      return {
        ...base(ride),
        state: "sending",
        step: "saving",
        asked: ride.asked,
      };
    case "busy":
      return ride.state === "not-sent" && ride.waiting
        ? { ...ride, waiting: false }
        : ride;
    case "saved":
    case "press": {
      if (ride.state !== "sending") return ride;
      const notSent: Ride = {
        ...base(ride),
        state: "not-sent",
        waiting: false,
        asked: ride.asked,
      };
      if (event.type === "press") {
        if (ride.step !== "pressed") return ride;
        if (event.answer === "refused") return notSent;
        effects.push({ type: "read", company, rideId });
        return { ...ride, step: "taken" };
      }
      if (ride.step !== "saving") return ride;
      const { trip, vehicle } = ride;
      if (!event.ok || !trip || !vehicle || !mayAsk(state, company, ride.asked))
        return notSent;
      effects.push({ type: "press", company, rideId, trip, vehicle });
      return { ...ride, step: "pressed" };
    }
    case "answer":
      return answered(ride, event.answer, event.at);
    case "lost":
      if (ride.state === "not-sent")
        return ride.waiting ? { ...ride, waiting: false } : ride;
      // The save isn't confirmed yet, so nothing was pressed.
      if (ride.state === "sending" && ride.step === "saving")
        return {
          ...base(ride),
          state: "not-sent",
          waiting: false,
          asked: ride.asked,
        };
      return isSettled(ride.state) ? ride : unknown(ride, null);
    case "cancel": {
      if (
        !isLive(ride.state) ||
        ride.state === "sending" ||
        (ride.state === "cancelling" && ride.open)
      )
        return ride;
      effects.push({ type: "show", company });
      // Opened only for a ride sent from here that a read has just shown.
      const age = Date.parse(event.at) - Date.parse(ride.checkedAt);
      if (
        ride.trip &&
        Math.abs(age) <= STALE_MS &&
        (ride.state === "searching" ||
          ride.state === "assigned" ||
          ride.state === "cancel-failed")
      )
        return { ...base(ride), state: "cancelling", open: true };
      // Not sure: it stays covered and is read again.
      effects.push({ type: "read", company, rideId });
      return ride;
    }
    case "left":
      if (ride.state !== "cancelling" || !ride.open) return ride;
      effects.push({ type: "read", company, rideId });
      return { ...ride, open: false };
    case "no-ride":
      return ride.state === "not-sent" ||
        (ride.state === "unknown" && ride.noRideTwice)
        ? { ...base(ride), state: "no-ride" }
        : ride;
  }
}

function change(state: State, event: Event, effects: Effect[]): State {
  if (event.type === "rules") return { ...state, rules: event.rules };
  const { company } = event;
  const slot = state.pages[company];
  const ride = rideAt(state, company);
  const set = (next?: Slot): State => {
    const { [company]: _, ...pages } = state.pages;
    return {
      ...state,
      pages: next ? { ...pages, [company]: next } : pages,
    };
  };
  const free =
    !slot ||
    (!!ride &&
      (isSettled(ride.state) || (ride.state === "not-sent" && !ride.waiting)));

  if (event.type === "sign-in") {
    const { signIn, signInUrl, loginUnsupported } = state.rules[company];
    if (!free || !signIn.on || loginUnsupported || !signInUrl) return state;
    effects.push({ type: "open-sign-in", company, url: signInUrl });
    return set({ page: "to-sign-in" });
  }
  if (event.type === "sign-in-shown")
    return slot?.page === "to-sign-in" ? set({ page: "signing-in" }) : state;
  if (event.type === "sign-in-result") {
    // Also before the sign-in address shows: a signed-in user may be sent past it.
    const signing = slot?.page === "signing-in" || slot?.page === "to-sign-in";
    if (!signing || event.outcome === "needs-sign-in") return state;
    if (event.outcome === "signed-in") {
      effects.push({ type: "open-fares", company });
      return set({ page: "to-fares" });
    }
    // Failed or unknown: maybe signed in, so don't leave it open.
    effects.push({ type: "close", company });
    return set();
  }
  if (event.type === "fares-page") {
    if (slot?.page !== "to-fares") return state;
    if (!event.confirmed) effects.push({ type: "close", company });
    return set();
  }
  if (event.type === "confirm") {
    const { rideId: id, trip, vehicle, asked, at } = event;
    // One id is one ride: `asked` and `used` go by it.
    const taken =
      state.used.includes(id) ||
      RIDE_COMPANIES.some(
        (other) => other !== company && rideAt(state, other)?.id === id,
      );
    const fits = savedRideSchema.safeParse({
      id,
      company,
      trip,
      vehicle,
      state: "sending",
      checkedAt: at,
    }).success;
    if (!free || taken || !fits || !mayAsk(state, company, asked)) return state;
    effects.push({ type: "become", company, kind: "searching" });
    return set({
      page: "ride",
      ride: {
        id,
        company,
        trip,
        vehicle,
        checkedAt: at,
        state: "not-sent",
        waiting: true,
        asked,
      },
    });
  }
  if (slot && slot.page !== "ride") {
    if (event.type !== "left" && event.type !== "lost") return state;
    effects.push({ type: "close", company });
    return set();
  }
  // A late answer for an earlier ride says nothing about this one.
  if (!ride) return state;
  if (
    event.type !== "left" &&
    event.type !== "lost" &&
    event.rideId !== ride.id
  )
    return state;

  const next = move(state, ride, event, effects);
  if (isSettled(next.state) && !isSettled(ride.state))
    effects.push({ type: "release", company });
  if (next.state === "unknown" && ride.state !== "unknown")
    effects.push({ type: "read", company, rideId: ride.id });
  if (
    next.state === "not-sent" &&
    event.type !== "busy" &&
    (ride.state === "sending" || (ride.state === "not-sent" && ride.waiting))
  )
    effects.push({ type: "become", company, kind: "held" });
  if (
    event.type === "answer" &&
    event.answer.state === "ok" &&
    !isSettled(ride.state)
  ) {
    const shown = event.answer.data.ride;
    // `locked` may be granted on a paused site's page, so the pause is checked first.
    if (shown === "assigned" && !event.paused)
      effects.push({ type: "become", company, kind: "locked" });
    if (shown === "searching")
      effects.push({ type: "become", company, kind: "searching" });
  }
  if (next === ride) return state;
  const moved = set({ page: "ride", ride: next });
  return effects.some((effect) => effect.type === "press")
    ? { ...moved, used: [...state.used, ride.id] }
    : moved;
}

export function reduce(state: State, event: Event): Step {
  const effects: Effect[] = [];
  const next = change(state, event, effects);
  const raw = savedForm(next);
  if (raw !== savedForm(state)) {
    const ride = event.type === "ready" && rideAt(next, event.company);
    effects.push({
      type: "save",
      raw,
      ...(ride &&
        ride.state === "sending" && {
          ack: { company: ride.company, rideId: ride.id },
        }),
    });
  }
  return { state: next, effects };
}

/**
 * The state after a start. `raw` is what the last `save` wrote, or null when nothing ever was.
 * Every ride that had not ended is `unknown`, and data we can't read makes `unknown` rides, never none.
 * A storage read that failed is not null: pass "" for it. Load before sending any event.
 */
export function load(raw: string | null, rules: Rules, now: IsoTime): Step {
  const state = initial(rules);
  if (raw === null) return { state, effects: [] };
  const rides: Partial<Record<Company, Ride>> = {};
  const lost = (company: Company) => {
    rides[company] ??= {
      id: `lost-${company}`,
      company,
      trip: null,
      vehicle: null,
      checkedAt: now,
      state: "unknown",
      noRideSince: null,
      noRideTwice: false,
    };
  };
  try {
    for (const entry of savedSchema.parse(JSON.parse(raw)).rides) {
      const good = savedRideSchema.safeParse(entry);
      if (good.success) {
        const { state: name, ...ride } = good.data;
        if (SETTLED.includes(name)) continue;
        rides[ride.company] = {
          ...ride,
          state: "unknown",
          noRideSince: null,
          noRideTwice: false,
        };
      } else {
        const named = savedRideSchema.shape.company.safeParse(
          (entry as { company?: unknown } | null)?.company,
        );
        for (const company of named.success ? [named.data] : RIDE_COMPANIES)
          lost(company);
      }
    }
  } catch {
    RIDE_COMPANIES.forEach(lost);
  }
  const effects: Effect[] = [];
  for (const company of RIDE_COMPANIES) {
    const ride = rides[company];
    if (!ride) continue;
    state.pages[company] = { page: "ride", ride };
    effects.push(
      { type: "read", company, rideId: ride.id },
      { type: "become", company, kind: "searching" },
    );
  }
  effects.push({ type: "save", raw: savedForm(state) });
  return { state, effects };
}
