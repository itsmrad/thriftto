/**
 * The one shape a company's reader and the screen share. Types and two words only, so the app and
 * a page script can both take it in as source.
 */
import type { PageAnswer } from "@thriftto/core/source";

/** A place as the search returned it. `city` is never empty; `area` and `state` may be. */
export type RidePlace = {
  name: string;
  area: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
};

export type RideTrip = { pickup: RidePlace; drop: RidePlace };

/** Whole paise. One exact fare has `from === to`; otherwise `from < to`. */
export type Fare = { from: number; to: number };

export type RideFare = {
  /** Unique within one answer. */
  id: string;
  /** The vehicle as the page names it. */
  vehicle: string;
  /** `null`: the page shows this vehicle, but its fare couldn't be read safely. */
  fare: Fare | null;
  /** Minutes, only when the page itself shows a wait. */
  waitMin: number | null;
};

/** `pickup` and `drop` are the addresses the page itself shows for its fares, in its own words. */
export type RidePage = { pickup: string; drop: string; fares: RideFare[] };

/**
 * Fares, or the reason there are none, in the answer shape of source.ts:
 * - `ok`: at least one vehicle's `fare` is not null. With none readable the answer is `changed`.
 *   Whether the page's two addresses are our places is checked in the app, in one place for every
 *   company, so no trip is handed to a page script.
 * - `empty`: the page itself says there is nothing.
 * - `needs-user`: `sign-in`, or `check` for a checking page.
 * - `blocked`: refused.
 * - `changed`: not understood, so no fare. `code` says why; see the two below.
 */
export type RideAnswer = PageAnswer<RidePage>;

/** `changed` code: the page chose another pickup or drop than ours. */
export const OTHER_PLACE = "otherPlace";
/** `changed` code: the page shows that it serves no ride for this trip. */
export const NO_SERVICE = "noService";

/** `changed` code: the page says there were too many attempts. */
export const TOO_MANY = "tooMany";
/** `changed` code: nothing to read was drawn yet, or in time. */
export const NOT_DRAWN = "notDrawn";

export type RideReader = (doc: Document) => RideAnswer;
