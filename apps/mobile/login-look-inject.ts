// Says whether Ola's sign-in form is showing, for the native cover. Runs in the
// page and in the sign-in frame. It looks at elements and where they are, never
// at anything typed. (thriftto-login-look)
import {
  BOOK_ORIGIN,
  deep,
  deepAt,
  isLogIn,
  RULE,
  riskWords,
  SIGN_IN_ORIGIN,
  shown,
} from "./login-dom.ts";
import { noteListeners, signInStep } from "./login-form.ts";

declare const window: Window & {
  webkit?: {
    messageHandlers?: {
      ReactNativeWebView?: { postMessage: (data: string) => void };
    };
  };
  __thrifttoPressLogin?: () => void;
};
// On the document, not the window: a frame may keep its window when it loads.
declare const document: Document & { __thrifttoLoginLook?: boolean };

const ids = new WeakMap<Element, number>();
let forms = 0;
let page = 0;
let address = "";

function send(message: object) {
  // In a frame only WebKit's handler exists, not window.ReactNativeWebView.
  window.webkit?.messageHandlers?.ReactNativeWebView?.postMessage(
    JSON.stringify(message),
  );
}

// The part of the frame that is on screen, in the app's points.
function onScreen(el: Element) {
  const view = window.visualViewport;
  const scale = view?.scale ?? 1;
  const left = view?.offsetLeft ?? 0;
  const top = view?.offsetTop ?? 0;
  const width = view?.width ?? window.innerWidth;
  const height = view?.height ?? window.innerHeight;
  const rect = el.getBoundingClientRect();
  const x1 = Math.max(rect.left, left);
  const y1 = Math.max(rect.top, top);
  const x2 = Math.min(rect.right, left + width);
  const y2 = Math.min(rect.bottom, top + height);
  if (x2 - x1 < 100 || y2 - y1 < 100) return;
  return {
    client: { x1, y1, x2, y2 },
    points: {
      x: Math.round((x1 - left) * scale),
      y: Math.round((y1 - top) * scale),
      w: Math.round((x2 - x1) * scale),
      h: Math.round((y2 - y1) * scale),
    },
  };
}

function formIn(all: Element[]) {
  const frames = all.filter(
    (el) =>
      el.tagName === "IFRAME" &&
      (el as HTMLIFrameElement).src.startsWith(`${SIGN_IN_ORIGIN}/`) &&
      shown(el),
  );
  const frame = frames[0];
  if (frames.length !== 1 || !frame) return null;
  const place = onScreen(frame);
  if (!place) return null;
  const { x1, y1, x2, y2 } = place.client;
  // Nothing may lie over the form.
  for (const x of [x1 + 4, (x1 + x2) / 2, x2 - 4])
    for (const y of [y1 + 4, (y1 + y2) / 2, y2 - 4])
      if (deepAt(x, y) !== frame) return null;
  // Nothing at all may lie on the form, however small, and no ride row or booking
  // control may be reachable beside it.
  for (const el of all) {
    if (el === frame || !shown(el)) continue;
    const rect: DOMRect = el.getBoundingClientRect();
    const left = Math.max(rect.left, x1);
    const right = Math.min(rect.right, x2);
    const top = Math.max(rect.top, y1);
    const bottom = Math.min(rect.bottom, y2);
    const onForm = left < right && top < bottom;
    if (!onForm && !riskWords(el)) continue;
    const hit: Element | null = onForm
      ? deepAt((left + right) / 2, (top + bottom) / 2)
      : deepAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (hit && hit !== frame && (onForm || el.contains(hit))) return null;
  }
  let id = ids.get(frame);
  if (!id) {
    forms++;
    id = forms;
    ids.set(frame, id);
  }
  return { ...place.points, id };
}

// Proof that the content rule is in force in this very document: the browser
// refuses an image the rule doesn't list and names our rule as the reason. The
// address leads nowhere, so nothing is sent if the rule should be missing.
let ruled = false;
document.addEventListener("securitypolicyviolation", (event) => {
  if (event.isTrusted && event.originalPolicy === RULE) ruled = true;
});
function proveRule() {
  new Image().src = `blob:${SIGN_IN_ORIGIN}/none`;
}

function report() {
  try {
    if (location.origin === SIGN_IN_ORIGIN) {
      // Only the frame directly inside the page speaks for the form.
      if (window === window.top || window.parent !== window.top) return;
      if (!ruled) proveRule();
      const { form, unknown } = signInStep();
      send({
        t: "frame",
        form: ruled && form,
        unknown: ruled ? unknown : "the content rule is not in force",
      });
      return;
    }
    if (window !== window.top || location.origin !== BOOK_ORIGIN) return;
    if (address !== location.href) {
      address = location.href;
      page++;
    }
    const all = deep();
    // The app advert would lie over the form. Hide it; press nothing.
    for (const el of all)
      if (el.tagName === "OLA-BOTTOM-SHEET")
        (el as HTMLElement).style.setProperty("display", "none", "important");
    // Ola's page hides the control that no longer applies rather than removing
    // it (its own display: none). The whole header being hidden is different.
    const has = (id: string) =>
      all.some(
        (el) => el.id === id && (el as HTMLElement).style.display !== "none",
      );
    const signedOut = has("login");
    const signedIn = has("loggedIn");
    send({
      t: "top",
      form: signedOut && !signedIn ? formIn(all) : null,
      signedIn: signedIn === signedOut ? "unknown" : signedIn ? "yes" : "no",
      page,
    });
  } catch {
    // No answer keeps the cover shut.
  }
}

if (!document.__thrifttoLoginLook) {
  document.__thrifttoLoginLook = true;
  if (location.origin === SIGN_IN_ORIGIN) noteListeners();
  if (window === window.top && location.origin === BOOK_ORIGIN) {
    window.__thrifttoPressLogin = () => {
      const found = deep().filter(isLogIn);
      const only = found.length === 1 ? (found[0] as HTMLElement) : undefined;
      only?.click();
      send({ t: "press", pressed: !!only });
    };
  }
  if (location.origin === BOOK_ORIGIN || location.origin === SIGN_IN_ORIGIN) {
    report();
    setInterval(report, 200);
  }
}
