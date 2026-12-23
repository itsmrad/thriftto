// Ride types and the one state function: (state, event) -> { state, effects }. Everything is plain JSON.
// The function never loads a page or stores anything itself; the app carries out the effects in order.

import { z } from "zod";
import {
  type IsoTime,
  isoTimeSchema,
  type Paise,
  positivePaiseSchema,
  text,
} from "./shop.js";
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
/** What the user can agree to pay: an amount or a range, never "none". */
export type PricedFare = Exclude<Fare, { kind: "none" }>;
const pricedSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("exact"),
    paise: positivePaiseSchema,
    at: isoTimeSchema,
  }),
  z
    .strictObject({
      kind: z.literal("range"),
      from: positivePaiseSchema,
      to: positivePaiseSchema,
      at: isoTimeSchema,
    })
    .refine(({ from, to }) => from <= to),
]);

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
/** What holds for a company on either platform. `signInUrl` is apart from the fare and booking pages. */
type SignInData = { signInUrl: string | null; needsSignIn: boolean };
/** What holds on this phone's platform. */
export type Rules = Record<Company, Abilities & SignInData>;

const off: Ability = { on: false, checkedOn: null };
const OFF: Abilities = {
  fares: off,
  signIn: off,
  request: off,
  status: off,
  cancel: off,
  loginUnsupported: null,
};
const SIGN_IN: SignInData = { signInUrl: null, needsSignIn: true };
export const RIDE_DATA: Record<
  Company,
  SignInData & Record<Platform, Abilities>
> = {
  uber: { ...SIGN_IN, ios: OFF, android: OFF },
  ola: { ...SIGN_IN, ios: OFF, android: OFF },
  rapido: { ...SIGN_IN, ios: OFF, android: OFF },
};
export function rulesFor(platform: Platform): Rules {
  const one = (company: Company) => {
    const { signInUrl, needsSignIn } = RIDE_DATA[company];
    return { ...RIDE_DATA[company][platform], signInUrl, needsSignIn };
  };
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
  /** Seen searching or assigned, so "it ended" can be about this ride. Saved in the state's name. */
  seen: boolean;
  /** `steady` of the press or of the newest answer since the app started. Not saved. */
  newest: number | null;
};
/** `fare` is held only until the press. */
type Confirmation = { asked: string[]; fare: PricedFare | null };
export type Ride = RideBase &
  (
    | (Confirmation & {
        /** Nothing is pressed: the confirm step. `waiting` for the engine's answer. */
        state: "not-sent";
        waiting: boolean;
      })
    | (Confirmation & {
        state: "sending";
        step: "saving" | "pressed" | "taken";
      })
    | { state: "unknown"; noRideSince: number | null; noRideTwice: boolean }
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

/** A company's one page. `signInId` tells this sign-in's answers from an earlier one's. */
export type Slot =
  /** Covered until the sign-in address is what the page shows: the old page may hold a trip. */
  | { page: "to-sign-in"; signInId: string }
  | { page: "signing-in"; signInId: string }
  /** Signed in. Covered until the fare page is confirmed. */
  | { page: "to-fares"; signInId: string }
  | { page: "ride"; ride: Ride };

export type State = {
  rules: Rules;
  pages: Partial<Record<Company, Slot>>;
  /**
   * Rides beside their company's page: given up by the user (`no-ride`), or back after that
   * (`unknown`) while a newer ride holds the page. While one is `unknown`, the page holds a live ride.
   */
  older: Ride[];
  /** Companies whose sign-in is known to hold. Not saved. */
  signedIn: Company[];
  /** Press ids already spent, here or in the saved data. */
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
  /** User tap. `signInId` is new each time, and every answer of that sign-in carries it. */
  | { type: "sign-in"; company: Company; signInId: string }
  /** The sign-in address is what the page shows now. */
  | { type: "sign-in-shown"; company: Company; signInId: string }
  | {
      type: "sign-in-result";
      company: Company;
      signInId: string;
      outcome: SignIn;
    }
  | {
      type: "fares-page";
      company: Company;
      signInId: string;
      confirmed: boolean;
    }
  /** A page showed that the sign-in no longer holds. */
  | { type: "signed-out"; company: Company }
  /** The user's Book and confirmation. `asked`: unknown rides elsewhere that the user was asked about. */
  | {
      type: "confirm";
      company: Company;
      rideId: string;
      trip: Trip;
      vehicle: string;
      fare: PricedFare;
      asked: string[];
      at: IsoTime;
    }
  /** The engine made the page `searching`, or refused to. */
  | { type: "ready"; company: Company; rideId: string }
  | { type: "busy"; company: Company; rideId: string }
  /**
   * The write asked for by `save.ack` finished. `steady`: milliseconds since the app started, on a
   * timer that only runs forward.
   */
  | {
      type: "saved";
      company: Company;
      rideId: string;
      ok: boolean;
      steady: number;
    }
  | {
      type: "press";
      company: Company;
      rideId: string;
      answer: "accepted" | "refused";
    }
  /**
   * Any answer of the ride page, the first or a later one. `steady`: the same timer, when this read
   * was started. `paused`: the site is paused right now.
   */
  | {
      type: "answer";
      company: Company;
      rideId: string;
      answer: PageAnswer<RidePage>;
      at: IsoTime;
      steady: number;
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
  /** The only press there is. The press script refuses if the page shows anything else. */
  | {
      type: "press";
      company: Company;
      rideId: string;
      trip: Trip;
      vehicle: string;
      fare: PricedFare;
    }
  /** Not pressed: the user must sign in to this company first. Still on the confirm step. */
  | { type: "needs-sign-in"; company: Company; rideId: string }
  /** This tap or confirmation was not carried out. */
  | {
      type: "ignored";
      company: Company;
      rideId: string;
      event: "confirm" | "no-ride";
    }
  /** Read the ride page (again), covered. Opens it if it is gone. */
  | { type: "read"; company: Company; rideId: string }
  /** The engine's `show`. Whether taps get through is `coverOf`. */
  | { type: "show"; company: Company }
  | {
      type: "open-sign-in";
      company: Company;
      url: string;
      signInId: string;
    }
  | { type: "open-fares"; company: Company; signInId: string }
  /** A settled ride's page. */
  | { type: "release"; company: Company }
  /** A sign-in page, where no ride exists. */
  | { type: "close"; company: Company };

export type Step = { state: State; effects: Effect[] };

export const initial = (rules: Rules): State => ({
  rules,
  pages: {},
  older: [],
  signedIn: [],
  used: [],
});

const rideAt = (state: State, company: Company) => {
  const slot = state.pages[company];
  return slot?.page === "ride" ? slot.ride : undefined;
};

/** Every ride of a company, the one holding its page first. */
function ridesOf(state: State, company: Company): Ride[] {
  const ride = rideAt(state, company);
  const older = state.older.filter((other) => other.company === company);
  return ride ? [ride, ...older] : older;
}

/** Rides the user must be asked about before a request goes to `company`. */
export function unknownElsewhere(state: State, company: Company): string[] {
  return RIDE_COMPANIES.flatMap((other) =>
    other === company
      ? []
      : ridesOf(state, other)
          .filter((ride) => ride.state === "unknown")
          .map((ride) => ride.id),
  );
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

const signedInTo = (state: State, company: Company) =>
  !state.rules[company].needsSignIn || state.signedIn.includes(company);

const forgetSignIn = (state: State, company: Company): State =>
  state.signedIn.includes(company)
    ? { ...state, signedIn: state.signedIn.filter((one) => one !== company) }
    : state;

/** Right before the press, and before the page is made ready for it. */
function mayPress(
  state: State,
  { company, id: rideId }: Ride,
  asked: string[],
  effects: Effect[],
) {
  if (!mayAsk(state, company, asked)) return false;
  if (signedInTo(state, company)) return true;
  effects.push({ type: "needs-sign-in", company, rideId });
  return false;
}

/** A read older than this no longer says what is on the page. */
const STALE_MS = 20_000;

/** The saved name of an `unknown` ride that was seen. The other names say it themselves. */
const SEEN = "unknown-seen";
const SEEN_NAMES: readonly string[] = [
  SEEN,
  "searching",
  "assigned",
  "cancelling",
  "cancel-failed",
];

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
  const rides = RIDE_COMPANIES.flatMap((company) =>
    ridesOf(state, company)
      .filter((ride) => isLive(ride.state))
      .map(({ id, trip, vehicle, state: name, seen, checkedAt }) => ({
        id,
        company,
        trip,
        vehicle,
        state: name === "unknown" && seen ? SEEN : name,
        checkedAt,
      })),
  );
  return JSON.stringify({ v: 1, rides });
}

const base = ({
  id,
  company,
  trip,
  vehicle,
  checkedAt,
  seen,
  newest,
}: RideBase) => ({ id, company, trip, vehicle, checkedAt, seen, newest });

/** Back on the confirm step, with nothing pressed. */
const notSent = (ride: Ride & Confirmation): Ride => ({
  ...base(ride),
  newest: null,
  state: "not-sent",
  waiting: false,
  asked: ride.asked,
  fare: null,
});

/** `noRideAt`: the `steady` of an answer that shows no ride, or null to start the count again. */
function unknown(ride: Ride, noRideAt: number | null): Ride {
  const before = ride.state === "unknown" ? ride : undefined;
  const since = noRideAt === null ? null : (before?.noRideSince ?? noRideAt);
  return {
    ...base(ride),
    state: "unknown",
    noRideSince: since,
    // Two signed-in reads with no ride, 15 s apart.
    noRideTwice:
      noRideAt !== null &&
      since !== null &&
      (!!before?.noRideTwice || noRideAt - since >= 15_000),
  };
}

/** Read after the press and after every answer heard. A time that can't be compared never is. */
const isNewer = (ride: Ride, steady: number) =>
  Number.isFinite(steady) &&
  steady >= 0 &&
  (ride.newest === null || steady > ride.newest);

const beforePress = (ride: Ride) =>
  ride.state === "not-sent" ||
  (ride.state === "sending" && ride.step === "saving");

/** `alone`: the company has no other open ride, so "it ended" can't be about another one. */
function answered(
  ride: Ride,
  { answer, at, steady }: Extract<Event, { type: "answer" }>,
  alone: boolean,
): Ride {
  const shown = answer.state === "ok" ? answer.data.ride : undefined;
  const live = shown === "searching" || shown === "assigned";
  const newer = isNewer(ride, steady);
  if (isSettled(ride.state)) {
    // A live answer after the user's "no ride" always wins, however late.
    if (ride.state !== "no-ride" || !live) return ride;
    // If nothing was ever pressed, what is there isn't ours to open.
    const theirs = ride.newest === null ? { trip: null, vehicle: null } : {};
    const newest = newer ? steady : ride.newest;
    return unknown({ ...ride, ...theirs, seen: false, newest }, null);
  }
  // Before our press, a ride on the page is one we must not add to.
  if (beforePress(ride)) {
    if (!live) return ride;
    const theirs = { trip: null, vehicle: null, checkedAt: at, seen: true };
    return unknown({ ...ride, ...theirs, newest: newer ? steady : null }, null);
  }
  if (!newer) {
    // Late, or read before the press: it moves nothing back and counts for nothing.
    if (ride.state === "sending") return live ? unknown(ride, null) : ride;
    return ride.state === "unknown" ? unknown(ride, null) : ride;
  }
  const heard = { ...ride, newest: steady };
  const read =
    answer.state === "ok" || answer.state === "empty"
      ? { ...heard, checkedAt: at }
      : heard;
  if (live) {
    const found = { ...base(read), seen: true };
    if (ride.state === "cancelling")
      return ride.open
        ? { ...found, state: "cancelling", open: true }
        : { ...found, state: "cancel-failed" };
    if (ride.state === "cancel-failed")
      return { ...found, state: "cancel-failed" };
    return { ...found, state: shown };
  }
  if (shown && ride.seen && alone) return { ...base(read), state: shown };
  // Otherwise "ended" is no more than "no ride": it may be an older one.
  return unknown(read, shown || answer.state === "empty" ? steady : null);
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
  alone: boolean,
): Ride {
  const { company, id: rideId } = ride;
  switch (event.type) {
    case "ready":
      if (ride.state !== "not-sent" || !ride.waiting) return ride;
      if (!mayPress(state, ride, ride.asked, effects)) return notSent(ride);
      return {
        ...base(ride),
        state: "sending",
        step: "saving",
        asked: ride.asked,
        fare: ride.fare,
      };
    case "busy":
      return ride.state === "not-sent" && ride.waiting ? notSent(ride) : ride;
    case "saved":
    case "press": {
      if (ride.state !== "sending") return ride;
      if (event.type === "press") {
        if (ride.step !== "pressed") return ride;
        if (event.answer === "refused") return notSent(ride);
        effects.push({ type: "read", company, rideId });
        return { ...ride, step: "taken" };
      }
      if (ride.step !== "saving") return ride;
      const { trip, vehicle, fare, asked } = ride;
      // A press without a time could not be told apart from reads made before it.
      if (
        !event.ok ||
        !trip ||
        !vehicle ||
        !fare ||
        !isNewer(ride, event.steady) ||
        !mayPress(state, ride, asked, effects)
      )
        return notSent(ride);
      effects.push({ type: "press", company, rideId, trip, vehicle, fare });
      return { ...ride, step: "pressed", fare: null, newest: event.steady };
    }
    case "answer":
      return answered(ride, event, alone);
    case "lost":
      if (ride.state === "not-sent") return ride.waiting ? notSent(ride) : ride;
      // The save isn't confirmed yet, so nothing was pressed.
      if (ride.state === "sending" && ride.step === "saving")
        return notSent(ride);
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

/** A ride that may be live takes the company's page if the ride there was never sent or is over. */
function place(state: State, company: Company, effects: Effect[]): State {
  const ride = rideAt(state, company);
  if (ride && !isSettled(ride.state) && !beforePress(ride)) return state;
  const back = state.older.find(
    (other) => other.company === company && !isSettled(other.state),
  );
  if (!back) return state;
  // The newer confirmation is dropped before its press.
  if (
    ride &&
    (ride.state === "sending" || (ride.state === "not-sent" && ride.waiting))
  )
    effects.push({
      type: "ignored",
      company,
      rideId: ride.id,
      event: "confirm",
    });
  if (!effects.some((one) => one.type === "read" && one.rideId === back.id))
    effects.push({ type: "read", company, rideId: back.id });
  effects.push({ type: "become", company, kind: "searching" });
  const older = state.older.filter((other) => other !== back);
  return {
    ...state,
    pages: { ...state.pages, [company]: { page: "ride", ride: back } },
    older: ride?.state === "no-ride" ? [...older, ride] : older,
  };
}

function change(state: State, event: Event, effects: Effect[]): State {
  if (event.type === "rules") return { ...state, rules: event.rules };
  if (event.type === "signed-out") return state;
  const { company } = event;
  const slot = state.pages[company];
  const ride = rideAt(state, company);
  /** Puts `next` on the company's page. A ride the user gave up is kept: it can still come back. */
  const set = (next?: Slot, from = state): State => {
    const { [company]: _, ...pages } = from.pages;
    const gone =
      ride?.state === "no-ride" &&
      !(next?.page === "ride" && next.ride.id === ride.id);
    return {
      ...from,
      pages: next ? { ...pages, [company]: next } : pages,
      older: gone ? [...from.older, ride] : from.older,
    };
  };
  const free =
    !slot ||
    (!!ride &&
      (isSettled(ride.state) || (ride.state === "not-sent" && !ride.waiting)));
  const signing = slot && slot.page !== "ride" ? slot : undefined;

  if (event.type === "sign-in") {
    const { signIn, signInUrl, loginUnsupported } = state.rules[company];
    if (!free || !signIn.on || loginUnsupported || !signInUrl) return state;
    const { signInId } = event;
    effects.push({ type: "open-sign-in", company, url: signInUrl, signInId });
    return set({ page: "to-sign-in", signInId }, forgetSignIn(state, company));
  }
  if (
    event.type === "sign-in-shown" ||
    event.type === "sign-in-result" ||
    event.type === "fares-page"
  ) {
    const { signInId } = event;
    // An answer of an earlier, closed sign-in page says nothing about this one.
    if (signing?.signInId !== signInId) return state;
    if (event.type === "sign-in-shown")
      return signing.page === "to-sign-in"
        ? set({ page: "signing-in", signInId })
        : state;
    if (event.type === "fares-page") {
      if (signing.page !== "to-fares") return state;
      if (!event.confirmed) effects.push({ type: "close", company });
      return set();
    }
    // Also before the sign-in address shows: a signed-in user may be sent past it.
    if (signing.page === "to-fares" || event.outcome === "needs-sign-in")
      return state;
    if (event.outcome === "signed-in") {
      effects.push({ type: "open-fares", company, signInId });
      return set(
        { page: "to-fares", signInId },
        { ...state, signedIn: [...state.signedIn, company] },
      );
    }
    // Failed or unknown: maybe signed in, so don't leave it open.
    effects.push({ type: "close", company });
    return set();
  }
  if (event.type === "confirm") {
    const { rideId: id, trip, vehicle, fare, asked, at } = event;
    const fits =
      savedRideSchema.safeParse({
        id,
        company,
        trip,
        vehicle,
        state: "sending",
        checkedAt: at,
      }).success && pricedSchema.safeParse(fare).success;
    // One id is one ride: `asked`, the answers and `used` go by it.
    if (
      !free ||
      state.used.includes(id) ||
      !fits ||
      !mayAsk(state, company, asked)
    )
      return state;
    if (!signedInTo(state, company)) {
      effects.push({ type: "needs-sign-in", company, rideId: id });
      return state;
    }
    effects.push({ type: "become", company, kind: "searching" });
    return set(
      {
        page: "ride",
        ride: {
          id,
          company,
          trip,
          vehicle,
          checkedAt: at,
          seen: false,
          newest: null,
          state: "not-sent",
          waiting: true,
          asked,
          fare,
        },
      },
      { ...state, used: [...state.used, id] },
    );
  }
  if (signing && (event.type === "left" || event.type === "lost")) {
    effects.push({ type: "close", company });
    return set();
  }

  // `lost` and `left` are about the page; the rest name one ride, and late ones for others miss.
  const rides = ridesOf(state, company);
  const targets =
    event.type === "lost"
      ? rides
      : rides.filter((one) =>
          event.type === "left" ? one === ride : one.id === event.rideId,
        );
  let next = state;
  let ended = false;
  let givenBack = false;
  for (const target of targets) {
    const alone = rides.every(
      (other) => other === target || isSettled(other.state),
    );
    let after = move(state, target, event, effects, alone);
    // Beside a newer ride, we can't tell which of the two the page shows.
    if (
      target !== ride &&
      (after.state === "searching" || after.state === "assigned")
    )
      after = unknown({ ...after, seen: false }, null);
    const back = isSettled(target.state) && !isSettled(after.state);
    ended ||= isSettled(after.state) && !isSettled(target.state);
    if (after.state === "unknown" && target.state !== "unknown")
      effects.push({ type: "read", company, rideId: target.id });
    if (
      target === ride &&
      after.state === "not-sent" &&
      event.type !== "busy" &&
      (target.state === "sending" ||
        (target.state === "not-sent" && target.waiting))
    )
      givenBack = true;
    if (
      event.type === "answer" &&
      event.answer.state === "ok" &&
      (back ||
        (!isSettled(target.state) &&
          (beforePress(target) || isNewer(target, event.steady))))
    ) {
      const shown = event.answer.data.ride;
      // `locked` may be granted on a paused site's page, so the pause is checked first.
      if (shown === "assigned" && !event.paused)
        effects.push({ type: "become", company, kind: "locked" });
      if (shown === "searching" || (back && event.paused))
        effects.push({ type: "become", company, kind: "searching" });
    }
    if (after === target) continue;
    next =
      target === ride
        ? {
            ...next,
            pages: { ...next.pages, [company]: { page: "ride", ride: after } },
          }
        : {
            ...next,
            older: next.older.map((one) => (one === target ? after : one)),
          };
  }
  next = place(next, company, effects);
  // Only when no ride of this company may be live. `held` is the first page to close.
  if (
    ridesOf(next, company).every(
      (one) => isSettled(one.state) || one.state === "not-sent",
    )
  ) {
    if (ended) effects.push({ type: "release", company });
    else if (givenBack) effects.push({ type: "become", company, kind: "held" });
  }
  return next;
}

export function reduce(state: State, event: Event): Step {
  const effects: Effect[] = [];
  const known =
    event.type === "signed-out" ||
    (event.type === "answer" &&
      event.answer.state === "needs-user" &&
      event.answer.why === "sign-in")
      ? forgetSignIn(state, event.company)
      : state;
  const next = change(known, event, effects);
  // A tap that did nothing must not look like it worked.
  if (
    (event.type === "confirm" || event.type === "no-ride") &&
    next === known &&
    !effects.length
  ) {
    const { type, company, rideId } = event;
    effects.push({ type: "ignored", company, rideId, event: type });
  }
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
 * Every saved ride is `unknown`, and data we can't read makes `unknown` rides, never none.
 * A storage read that failed is not null: pass "" for it. Load before sending any event.
 */
export function load(raw: string | null, rules: Rules, now: IsoTime): Step {
  const state = initial(rules);
  if (raw === null) return { state, effects: [] };
  const rides: Ride[] = [];
  const add = (
    ride: Pick<RideBase, "id" | "company" | "trip" | "vehicle" | "checkedAt">,
    seen = false,
  ) => {
    const same = (other: Ride) =>
      other.company === ride.company && other.id === ride.id;
    if (rides.some(same)) return;
    rides.push({
      ...ride,
      seen,
      newest: null,
      state: "unknown",
      noRideSince: null,
      noRideTwice: false,
    });
  };
  const lost = (company: Company) =>
    add({
      id: `lost-${company}`,
      company,
      trip: null,
      vehicle: null,
      checkedAt: now,
    });
  try {
    for (const entry of savedSchema.parse(JSON.parse(raw)).rides) {
      const good = savedRideSchema.safeParse(entry);
      if (good.success) {
        const { state: name, ...ride } = good.data;
        add(ride, SEEN_NAMES.includes(name));
      } else {
        const broken = entry as { id?: unknown; company?: unknown } | null;
        if (typeof broken?.id === "string") state.used.push(broken.id);
        const named = savedRideSchema.shape.company.safeParse(broken?.company);
        for (const company of named.success ? [named.data] : RIDE_COMPANIES)
          lost(company);
      }
    }
  } catch {
    RIDE_COMPANIES.forEach(lost);
  }
  const effects: Effect[] = [];
  for (const ride of rides) {
    const { company, id: rideId } = ride;
    state.used.push(rideId);
    effects.push({ type: "read", company, rideId });
    if (state.pages[company]) state.older.push(ride);
    else {
      state.pages[company] = { page: "ride", ride };
      effects.push({ type: "become", company, kind: "searching" });
    }
  }
  effects.push({ type: "save", raw: savedForm(state) });
  return { state, effects };
}
