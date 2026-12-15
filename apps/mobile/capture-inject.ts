import {
  parseAmazonNow,
  parseBigbasket,
  parseBlinkit,
  parseFlipkartMinutes,
  parseInstamart,
  parseJiomart,
  parseZepto,
} from "@thriftto/capture";

type Page = "ok" | "login" | "location" | "captcha";
type CaptureWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoSettle?: unknown;
};

const view = window as CaptureWindow;
const url = new URL(location.href);
const host = url.hostname;
const path = url.pathname;
const parse =
  host === "blinkit.com"
    ? parseBlinkit
    : host === "www.zepto.com"
      ? parseZepto
      : host === "www.swiggy.com" &&
          (path === "/instamart" || path.startsWith("/instamart/"))
        ? parseInstamart
        : host === "www.bigbasket.com"
          ? parseBigbasket
          : host === "www.amazon.in"
            ? parseAmazonNow
            : host === "www.flipkart.com"
              ? parseFlipkartMinutes
              : host === "www.jiomart.com"
                ? parseJiomart
                : undefined;

function read() {
  try {
    return parse
      ? parse(document, url).map(
          ({ provider: _, sku: __, confidence: ___, ...candidate }) =>
            candidate,
        )
      : [];
  } catch {
    return [];
  }
}

function page(found: number): Page {
  const text = (document.body?.textContent ?? "")
    .slice(0, 50_000)
    .toLowerCase();
  if (
    document.querySelector(
      'iframe[src*="captcha"], iframe[src*="challenge"], [id*="captcha" i], [class*="captcha" i]',
    ) ||
    /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|unusual traffic/.test(
      text,
    )
  )
    return "captcha";
  if (
    /\/(?:login|signin|sign-in|ap\/signin|account\/login)\b/i.test(path) ||
    (!found &&
      document.querySelector(
        'input[type="password"], input[autocomplete="one-time-code"]',
      ))
  )
    return "login";
  if (
    !found &&
    /(?:select|enter|detect|choose|set|add) (?:your )?(?:delivery )?(?:location|address|pincode)/.test(
      text,
    )
  )
    return "location";
  return "ok";
}

function post(candidates: unknown[]) {
  view.ReactNativeWebView?.postMessage(
    JSON.stringify({
      type: "thriftto-capture",
      candidates,
      page: page(candidates.length),
    }),
  );
}

const settle = view.__thrifttoSettle;
if (typeof settle === "number" && settle > 0) {
  const started = Date.now();
  const poll = () => {
    const candidates = read();
    if (candidates.length || page(0) !== "ok" || Date.now() - started >= settle)
      post(candidates);
    else setTimeout(poll, 500);
  };
  if (document.readyState === "complete") poll();
  else addEventListener("load", poll, { once: true });
} else {
  post(read());
}
