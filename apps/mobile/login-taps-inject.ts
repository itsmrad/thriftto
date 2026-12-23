// Stops every tap, click, key press and form submit before the page sees it,
// unless it lands in Ola's sign-in form. It holds by itself, whatever the app
// believes. Ola's own page has no form in it (the form is a frame on another
// address), so nothing there is ever let through: there is no moment to miss.
// It looks only at where an event lands, never at what it carries.
import {
  BOOK_ORIGIN,
  formShown,
  isLogIn,
  SIGN_IN_ORIGIN,
} from "./login-dom.ts";

declare const window: Window & { __thrifttoLoginTaps?: boolean };

const TYPES = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
  "dblclick",
  "auxclick",
  "contextmenu",
  "touchstart",
  "touchend",
  "keydown",
  "keypress",
  "keyup",
  "beforeinput",
  "paste",
  "drop",
  "dragstart",
  "submit",
];

function allowed(event: Event) {
  // Asked of the page as it is right now, not as it was at the last check.
  if (location.origin === SIGN_IN_ORIGIN) return formShown();
  // The one thing let through on Ola's page: a script's click (ours) on LOG IN.
  // A person's tap on it is stopped like any other.
  return (
    location.origin === BOOK_ORIGIN &&
    event.type === "click" &&
    !event.isTrusted &&
    isLogIn(event.composedPath()[0])
  );
}

function stop(event: Event) {
  try {
    if (allowed(event)) return;
  } catch {
    // In doubt, stop it.
  }
  event.preventDefault();
  event.stopImmediatePropagation();
}

if (!window.__thrifttoLoginTaps) {
  window.__thrifttoLoginTaps = true;
  // Added before any of the page's own scripts run, so this hears events first.
  for (const type of TYPES)
    window.addEventListener(type, stop, { capture: true, passive: false });
  // A submit event never leaves a shadow root, and Ola's page is made of them.
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init) {
    const root = attach.call(this, init);
    root.addEventListener("submit", stop, true);
    return root;
  };
}
