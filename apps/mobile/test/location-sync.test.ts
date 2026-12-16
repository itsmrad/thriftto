import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { locationDebugScript, locationScript } from "../capture.bundle.ts";
import { PROVIDERS, type Provider } from "../capture.ts";
import { restoreArea } from "../location.ts";
import { initialConnection, restoreConnections, setupPage } from "../search.ts";

const headers: Record<Provider, string> = {
  blinkit: 'class="LocationBar__Container-sc-x8ezho-6"',
  zepto: 'class="VqOIQW_location-eta"',
  instamart: 'data-testid="address-bar"',
  bigbasket: 'data-testid="addressDropdown"',
  jiomart: 'class="DeliverySection__addressCntAndDropdown"',
  "amazon-now": 'data-testid="delivery-address"',
  "flipkart-minutes": 'data-testid="delivery-pincode"',
};
const area = { locality: "Sample Area", pin: "400001" };

function run(provider: Provider, mode = "match") {
  const saved = initialConnection(provider) === "login";
  const { document, window: dom } = parseHTML(
    `<html><body><div ${headers[provider]}>Set location</div></body></html>`,
  );
  const chip = document.querySelector("div");
  assert.ok(chip);
  const actions: string[] = [];
  if (mode === "deliver")
    chip.outerHTML = `<header>Deliver to … ${area.pin}</header>`;
  if (mode === "debug")
    chip.insertAdjacentHTML(
      "beforeend",
      `<span aria-label="Location Confidential 42 ${area.pin}"></span>`,
    );
  if (mode === "unknown") chip.remove();
  const row = saved
    ? `<div data-testid="saved-address">${area.pin}</div>`
    : `<div role="option">${area.locality}, ${area.pin}</div>`;
  const url = setupPage(provider, "address").uri;
  const location = { href: url };
  chip.addEventListener("click", () => {
    actions.push("open");
    if (mode === "navigate") location.href = "https://example.org/";
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section role="dialog">${saved ? "" : '<input placeholder="Search for area">'}<div role="listbox">${row.repeat(mode === "ambiguous" ? 2 : 1)}</div><button>Delete</button></section>`,
    );
    const section = document.querySelector("section");
    assert.ok(section);
    section
      .querySelector("input")
      ?.addEventListener("input", () =>
        actions.push(section.querySelector("input")?.value ?? ""),
      );
    section
      .querySelector("button")
      ?.addEventListener("click", () => assert.fail("unrelated control"));
    section
      .querySelector("[role=option],[data-testid=saved-address]")
      ?.addEventListener("click", () => {
        actions.push("pick");
        if (mode === "map") {
          section.insertAdjacentHTML(
            "beforeend",
            '<div class="gm-style"></div>',
          );
          return;
        }
        section.remove();
        chip.textContent =
          mode === "mismatch" ? `${area.locality} 560001` : area.pin;
      });
  });
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => actions.push(text) },
  };
  runInNewContext(mode === "debug" ? locationDebugScript : locationScript, {
    window,
    top: window,
    document,
    location,
    target: {
      ...area,
      provider,
      url,
      token: "test",
      check: mode === "unknown",
    },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => fn(),
  });
  return actions;
}

test("saved-address stores recognize a visible delivery PIN without a selector", () => {
  for (const provider of ["amazon-now", "flipkart-minutes"] as const) {
    assert.deepEqual(run(provider, "deliver"), [
      "thriftto-location:test:synced",
    ]);
    assert.deepEqual(run(provider, "unknown"), [
      "thriftto-location:test:unknown",
    ]);
  }
});

test("step traces are debug-only and withhold non-UI words and non-PIN digits", () => {
  assert.doesNotMatch(locationScript, /trace:|pickerNodes/);
  const traces = run("blinkit", "debug").filter((line) =>
    line.includes("trace:"),
  );
  assert.doesNotMatch(traces.join(""), /confidential|42|sample area/i);
  assert.match(traces.join(""), /location … ## 400001/);
  const data = traces.map((line) => JSON.parse(line.split("trace:")[1] ?? ""));
  assert.deepEqual(
    data.map((row) => row.step),
    ["inspect", "open", "type", "suggestions", "choose", "synced"],
  );
  assert.equal(data.at(-1).headerMatch, true);
  assert.equal(data.at(-2).chosen, 0);
});

for (const provider of PROVIDERS) {
  test(`${provider}: sync uses a unique visible choice and checks the header`, () => {
    const saved = provider === "amazon-now" || provider === "flipkart-minutes";
    assert.equal(setupPage(provider).mode, saved ? "connect" : "address");
    const start = saved ? ["open"] : ["open", area.locality];
    assert.deepEqual(run(provider), [
      ...start,
      "pick",
      "thriftto-location:test:synced",
    ]);
    assert.deepEqual(run(provider, "ambiguous"), [
      ...start,
      "thriftto-location:test:manual",
    ]);
    assert.deepEqual(run(provider, "mismatch"), [
      ...start,
      "pick",
      "thriftto-location:test:manual",
    ]);
    assert.deepEqual(run(provider, "map"), [
      ...start,
      "pick",
      "thriftto-location:test:manual",
    ]);
    assert.deepEqual(run(provider, "navigate"), ["open"]);
  });
}

test("the single saved location accepts legacy PINs but not malformed defaults", () => {
  assert.deepEqual(restoreArea(area.pin), { pin: area.pin });
  assert.deepEqual(
    restoreArea(JSON.stringify({ ...area, label: " Home ", extra: true })),
    { ...area, label: "Home" },
  );
  assert.equal(restoreArea('{"pin":"000000"}'), undefined);
  assert.equal(restoreArea("bad"), undefined);
  const saved = JSON.stringify({ blinkit: "connected", scope: "old" });
  assert.deepEqual(restoreConnections(saved, null, null, "old"), {
    blinkit: "connected",
  });
  assert.deepEqual(restoreConnections(saved, null, null, "new"), {});
  assert.deepEqual(restoreConnections(saved, null, null), {});
  const legacy = JSON.stringify({
    blinkit: "connected",
    scope: JSON.stringify([area.pin, area.locality]),
  });
  assert.deepEqual(restoreConnections(legacy, null, null, area.pin), {
    blinkit: "connected",
  });
  assert.deepEqual(restoreConnections(legacy, null, null, "560001"), {});
  assert.deepEqual(
    restoreConnections('{"blinkit":"connected"}', null, null, area.pin),
    { blinkit: "connected" },
  );
});
