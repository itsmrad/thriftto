// Refuses a call to Ola's booking address before it leaves the page, and never
// lets the page open a window. It looks at the address only, never at what
// would be sent. It cannot reach calls made by a worker, by a frame's own
// fresh copy of these functions, or by an image or script tag.
import { isBookingAddress } from "./login-address.ts";

declare const window: Window & { __thrifttoLoginCalls?: boolean };

const booking = (address: unknown) =>
  isBookingAddress(String(address), document.baseURI);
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

function refuse() {
  const request = XMLHttpRequest.prototype;
  const open = request.open as (...args: unknown[]) => void;
  request.open = function (this: XMLHttpRequest, ...args: unknown[]) {
    args[1] = String(args[1]);
    if (booking(args[1])) throw refused();
    open.apply(this, args);
  } as typeof request.open;

  const fetched = window.fetch;
  window.fetch = (input, init) => {
    const address =
      typeof input === "object" && "url" in input ? input.url : input;
    if (booking(address)) return Promise.reject(refused());
    return fetched.call(window, input as RequestInfo, init);
  };

  const beacon = Navigator.prototype.sendBeacon;
  if (beacon)
    Navigator.prototype.sendBeacon = function (address, data) {
      return booking(address) ? false : beacon.call(this, address, data);
    };

  const form = HTMLFormElement.prototype;
  const { submit, requestSubmit } = form;
  form.submit = function (this: HTMLFormElement) {
    if (!booking(formAddress(this))) submit.call(this);
  };
  if (requestSubmit)
    form.requestSubmit = function (this: HTMLFormElement, by) {
      if (!booking(formAddress(this, by))) requestSubmit.call(this, by);
    };
  const submitted = (event: Event) => {
    const by = (event as SubmitEvent).submitter;
    if (booking(formAddress(event.composedPath()[0], by))) stop(event);
  };
  window.addEventListener("submit", submitted, true);
  // A submit event never leaves a shadow root, and Ola's page is made of them.
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init) {
    const root = attach.call(this, init);
    root.addEventListener("submit", submitted, true);
    return root;
  };
  window.addEventListener(
    "click",
    (event) => {
      for (const node of event.composedPath()) {
        if (!(node instanceof Element) || !/^(a|area)$/i.test(node.tagName))
          continue;
        const address = node.getAttribute("href");
        if (address && booking(address)) stop(event);
      }
    },
    true,
  );

  window.open = () => null;
  if (navigator.serviceWorker)
    navigator.serviceWorker.register = () => Promise.reject(refused());
}

if (!window.__thrifttoLoginCalls) {
  window.__thrifttoLoginCalls = true;
  refuse();
}
