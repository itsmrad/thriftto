/** Where Uber's page may go. Every other address stays shut: no other app, no browser. */
import { madeUp } from "../build.ts";

/** The page and its sign-in, by exact name. */
const OWN = ["https://m.uber.com", "https://auth.uber.com"];

/** The web page, without the trip: Uber's link for a trip can open its app and drops the places. */
export const uberStart = (origin = madeUp) =>
  origin ? `${origin}/uber` : "https://m.uber.com/go/home";

/** A build with a made-up server opens that server only, so never Uber. */
export function uberOwn(url: string, origin = madeUp) {
  const at = URL.parse(url)?.origin;
  return !!at && (origin ? [origin] : OWN).includes(at);
}
