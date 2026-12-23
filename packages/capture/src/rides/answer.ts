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

export type RidePage = { fares: RideFare[] };

/**
 * Fares, or the reason there are none, in the answer shape of source.ts:
 * - `ok`: the page showed our pickup and our drop, and at least one vehicle's `fare` is not null.
 *   With none readable the answer is `changed`.
 * - `empty`: the page itself says there is nothing.
 * - `needs-user`: `sign-in`, or `check` for a checking page.
 * - `blocked`: refused, or too many attempts.
 * - `changed`: not understood, so no fare. `code` says why; see the two below.
 */
export type RideAnswer = PageAnswer<RidePage>;

/** `changed` code: the page chose another pickup or drop than ours. */
export const OTHER_PLACE = "otherPlace";
/** `changed` code: the page shows that it serves no ride for this trip. */
export const NO_SERVICE = "noService";

/** A reader takes the document and our trip, and does the place check itself. */
export type RideReader = (doc: Document, trip: RideTrip) => RideAnswer;
