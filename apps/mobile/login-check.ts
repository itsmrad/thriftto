// When the login check's cover may open. Covered is the default: it opens only
// while the page and the sign-in frame both say, recently, that the form is
// showing, and only over the form.
import {
  loginCallsScript,
  loginLookScript,
  loginRuleScript,
  loginSite,
  loginTapsScript,
} from "./capture.bundle.ts";
import { isBookingAddress } from "./login-address.ts";

// Ola's two addresses (made-up ones in a simulator test build, which says so).
const { book: BOOK_ORIGIN, signIn: SIGN_IN_ORIGIN } = loginSite;
export const SITE_LABEL = loginSite.label;

// Trip: MG Road Metro Station to Indiranagar Metro Station, Bengaluru.
export const START_URL = `${BOOK_ORIGIN}/?lat=12.9756&lng=77.6067&drop_lat=12.9784&drop_lng=77.6408&pickup_name=MG%20Road%20Metro%20Station&drop_name=Indiranagar%20Metro%20Station`;

// Runs in every frame before the page's own scripts: the content rule, stop
// taps, refuse booking calls, then report. Only the last one needs the app.
export const PAGE_SCRIPT = [
  loginRuleScript,
  loginTapsScript,
  loginCallsScript,
  loginLookScript,
].join("\n");
export const PRESS_LOGIN_SCRIPT =
  "window.__thrifttoPressLogin && window.__thrifttoPressLogin(); true;";

const STALE_MS = 1000;
// As much of the page's reason as fits on the cover.
const LINE = 1200;

export type SignedIn = "yes" | "no" | "unknown";
export type Rect = { x: number; y: number; w: number; h: number };
type Top = {
  at: number;
  form: (Rect & { id: number }) | null;
  why: string;
  page: number;
  same: number;
};
export type Cover = {
  active: boolean;
  failed: boolean;
  noLogin: boolean;
  signedIn: SignedIn;
  top?: Top;
  frame?: { at: number; form: boolean; unknown: string };
};

export function freshCover(): Cover {
  return {
    active: true,
    failed: false,
    noLogin: false,
    signedIn: "unknown",
  };
}

// Something changed: forget what the page said. Signed in is never forgotten.
export function coverChanged({ top, frame, ...state }: Cover): Cover {
  return state;
}

export function coverActive(state: Cover, active: boolean): Cover {
  return { ...coverChanged(state), active };
}

export function coverFailed(state: Cover): Cover {
  return { ...coverChanged(state), failed: true };
}

function originOf(url: string) {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

const has = (value: object, keys: string) =>
  Object.keys(value).sort().join() === keys;

function formOf(value: unknown): Top["form"] | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object" || !has(value, "h,id,w,x,y")) return;
  const { x, y, w, h, id } = value as Record<string, unknown>;
  const numbers = [x, y, w, h, id];
  if (!numbers.every((n) => typeof n === "number" && Number.isFinite(n)))
    return;
  const form = value as Rect & { id: number };
  return form.x >= 0 && form.y >= 0 && form.w > 0 && form.h > 0
    ? form
    : undefined;
}

// `url` is the address of the frame that spoke, as the web view reports it.
export function coverMessage(
  state: Cover,
  data: string,
  url: string,
  now: number,
): Cover {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return coverChanged(state);
  }
  if (!value || typeof value !== "object") return coverChanged(state);
  const message = value as Record<string, unknown>;
  const origin = originOf(url);
  if (
    message.t === "frame" &&
    origin === SIGN_IN_ORIGIN &&
    has(message, "form,t,unknown") &&
    typeof message.unknown === "string"
  ) {
    const unknown = message.unknown.slice(0, LINE);
    const form = message.form === true && !unknown;
    return { ...state, frame: { at: now, form, unknown } };
  }
  if (origin !== BOOK_ORIGIN) return coverChanged(state);
  if (message.t === "press" && has(message, "pressed,t"))
    return { ...state, noLogin: message.pressed !== true };
  const { signedIn, page, why } = message;
  const form = formOf(message.form);
  if (
    message.t !== "top" ||
    !has(message, "form,page,signedIn,t,why") ||
    form === undefined ||
    typeof page !== "number" ||
    typeof why !== "string" ||
    (signedIn !== "yes" && signedIn !== "no" && signedIn !== "unknown")
  )
    return coverChanged(state);
  const before = state.top;
  const unchanged =
    !!form && before?.form?.id === form.id && before.page === page;
  return {
    ...state,
    signedIn: state.signedIn === "yes" ? "yes" : signedIn,
    // A form that is new or gone must be vouched for again by its own frame.
    ...(unchanged ? {} : { frame: { at: 0, form: false, unknown: "" } }),
    top: {
      at: now,
      form,
      why: why.slice(0, LINE),
      page,
      same: unchanged ? before.same + 1 : 1,
    },
  };
}

export function coverView(
  state: Cover,
  now: number,
): { hole?: Rect; reason: string; signedIn: SignedIn } {
  const { signedIn, top, frame } = state;
  const shut = (reason: string) => ({ reason, signedIn });
  if (state.failed) return shut("The page stopped. Tap Back.");
  if (!state.active) return shut("Covered while you are away.");
  if (signedIn === "yes") return shut("Signed in. The page stays covered.");
  if (!top || now - top.at > STALE_MS) return shut("Checking the page.");
  if (!top.form)
    return shut(
      state.noLogin
        ? "Covered: Ola's LOG IN button was not found."
        : top.why
          ? `Covered. On Ola's page: ${top.why}`
          : "Covered until Ola's sign-in form is showing.",
    );
  if (top.same < 2 || !frame || now - frame.at > STALE_MS || !frame.form)
    return shut(
      frame?.unknown
        ? `Covered. Not known on the sign-in page: ${frame.unknown}`
        : "Checking the sign-in form.",
    );
  const { x, y, w, h } = top.form;
  return { hole: { x, y, w, h }, reason: "Only the sign-in form.", signedIn };
}

// Page loads. A frame may hold anything https, but no booking address.
export function allowInWebView(url: string, top?: boolean) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (top === false) {
    if (parsed.protocol === "about:" || parsed.protocol === "blob:")
      return true;
    const web =
      parsed.protocol === "https:" ||
      parsed.origin === BOOK_ORIGIN ||
      parsed.origin === SIGN_IN_ORIGIN;
    return web && !isBookingAddress(url);
  }
  if (parsed.username || parsed.password) return false;
  if (parsed.origin !== BOOK_ORIGIN && parsed.origin !== SIGN_IN_ORIGIN)
    return false;
  // Ola's /app paths open its installed app.
  return !/^\/app(\/|$)/i.test(parsed.pathname) && !isBookingAddress(url);
}
