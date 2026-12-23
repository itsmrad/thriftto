import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { locationScript } from "../capture.bundle.ts";
import { STORES } from "../capture.ts";
import { layout } from "./layout.ts";

const place = "Karol Bagh, New Delhi, Delhi, India";
const inner = `<div box="0 0 400 56"><div box="10 4 170 20">Delivery in 8 minutes</div><div box="10 28 170 20">${place}</div></div>`;
const bars = {
  blinkit: `<div id="bar" class="LocationBar__Container-sc-1" box="0 0 400 56">${inner}</div>`,
  "flipkart-minutes": `<a id="bar" box="0 0 400 56"><svg></svg>${inner}</a>`,
};
const over = (more) =>
  `<div style="position:fixed;z-index:9;background-color:rgba(0, 0, 0, 0.5);${more}" box="0 0 400 800">Offer of the day</div>`;

/** How often the app presses this store's place control. */
function presses(provider, sheet) {
  const { document, ...screen } = layout(
    `<main>${bars[provider]}<p box="10 300 300 20">Milk ₹30</p></main>${sheet}`,
  );
  let count = 0;
  document.querySelector("#bar").addEventListener("click", () => count++);
  const url = STORES[provider].start;
  const said = [];
  const window = {
    ReactNativeWebView: { postMessage: (text) => said.push(text) },
    dispatchEvent() {},
  };
  runInNewContext(locationScript, {
    ...screen,
    window,
    top: window,
    document,
    location: { href: url, pathname: new URL(url).pathname },
    setTimeout: (fn) => fn(),
    target: {
      provider,
      pin: "122009",
      locality: "DLF Phase 5, Gurugram",
      url,
      token: "t",
      check: false,
    },
  });
  assert.match(said.at(-1), /:(?:manual|unknown)$/);
  return count;
}

for (const provider of Object.keys(bars)) {
  test(`${provider}: the place control is pressed on a free page`, () => {
    assert.ok(presses(provider, "") > 0);
  });
  for (const [name, sheet] of [
    ["a sheet", over("")],
    ["a layer that lets taps through", over("pointer-events:none")],
  ])
    test(`${provider}: the place control is never pressed under ${name}`, () => {
      assert.equal(presses(provider, sheet), 0);
    });
}
