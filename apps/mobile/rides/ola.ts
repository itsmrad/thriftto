/** What is Ola's own in Rides. */
import type {
  RidePlace,
  RideTrip,
} from "../../../packages/capture/src/rides/answer.ts";
import { placeLine } from "./places.ts";

/** Ola is read, and its page opened, only while this is true. Its list was never seen signed in. */
export const OLA_ON: boolean = false;

const end = (prefix: "" | "drop_", { latitude, longitude }: RidePlace) =>
  `${prefix}lat=${latitude}&${prefix}lng=${longitude}`;

/** The page takes both points, and shows the two names as they are given here. */
export const olaUrl = ({ pickup, drop }: RideTrip) =>
  `https://book.olacabs.com/?${end("", pickup)}&${end("drop_", drop)}&pickup_name=${encodeURIComponent(placeLine(pickup))}&drop_name=${encodeURIComponent(placeLine(drop))}`;

/** All the page may ask its server for while thriftto reads it. */
const ASKS = [
  "/data-api/category-availability/p2p",
  "/data-api/category-fare/p2p",
  "/pwa-api/cities-location",
  "/pwa-api/profile",
  "/pwa-api/reverse-geocode",
  "/web-api/category-info",
  "/web-api/language-list",
  "/web-api/web/event/publish",
];

/**
 * Put in before the page's own scripts: a rule the browser itself keeps, so no script of the page
 * gets round it, nor a blank frame it makes. Calls (fetch, XHR, beacon) go only to the addresses
 * above; no form is sent, and no frame of another address and no worker starts. A request for a
 * ride is none of these. It can't hold back an image, script or style tag, which only ever GET.
 *
 * `thrifttoRefused` says the rule is there, and how many calls to the page's own server it stopped.
 */
export const OLA_RULE = `(() => {
  if (document.thrifttoRefused !== undefined) return;
  const put = () => {
    const head = document.createElement("head");
    const rule = document.createElement("meta");
    rule.httpEquiv = "Content-Security-Policy";
    rule.content = "connect-src " + ${JSON.stringify(ASKS)}.map((path) => location.origin + path).join(" ") + "; form-action 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'";
    head.append(rule);
    document.documentElement.prepend(head);
    // The rule stays; the page gets its own head as it wrote it.
    head.remove();
    document.thrifttoRefused = 0;
  };
  document.addEventListener("securitypolicyviolation", (event) => {
    if (event.effectiveDirective === "connect-src" && event.blockedURI.startsWith(location.origin)) document.thrifttoRefused++;
  });
  if (document.documentElement) put();
  else new MutationObserver((_, watch) => {
    if (!document.documentElement) return;
    watch.disconnect();
    put();
  }).observe(document, { childList: true });
})(); true;`;
