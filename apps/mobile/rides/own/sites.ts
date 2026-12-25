import type { RideTrip } from "../../../../packages/capture/src/rides/answer.ts";
import { madeUp } from "../build.ts";
import { placeLine } from "../places.ts";
import { OLA_ON, UBER_ON } from "./switch.ts";

/** A company whose own website the person uses inside thriftto. */
export type Site = {
  id: string;
  name: string;
  on: boolean;
  start: (trip: RideTrip) => string;
  /** Links to the company's own app or its page in a shop for apps. Some are sealed addresses. */
  app: RegExp;
  /** The website opens without the trip, so the two addresses stand above it to be copied. */
  copy: boolean;
  /** Said in the warning beside what holds for both. */
  warning?: string;
};

const uber: Site = {
  id: "uber",
  name: "Uber",
  on: UBER_ON,
  // Uber's link for a trip can open its app, and on the web it drops the places.
  start: () => "https://m.uber.com/go/home",
  app: /^uber:|^(?!https:).*(?:com\.ubercab|scheme=uber\b)|^https:\/\/(?:play\.google|apps\.apple)\.com\//i,
  copy: true,
  warning:
    "Uber may send a request by itself after a countdown or a payment step.",
};

const ola: Site = {
  id: "ola",
  name: "Ola",
  on: OLA_ON,
  start: ({ pickup, drop }) =>
    `https://book.olacabs.com/?${Object.entries({
      lat: pickup.latitude,
      lng: pickup.longitude,
      drop_lat: drop.latitude,
      drop_lng: drop.longitude,
      pickup_name: placeLine(pickup),
      drop_name: placeLine(drop),
    })
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join("&")}`,
  app: /^olacabs:|^(?!https:).*(?:com\.olacabs|scheme=olacabs\b)|^https:\/\/(?:olacabs\.onelink\.me|play\.google\.com|apps\.apple\.com)\//i,
  copy: false,
};

/** A build with a made-up server opens that server in the place of both. */
export const sites = (origin = madeUp): Site[] =>
  [uber, ola].map((site) =>
    origin
      ? {
          ...site,
          start: (trip) =>
            `${origin}/own/${site.id}${URL.parse(site.start(trip))?.search ?? ""}`,
        }
      : site,
  );
