import { parseUrl } from "@thriftto/capture";
import {
  type ListingMap,
  type ListingStore,
  listingRows,
  listings,
} from "./listing";

declare const store: ListingStore;
const [method, path] = listings[store];
const page = location.href;
const origin = location.origin;
let rows: ListingMap = new Map();
let network = false;
/** For the development log only: how often the page asked for its list, and got an answer. */
const calls = { asked: 0, came: 0 };

function matches(raw: unknown, verb: unknown) {
  if (location.href !== page) return false;
  if (typeof verb !== "string" || verb.toUpperCase() !== method) return false;
  if (typeof raw !== "string" && !(raw instanceof URL)) return false;
  const url = parseUrl(raw, page);
  return (
    url &&
    !url.username &&
    !url.password &&
    ((url.origin === origin && url.pathname === path) ||
      (store === "zepto" &&
        origin === "https://www.zepto.com" &&
        url.origin === "https://bff-gateway.zepto.com" &&
        url.pathname === "/search-federator-service/api/v1/search"))
  );
}

function record(data: unknown, embedded = false) {
  if (!embedded) calls.came++;
  if (location.href !== page || (embedded && network)) return;
  const items = listingRows(store, data);
  if (!items.size) return;
  const next = new Map(rows);
  for (const [id, item] of items) {
    if (next.size < 100 || next.has(id)) next.set(id, item);
  }
  rows = next;
  if (!embedded) network = true;
}

function json(text: string, embedded = false) {
  if (text.length > 4_000_000) return;
  try {
    record(JSON.parse(text), embedded);
  } catch {
    return;
  }
}

function install() {
  if ("__thrifttoListing" in window) return;
  Object.defineProperty(window, "__thrifttoListing", {
    get: () => (location.href === page ? rows : undefined),
  });
  Object.defineProperty(window, "__thrifttoCalls", { value: calls });
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      for (const node of Array.from(
        document.querySelectorAll(
          'script#__NEXT_DATA__,script[type="application/json"]:not([src])',
        ),
      ).slice(0, 16)) {
        if (network) break;
        json(node.textContent ?? "", true);
      }
    },
    { once: true },
  );
  if (typeof window.fetch === "function") {
    window.fetch = new Proxy(window.fetch, {
      apply(original, receiver, args) {
        const promise: Promise<Response> = Reflect.apply(
          original,
          receiver,
          args,
        );
        try {
          const [input, init] = args;
          const request =
            typeof Request !== "undefined" && input instanceof Request
              ? input
              : undefined;
          if (
            matches(
              request?.url ?? input,
              init?.method ?? request?.method ?? "GET",
            )
          ) {
            calls.asked++;
            promise
              .then((response) => {
                if (
                  !response.ok ||
                  response.redirected ||
                  !matches(response.url, method)
                )
                  return;
                return response
                  .clone()
                  .text()
                  .then((text) => json(text));
              })
              .catch(() => {});
          }
        } catch {}
        return promise;
      },
    });
  }
  const prototype = window.XMLHttpRequest.prototype;
  function loaded(this: XMLHttpRequest) {
    if (
      this.status < 200 ||
      this.status >= 300 ||
      !matches(this.responseURL, method)
    )
      return;
    if (this.responseType === "json") record(this.response);
    else if (!this.responseType || this.responseType === "text")
      json(this.responseText);
  }
  prototype.open = new Proxy(prototype.open, {
    apply(original, xhr: XMLHttpRequest, args) {
      const result = Reflect.apply(original, xhr, args);
      try {
        xhr.removeEventListener("load", loaded);
        if (matches(args[1], args[0])) {
          calls.asked++;
          xhr.addEventListener("load", loaded, { once: true });
        }
      } catch {}
      return result;
    },
  });
}

install();
