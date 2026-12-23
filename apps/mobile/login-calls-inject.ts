// Refuses calls before they leave the page, and never lets the page open a
// window. In the sign-in frame only the few addresses its saved code needs pass;
// on Ola's own page every booking address is refused. It looks at the address
// only, never at what would be sent. It cannot see an image or script tag: in
// the sign-in frame the content rule stops those.
import { isBookingAddress } from "./login-address.ts";
import { BOOK_ORIGIN, SIGN_IN_ORIGIN } from "./login-dom.ts";
import { everyWindow } from "./login-windows.ts";

// On the document, not the window: a frame may keep its window when it loads.
declare const document: Document & { __thrifttoLoginCalls?: boolean };

// self.origin: a blank frame has its maker's origin.
const signInFrame = self.origin === SIGN_IN_ORIGIN;

function refuse(address: unknown) {
  if (isBookingAddress(String(address), document.baseURI)) return true;
  if (!signInFrame) return false;
  const { origin, pathname } = new URL(String(address), document.baseURI);
  return !(
    (origin === SIGN_IN_ORIGIN && pathname.startsWith("/api/")) ||
    (origin === "https://www.google.com" && pathname.startsWith("/recaptcha/"))
  );
}
const refused = () => new TypeError("Request refused");

function formAddress(form: unknown, by?: unknown) {
  return (
    (by as Element | null | undefined)?.getAttribute("formaction") ??
    (form as Element).getAttribute("action") ??
    ""
  );
}

function stop(event: Event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function submitted(event: Event) {
  const by = (event as SubmitEvent).submitter;
  if (!refuse(formAddress(event.composedPath()[0], by))) return;
  // The sign-in frame's own script may still hear of it and make its own call.
  if (signInFrame) event.preventDefault();
  else stop(event);
}

function clicked(event: Event) {
  for (const node of event.composedPath()) {
    const el = node as Element;
    if (!/^(a|area)$/i.test(el.tagName ?? "")) continue;
    const address = el.getAttribute("href");
    if (address && refuse(address)) stop(event);
  }
}

const listen = EventTarget.prototype.addEventListener;
const root = (place: EventTarget) =>
  listen.call(place, "submit", submitted, true);

function hear(view: Window) {
  root(view);
  listen.call(view, "click", clicked, true);
}

function wrap(view: Window & typeof globalThis) {
  const request = view.XMLHttpRequest.prototype;
  const open = request.open as (...args: unknown[]) => void;
  request.open = function (this: XMLHttpRequest, ...args: unknown[]) {
    args[1] = String(args[1]);
    if (refuse(args[1])) throw refused();
    open.apply(this, args);
  } as typeof request.open;

  const fetched = view.fetch;
  view.fetch = (input, init) => {
    const address =
      typeof input === "object" && "url" in input ? input.url : String(input);
    if (refuse(address)) return Promise.reject(refused());
    return fetched.call(
      view,
      typeof input === "object" && "url" in input ? input : address,
      init,
    );
  };

  const beacon = view.Navigator.prototype.sendBeacon;
  if (beacon)
    view.Navigator.prototype.sendBeacon = function (address, data) {
      const to = String(address);
      return refuse(to) ? false : beacon.call(this, to, data);
    };

  const form = view.HTMLFormElement.prototype;
  const { submit, requestSubmit } = form;
  form.submit = function (this: HTMLFormElement) {
    if (!refuse(formAddress(this))) submit.call(this);
  };
  if (requestSubmit)
    form.requestSubmit = function (this: HTMLFormElement, by) {
      if (signInFrame || !refuse(formAddress(this, by)))
        requestSubmit.call(this, by);
    };

  view.open = () => null;
  if (view.navigator.serviceWorker)
    view.navigator.serviceWorker.register = () => Promise.reject(refused());

  // A worker makes calls we can't see. On Ola's two hosts it gets an empty one,
  // so the page goes on. Other frames (the bot check) keep theirs.
  if (self.origin !== BOOK_ORIGIN && !signInFrame) return;
  for (const name of ["Worker", "SharedWorker"] as const) {
    const real = view[name] as typeof Worker | undefined;
    if (!real) continue;
    (view as unknown as Record<string, unknown>)[name] = new Proxy(real, {
      construct: (target, _args, as) =>
        Reflect.construct(target, ["data:text/javascript,"], as),
    });
  }
}

if (!document.__thrifttoLoginCalls) {
  document.__thrifttoLoginCalls = true;
  everyWindow({ hear, wrap, root });
}
