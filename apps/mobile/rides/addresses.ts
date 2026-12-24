/**
 * What a ride company's own website may open. It works as in a browser: pages that sign people in,
 * check them or take their money can't be listed, so every sealed address loads.
 */
import { madeUp } from "./build.ts";

/** shortcut: copied from the store checkout's rule, take `checkoutDecision` once that is in main. */
const PAY_APPS: Partial<Record<string, string>> = {
  "upi:": "your UPI app",
  "tez:": "Google Pay",
  "gpay:": "Google Pay",
  "phonepe:": "PhonePe",
  "paytmmp:": "Paytm",
  "bhim:": "BHIM",
  "credpay:": "CRED",
};

/** Android's intent link as the plain address it stands for. The phone picks the app. */
function plainAddress(href: string) {
  const [, rest, extras] = /^intent:(.*?)#Intent;(.*)$/is.exec(href) ?? [];
  const scheme = /(?:^|;)scheme=([^;]+)/i.exec(extras ?? "")?.[1];
  return scheme ? `${scheme}:${rest}` : href;
}

export type Opens =
  | "load"
  /** Not opened, and the person is told. */
  | "stay"
  /** Another app gets this address. `pays`: a payment app, by name. */
  | { url: string; pays?: string };

export function opens(
  href: string,
  /** An iPhone says whether the page itself goes there or a frame in it. Android doesn't. */
  top?: boolean,
  origin = madeUp,
): Opens {
  const url = URL.parse(plainAddress(href));
  if (!url || url.username || url.password) return "stay";
  const pays = PAY_APPS[url.protocol];
  if (pays) return { url: url.href, pays };
  // Calling the driver, or a message to them or to the company.
  if (/^(?:tel|sms|mailto):$/.test(url.protocol)) return { url: url.href };
  if (/^(?:about|blob|data):/i.test(href)) return top ? "stay" : "load";
  // A test build opens its own server only. An intent link is always for an app.
  const loads = origin ? url.origin === origin : url.protocol === "https:";
  return loads && !/^intent:/i.test(href) ? "load" : "stay";
}
