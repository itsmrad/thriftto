import {
  NO_SERVICE,
  NOT_DRAWN,
  type RideAnswer,
  TOO_MANY,
} from "../../../packages/capture/src/rides/answer.ts";
import { readRapido } from "../../../packages/capture/src/rides/rapido.ts";

const LOOK_MS = 250;
/** The page must say the same thing this long, so a list drawn in steps isn't sent half. */
const STILL_MS = 1500;
/** The page also says "no service" for a moment when its own answers come in the wrong order. */
const NO_SERVICE_MS = 5000;
/** Shorter than the app's own limit in CompanyRead.tsx. */
const LIMIT_MS = 15_000;

const page = window as Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  thrifttoRide?: true;
};

function start() {
  const started = Date.now();
  let last = "";
  let since = started;
  function look() {
    let answer: RideAnswer;
    try {
      answer = readRapido(document);
    } catch {
      answer = { state: "changed", code: "threw" };
    }
    const now = Date.now();
    const text = JSON.stringify({ type: "thriftto-page", answer });
    if (text !== last) {
      last = text;
      since = now;
    }
    const still = now - since;
    const settled =
      answer.state !== "changed" || answer.code === TOO_MANY
        ? still >= STILL_MS
        : answer.code === NO_SERVICE && still >= NO_SERVICE_MS;
    if (settled || now - started >= LIMIT_MS) {
      // Fares still moving at the limit may be half a list or an older trip's.
      const moving = answer.state === "ok" && still < STILL_MS;
      page.ReactNativeWebView?.postMessage(
        moving
          ? JSON.stringify({
              type: "thriftto-page",
              answer: { state: "changed", code: NOT_DRAWN },
            })
          : text,
      );
    } else setTimeout(look, LOOK_MS);
  }
  look();
}

if (!page.thrifttoRide) {
  page.thrifttoRide = true;
  start();
}
