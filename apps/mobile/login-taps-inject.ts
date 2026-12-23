// Stops everything a person can do to the page (tap, hover, move, scroll, key,
// focus, paste, submit) before the page hears of it. On the company's own page
// there is no exception for a person: the sign-in form is a frame on another
// address. In that frame an event passes only if it lands on one of the few
// fields and buttons listed here, checked at that moment. This file asks nobody
// else whether "the form is showing"; the cover decides that in its own code.
// It looks only at where an event lands, never at what it carries.
import { BOOK_ORIGIN, isLogIn, SIGN_IN_ORIGIN } from "./login-dom.ts";
import { everyWindow } from "./login-windows.ts";

// On the document, not the window: a frame may keep its window when it loads.
declare const document: Document & { __thrifttoLoginTaps?: boolean };

// What the browser itself tells a page: loading, playing, moving pictures, the
// device. Every other event it has an "on..." name for is stopped, so one we
// have never heard of is stopped too.
const NOT_A_PERSON =
  /^(abort|after.+|animation.+|appinstalled|audioprocess|before(installprompt|load|print|unload|xrselect)|canplay.*|connect|contentvisibility.+|context(lost|restored)|cuechange|device.+|disconnect|durationchange|emptied|encrypted|ended|enterpicture.+|error|formdata|freeze|fullscreen.+|gamepad.+|hashchange|installresult|languagechange|leavepicture.+|load.*|message.*|offline|online|orientationchange|page.+|pause|play|playing|popstate|prerenderingchange|progress|ratechange|readystatechange|rejectionhandled|resize|resume|securitypolicyviolation|seeked|seeking|slotchange|stalled|storage|suspend|timeupdate|transition.+|unhandledrejection|unload|visibilitychange|volumechange|waiting.*|webkit(?!mouse|gesture|edit).+)$/;
// Events without an "on..." name.
const NAMELESS =
  "focusin focusout compositionstart compositionupdate compositionend textInput DOMActivate dragexit mousewheel gesturestart gesturechange gestureend touchforcechange webkitmouseforcewillbegin webkitmouseforcedown webkitmouseforceup webkitmouseforcechanged";

function interactions() {
  const types = new Set(NAMELESS.split(" "));
  for (const start of [
    window,
    Document.prototype,
    HTMLElement.prototype,
    HTMLBodyElement.prototype,
    HTMLInputElement.prototype,
    SVGElement.prototype,
  ])
    for (let o: object | null = start; o; o = Object.getPrototypeOf(o))
      for (const name of Object.getOwnPropertyNames(o))
        if (name.startsWith("on") && !NOT_A_PERSON.test(name.slice(2)))
          types.add(name.slice(2));
  return types;
}
const TYPES = interactions();

// The sign-in frame's list. We don't know the code step: "Next" is the only
// button text we know for signing in.
const BUTTON = "Next";
// Set once a person has reached the number field: the code step comes after it.
let numberStep = false;

const text = (el: Element) =>
  (el.textContent ?? "").replace(/\s+/g, " ").trim();

function only(selector: string) {
  const found = document.querySelectorAll(selector);
  return found.length === 1 ? found[0] : undefined;
}

// Nothing that gives the element another name, use or content.
const bare = (el: Element) =>
  !el.childElementCount &&
  !el.matches(
    "[role],[aria-label],[aria-labelledby],[title],[href],[onclick],[formaction]",
  );

function onCodeStep(event: Event, target: Element) {
  if (!numberStep || !target.closest(".sso__wrapper")) return false;
  const fields = [
    ...document.querySelectorAll<HTMLInputElement>(
      "input,textarea,select,[contenteditable]",
    ),
  ].filter(
    (el) =>
      el.getClientRects().length && !/^(submit|button|hidden)$/.test(el.type),
  );
  const digits =
    fields.length >= 4 &&
    fields.length <= 6 &&
    fields.every((el) => el.maxLength === 1);
  if (
    !(fields.length === 1 || digits) ||
    !fields.every(
      (el) =>
        el.matches(".sso__wrapper input") &&
        /^(tel|number|text|password)$/.test(el.type),
    )
  )
    return false;
  if (fields.includes(target as HTMLInputElement)) return true;
  const isNext = (el: Element) =>
    el.matches("button,.sso__cta") && text(el) === BUTTON && bare(el);
  if (event.type !== "submit") return isNext(target);
  const by = (event as SubmitEvent).submitter;
  return (
    target.tagName === "FORM" &&
    !target.hasAttribute("action") &&
    (!by || isNext(by)) &&
    fields.every((el) => target.contains(el))
  );
}

function listed(event: Event, target: Element) {
  if (location.pathname !== "/" || window === window.top) return false;
  const field = only("#phone-number");
  if (!field) return onCodeStep(event, target);
  const at = ".sso__wrapper .sso";
  if (
    !field.matches(
      `${at} .sso__phone__wrapper > input.sso__phone[type="tel"]`,
    ) ||
    !bare(field)
  )
    return false;
  if (target === field) {
    numberStep = true;
    return true;
  }
  const next = only(".sso__cta");
  if (target === next)
    return (
      next.matches(`${at} > .sso__cta`) && text(next) === BUTTON && bare(next)
    );
  // The cross that empties the field: a picture, no text.
  const clear = only(".sso__clear");
  return (
    !!clear?.contains(target) &&
    clear.matches(`${at} .sso__phone__wrapper > .sso__clear`) &&
    !text(clear) &&
    !clear.querySelector(":not(div,svg,svg *)")
  );
}

// Whatever is on top at that very point must be the element itself.
function onTop(event: Event, target: Element) {
  const point =
    "changedTouches" in event
      ? (event as TouchEvent).changedTouches[0]
      : event instanceof MouseEvent
        ? event
        : undefined;
  // A key or a screen reader clicks without a place.
  if (!point || (event.type === "click" && (event as UIEvent).detail === 0))
    return true;
  const hit = document.elementFromPoint(point.clientX, point.clientY);
  return !!hit && (target === hit || target.contains(hit));
}

function allowed(event: Event) {
  const target = event.composedPath()[0] as Element | undefined;
  if (target?.nodeType !== 1 || target.ownerDocument !== document) return false;
  if (location.origin === SIGN_IN_ORIGIN)
    return listed(event, target) && onTop(event, target);
  // The one thing let through on Ola's page: a script's click (ours) on LOG IN.
  // A person's tap on it is stopped like any other.
  return (
    location.origin === BOOK_ORIGIN &&
    event.type === "click" &&
    !event.isTrusted &&
    isLogIn(target)
  );
}

function stop(event: Event) {
  try {
    // A shadow root we didn't see being made: guard it now, for the events that
    // never leave it. A pointer enters the page's elements only after this.
    for (const place of event.composedPath())
      if ((place as Node).nodeType === 11) guard.enter(place as ShadowRoot);
    if (allowed(event)) return;
  } catch {
    // In doubt, stop it.
  }
  event.preventDefault();
  event.stopImmediatePropagation();
}

const listen = EventTarget.prototype.addEventListener;
function hear(place: EventTarget, anew = false) {
  const each = anew ? (event: Event) => stop(event) : stop;
  for (const type of TYPES)
    listen.call(place, type, each, { capture: true, passive: false });
}

// A frame the page fills itself, or one of its own pages in a frame, is not for a
// person at all: the browser lets no pointer and no key into it. That also covers
// the moment before its page has loaded and is guarded. A frame on another
// address runs this script itself.
function frame(el: HTMLIFrameElement) {
  let elsewhere = false;
  try {
    const src = el.getAttribute(el.tagName === "OBJECT" ? "data" : "src");
    const { origin, protocol } = new URL(src ?? "", document.baseURI);
    elsewhere =
      !el.hasAttribute("srcdoc") &&
      /^https?:$/.test(protocol) &&
      origin !== self.origin;
  } catch {
    // No address the browser can read either.
  }
  el.inert = !elsewhere;
}

let guard: ReturnType<typeof everyWindow>;
if (!document.__thrifttoLoginTaps) {
  document.__thrifttoLoginTaps = true;
  // Added before any of the page's own scripts run, so this hears events first.
  guard = everyWindow({ hear, root: (root) => hear(root), frame });
}
