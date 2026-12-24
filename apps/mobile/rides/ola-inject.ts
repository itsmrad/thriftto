import {
  NO_SERVICE,
  NOT_DRAWN,
  type RideAnswer,
  TOO_MANY,
} from "../../../packages/capture/src/rides/answer.ts";
import { readOla } from "../../../packages/capture/src/rides/ola.ts";

// The same times as Rapido's: see rapido-inject.ts.
const LOOK_MS = 250;
const STILL_MS = 1500;
const NO_SERVICE_MS = 5000;
const LIMIT_MS = 15_000;

const page = window as Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  thrifttoRide?: true;
};
/** Set by the rule in ola.ts. */
const rule = document as Document & { thrifttoRefused?: number };

function start() {
  const started = Date.now();
  let last = "";
  let since = started;
  const post = (answer: RideAnswer) =>
    page.ReactNativeWebView?.postMessage(
      JSON.stringify({ type: "thriftto-page", answer }),
    );
  function look() {
    let answer: RideAnswer;
    try {
      answer = readOla(document);
    } catch {
      answer = { state: "changed", code: "threw" };
    }
    const now = Date.now();
    const text = JSON.stringify(answer);
    if (text !== last) {
      last = text;
      since = now;
    }
    const still = now - since;
    const settled =
      answer.state !== "changed" || answer.code === TOO_MANY
        ? still >= STILL_MS
        : answer.code === NO_SERVICE && still >= NO_SERVICE_MS;
    if (settled) return post(answer);
    if (now - started < LIMIT_MS) return setTimeout(look, LOOK_MS);
    // Our own rule may be why nothing came, once the page uses another address.
    if (
      answer.state === "changed" &&
      /^(?:notDrawn|noFares)/.test(answer.code) &&
      rule.thrifttoRefused
    )
      answer.code += `-refused${rule.thrifttoRefused}`;
    // Fares still moving at the limit may be half a list or an older trip's.
    if (answer.state === "ok") answer = { state: "changed", code: NOT_DRAWN };
    post(answer);
  }
  look();
}

if (!page.thrifttoRide) {
  page.thrifttoRide = true;
  // Without the rule the page could ask for a ride by itself, so it is taken away unread.
  if (rule.thrifttoRefused === undefined)
    page.ReactNativeWebView?.postMessage(
      JSON.stringify({
        type: "thriftto-page",
        answer: { state: "changed", code: "noRule" },
      }),
    );
  else start();
}
