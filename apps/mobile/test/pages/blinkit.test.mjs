import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { page } from "./blinkit.mjs";

const ours = { area: "Sample Park", city: "Sample City", state: "Maharashtra" };
const other = { ...ours, city: "Other City" };
const long = [1, 2, 3, 4].map((n) => ({ ...ours, area: `Sample Park ${n}` }));
function open(options) {
  const { document, window } = parseHTML(page(options));
  runInNewContext(document.querySelector("script").textContent, { document });
  return { document, window };
}
for (const manualOpens of [true, false]) {
  test(`manual control variant ${manualOpens}`, () => {
    const { document } = open({ manualOpens });
    document.querySelector("#manual").click();
    assert.equal(!!document.querySelector("input"), manualOpens);
  });
}
for (const rows of [
  [ours, ...long],
  [ours, other, ...long],
  [other, ...long],
]) {
  test(`rows: ${rows.length}, ${rows.map((r) => r.city).join(" and ")}`, () => {
    const { document, window } = open({ rows });
    document.querySelector(".LocationBar__Container").click();
    const input = document.querySelector("input");
    input.value = "Sample Park";
    input.dispatchEvent(new window.Event("input"));
    const found = document.querySelectorAll(
      ".LocationSearchList__LocationListContainer",
    );
    assert.equal(found.length, rows.length);
    assert.equal(
      document.querySelectorAll(
        '[class*="LocationSearchList__LocationListItem"]',
      ).length,
      0,
    );
    found[0].click();
    assert.equal(
      document.querySelector(".LocationBar__Subtitle").textContent,
      `${rows[0].area}, Sector 7, ${rows[0].city}, Mah…`,
    );
    assert.equal(document.querySelector("input"), null);
    document.querySelector(".LocationBar__Container").click();
    assert.ok(document.querySelector("input"));
  });
}

async function runInjector(covered) {
  const { build } = await import("esbuild");
  const result = await build({
    entryPoints: [
      new URL("../../location-inject.ts", import.meta.url).pathname,
    ],
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
    define: { __DEV__: "false" },
  });
  const script = result.outputFiles[0].text;
  const { document, window: dom } = open({
    rows: [ours, ...long],
    appSheet: false,
  });
  if (!covered) document.querySelector(".LocationBar__Container").click();
  let front;
  dom.HTMLElement.prototype.getBoundingClientRect = function () {
    front = this;
    return { width: 30, height: 30, left: 0, top: 0 };
  };
  document.elementFromPoint = () =>
    covered && front.closest(".LocationBar__Container")
      ? (document.querySelector(".GetLocationModal__LocationContainer") ??
        front)
      : front;
  const messages = [];
  const window = {
    ReactNativeWebView: { postMessage: (message) => messages.push(message) },
  };
  const url = "https://example.test/";
  runInNewContext(script, {
    document,
    window,
    top: window,
    location: new URL(url),
    target: {
      provider: "blinkit",
      pin: "400001",
      locality: "Sample Park, Sample City",
      url,
      token: "test",
      check: false,
    },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn) => fn(),
  });
  return { messages, document };
}

for (const covered of [true, false]) {
  test(`selects the correct place with ${covered ? "covered bar" : "sheet open"}`, async () => {
    const { messages, document } = await runInjector(covered);
    assert.ok(messages.includes("thriftto-location:test:synced"));
    assert.equal(
      document.querySelector(".LocationBar__Subtitle").textContent,
      "Sample Park, Sector 7, Sample City, Mah…",
    );
  });
}
