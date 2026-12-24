import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { locationScript } from "../capture.bundle.ts";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch } from "./journey.mjs";

/** The app's place, and the one a store was set to on its own page. Both are public areas. */
export const area = {
  pin: "122009",
  locality: "DLF Phase 5, Gurugram",
  point: { latitude: 28.45, longitude: 77.1 },
};
export const OLD = "Karol Bagh, New Delhi, Delhi, India";
export const NEW = "DLF Phase 5, Gurugram, Haryana, India";
export const old = {
  place: OLD,
  pin: "110005",
  area: "Karol Bagh",
  rest: "New Delhi",
};
export const ours = {
  place: NEW,
  pin: area.pin,
  area: "DLF Phase 5",
  rest: "Gurugram",
};

export const box = (left, top, width, height) =>
  `data-box="${left},${top},${width},${height}"`;
export const dialog = (inside, more = "") =>
  `<section role="dialog" ${more} ${box(0, 100, 390, 700)}>${inside}</section>`;
export const field = (hint) =>
  `<input placeholder="${hint}" ${box(10, 110, 370, 40)}>`;
export const ROW = box(10, 200, 370, 60);

/** Each store's place control and picker, with only the marks the reader already knows. */
export const pages = {
  blinkit: {
    head: ({ place }) =>
      `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><div ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div data-line ${box(10, 28, 170, 20)}>${place}</div></div></div>`,
    picker: dialog(
      `${field("search delivery location")}<div data-row class="LocationSearchList__LocationListItem-sc-2" ${ROW}>${NEW}</div>`,
    ),
  },
  zepto: {
    head: ({ place }) =>
      `<div class="x_location-eta" id="bar" ${box(0, 0, 390, 56)}><h2 data-testid="delivery-time" ${box(10, 4, 170, 20)}>8 mins</h2><button data-inner ${box(10, 28, 170, 20)}><h3 data-testid="user-address" data-line>${place}</h3></button></div>`,
    picker: dialog(
      `${field("Search a new address")}<div data-row data-testid="address-suggestion" ${ROW}>${NEW}</div>`,
    ),
  },
  instamart: {
    head: ({ area, rest }) =>
      `<div id="top" ${box(0, 0, 390, 56)}><div id="bar" ${box(0, 0, 340, 56)}><div data-inner ${box(0, 0, 340, 56)}><div data-line ${box(10, 4, 170, 20)}>${area}</div><div ${box(10, 28, 170, 20)}>${rest}</div></div></div><div ${box(345, 8, 40, 40)}><button data-testid="user-account-icon"></button></div></div>`,
    picker: dialog(
      `<button data-row ${ROW}><div data-testid="set-gps-button">Share location</div></button>`,
    ),
  },
  bigbasket: {
    head: ({ area, rest, pin }) =>
      `<div data-testid="addressDropdown" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><span data-line ${box(10, 28, 170, 20)}>${area}, ${rest} ${pin}</span></div></div>`,
    picker: dialog(
      `${field("Search for area or street name")}<div class="chakra-modal__body" ${box(0, 160, 390, 400)}><div data-row ${ROW}><p class="chakra-text">${area.pin}</p><p class="chakra-text">Gurugram, Haryana, India</p></div></div>`,
      'class="chakra-modal__content"',
    ),
  },
  jiomart: {
    head: ({ rest, pin }) =>
      `<div class="DeliverySection__addressCntAndDropdown" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><span data-line ${box(10, 28, 170, 20)}>Delivery to: ${rest} ${pin}</span></div></div>`,
    picker: dialog(
      `${field("Search for area, landmark or pincode")}<div class="AddressListModal__search-results" ${box(0, 160, 390, 400)}><button data-row class="AddressListModal__search-result-item" ${ROW}><span class="AddressListModal__search-result-title">DLF Phase 5</span> <span class="AddressListModal__search-result-description">Gurugram, Haryana, India</span></button></div>`,
    ),
  },
  "amazon-now": {
    head: ({ rest, pin }) =>
      `<div data-testid="delivery-address" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><span data-line ${box(10, 28, 170, 20)}>Deliver to ${rest} ${pin}</span></div></div>`,
    picker: dialog(
      `<div data-row data-testid="saved-address" ${ROW}>${NEW} ${area.pin}</div>`,
    ),
  },
  // Its control has no name of its own: a drawing, the delivery time and the place.
  "flipkart-minutes": {
    head: ({ area, rest }) =>
      `<a id="bar" ${box(0, 0, 390, 56)}><svg></svg><div data-inner ${box(0, 0, 390, 56)}><span ${box(10, 4, 170, 20)}>In 8 mins</span><div data-line ${box(10, 28, 170, 20)}>${area}, ${rest}</div></div></a>`,
    picker: dialog(
      `<div data-row data-testid="saved-address" ${ROW}>${NEW} ${area.pin}</div>`,
    ),
  },
};

const inside = (el, x, y) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return x >= left && x < left + width && y >= top && y < top + height;
};

/** A made-up store page that opens its picker only the way `opts` says, and logs every press. */
export function storePage(provider, opts = {}) {
  const {
    handler = "[data-inner]",
    events = ["click"],
    shown = old,
    after = ours,
    head = pages[provider].head,
    picker = pages[provider].picker,
    extra = "",
    /** What the store shows after a row was tapped, before it takes the place. Its button comes after some waits. */
    confirm,
    late = 0,
  } = opts;
  const { document, window: dom } = parseHTML(
    `<html><body ${box(0, 0, 390, 844)}><div id="outer" ${box(0, 0, 390, 56)}>${head(shown)}</div><main ${box(0, 60, 390, 780)}><a href="/product" ${box(10, 80, 100, 100)}>Milk</a></main>${extra}</body></html>`,
  );
  Object.assign(dom.Element.prototype, {
    getBoundingClientRect() {
      const [left, top, width, height] = (
        this.closest("[data-box]")?.getAttribute("data-box") ?? "0,0,0,0"
      )
        .split(",")
        .map(Number);
      return { left, top, width, height };
    },
  });
  document.elementFromPoint = (x, y) =>
    [...document.body.querySelectorAll("*")]
      .filter((el) => inside(el, x, y))
      .at(-1) ?? document.body;
  const presses = [];
  let opened = 0;
  document.addEventListener("click", ({ target }) => {
    presses.push(
      target.closest("#bar")
        ? "control"
        : target.closest("[role=dialog]")
          ? "picker"
          : "elsewhere",
    );
  });
  let waiting;
  const timers = [];
  const take = () => {
    document.querySelector("[role=dialog]").remove();
    document.querySelector("#outer").innerHTML = head(after);
    wire();
  };
  const wire = () => {
    for (const el of document.querySelectorAll(handler))
      for (const event of events)
        el.addEventListener(event, () => {
          opened++;
          if (document.querySelector("[role=dialog],[data-sheet]")) return;
          document.body.insertAdjacentHTML("beforeend", picker);
          document
            .querySelector("[data-row]")
            ?.addEventListener("click", () => {
              if (!confirm) return take();
              document.querySelector("[role=dialog]").innerHTML = confirm;
              const button = document.querySelector("[data-confirm]");
              button.addEventListener("click", take);
              if (late) button.remove();
              waiting = late && { n: late, button };
            });
          // Its rows are the answer to what is typed.
          const row = document.querySelector("[data-row]");
          const search = document.querySelector("[role=dialog] input");
          if (
            row &&
            search &&
            ["jiomart", "zepto", "blinkit", "bigbasket"].includes(provider)
          ) {
            const list = row.parentElement;
            row.remove();
            search.addEventListener("input", () => list.append(row));
          }
        });
  };
  wire();
  return {
    document,
    presses,
    opened: () => opened,
    /** Something the store does after so many waits of the app. */
    later: (n, run) => timers.push({ n, run }),
    header: () => document.querySelector("#bar").textContent,
    /** Runs what the app injects, all its waits at once, and gives back what the page said. */
    run(script, href, extraGlobals = {}) {
      const said = [];
      const window = {
        ReactNativeWebView: { postMessage: (text) => said.push(text) },
        dispatchEvent() {},
      };
      runInNewContext(script, {
        window,
        top: window,
        document,
        location: {
          href,
          pathname: new URL(href).pathname,
          origin: new URL(href).origin,
        },
        Event: dom.Event,
        HTMLInputElement: dom.HTMLInputElement,
        setTimeout: (fn) => {
          for (const timer of timers) if (!--timer.n) timer.run();
          if (waiting && !--waiting.n) {
            document.querySelector("[role=dialog]")?.append(waiting.button);
            waiting = undefined;
          }
          fn();
        },
        ...extraGlobals,
      });
      return said;
    },
  };
}
/** One look of the app at a page, without the app around it. */
export function look(page, provider, more = {}) {
  const target = {
    provider,
    pin: area.pin,
    locality: area.locality,
    url: STORES[provider].start,
    token: "t",
    check: false,
    ...more,
  };
  return page
    .run(locationScript, target.url, { target })
    .at(-1)
    .replace("thriftto-location:t:", "");
}

export const openStores = (ui) => ui.press(/^Connect your stores\./);
export const hostOf = (provider) => new URL(STORES[provider].start).hostname;
/** A store's page in the app now, if it has one. */
export const webOf = (ui, provider) =>
  ui
    .webs()
    .find(
      ({ source }) =>
        source.uri && new URL(source.uri).hostname === hostOf(provider),
    );
/** A setup goes on until this store's page is there; the stores before it are of no interest. */
export async function turnOf(ui, provider) {
  for (let i = 0; i < 40 && !webOf(ui, provider); i++) await ui.tick(30_000);
  assert.ok(webOf(ui, provider), `${provider} never had its turn`);
}
/** The app, its own script and the made-up page, until the store has answered. */
export async function answer(ui, provider, page) {
  const { uri } = webOf(ui, provider).source;
  const said = page.run(await ui.load(webOf(ui, provider)), uri);
  for (const text of said)
    if (webOf(ui, provider)) await ui.send(webOf(ui, provider), text);
  return said;
}
/** "Sync to stores" against one made-up page. */
export async function putBack(t, provider, opts) {
  const ui = await launch(t, false, [...PROVIDERS], undefined, undefined, {
    area,
  });
  await openStores(ui);
  const page = storePage(provider, opts);
  await ui.press("Sync location to all stores");
  await turnOf(ui, provider);
  const said = await answer(ui, provider, page);
  return { ui, page, host: hostOf(provider), said };
}
