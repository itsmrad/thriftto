import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { NOW_HOME, NOW_SEARCH } from "../bridge.ts";
import { launch } from "./journey.mjs";
import { box } from "./store-pages.mjs";

const area = { pin: "122002", locality: "DLF Phase 1, Gurgaon" };
const results = `<div data-csa-c-search-result-count="1"><div role="button"><img alt="Amul Toned Milk"><p>500 ml</p><p><span>₹</span><span>32</span></p><button data-csa-c-content-id="AsinFaceout-AddToCart-SAMPLE1234">Add</button></div></div>`;
const FIELD = box(10, 60, 300, 40);
const INPUT = `<input type="search" data-testid="search-input" role="searchbox" ${FIELD}>`;
/** Where Now's search box may stand. By hand it takes a word at once, and only "go" on the keyboard sends it. */
const searchBoxes = {
  "in a form": `<form ${FIELD}>${INPUT}</form>`,
  "in a form with an address": `<form action="/tez/browse/search" role="search" ${FIELD}>${INPUT}</form>`,
  "in no form": `<div role="search" ${FIELD}>${INPUT}</div>`,
};
const line = (pin) => `Deliver to Zorblax - Gurugram ${pin}`;

/** Now's home for a signed-in user, made up: the results come without a page load. Only what is typed, sent or pressed is logged. */
function nowHome({ pin = area.pin, search, extra = "" }, did) {
  const { document, window: dom } = parseHTML(
    `<html><body ${box(0, 0, 390, 844)}><header ${box(0, 0, 390, 110)}><a id="nav-link-accountList" ${box(300, 0, 80, 20)}>Zorblax ›</a><div data-testid="delivery-address" id="bar" ${box(0, 24, 290, 30)}>${line(pin)}</div>${search}</header><main ${box(0, 120, 390, 600)}>${extra}</main></body></html>`,
  );
  const location = new URL(NOW_HOME);
  Object.assign(dom.Element.prototype, {
    getBoundingClientRect() {
      const [left, top, width, height] = this.closest("[data-box]")
        .getAttribute("data-box")
        .split(",")
        .map(Number);
      return { left, top, width, height };
    },
  });
  document.elementFromPoint = (x, y) =>
    [...document.body.querySelectorAll("*")]
      .filter((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return x >= left && x < left + width && y >= top && y < top + height;
      })
      .at(-1);
  // Read by the check for a stop page.
  Object.defineProperty(document.body, "innerText", {
    get: () => document.body.textContent,
  });
  document.addEventListener("click", ({ target }) => {
    if (target.closest("input")) return;
    did.push(target.closest("#bar") ? "place" : "other");
    // Behind the delivery line stand the user's saved addresses.
    if (target.closest("#bar"))
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div role="dialog" ${box(0, 300, 390, 500)}><div data-testid="saved-address">${line(area.pin)}</div></div>`,
      );
  });
  const input = document.querySelector("input");
  const form = document.querySelector("form");
  const go = () => {
    did.push(`go ${input.value}`);
    location.href = `${NOW_SEARCH}&searchKeyword=${input.value}`;
    document.querySelector("main").innerHTML = results;
  };
  if (form)
    Object.assign(form, { requestSubmit: go, submit: () => did.push("load") });
  else
    input.addEventListener("keydown", ({ key }) => {
      if (key === "Enter") go();
    });
  /** Runs one script of the app till it is done, on a clock of its own, and gives what it told the app. */
  return (script) => {
    const said = [];
    const timers = [];
    let now = Date.now();
    const end = now + 25_000;
    const window = {
      ReactNativeWebView: { postMessage: (text) => said.push(text) },
    };
    runInNewContext(script, {
      window,
      top: window,
      document,
      location,
      URL,
      URLSearchParams,
      Date: { now: () => now },
      Event: dom.Event,
      InputEvent: dom.InputEvent,
      KeyboardEvent: class extends dom.Event {
        constructor(type, init) {
          super(type, init);
          this.key = init.key;
        }
      },
      HTMLInputElement: dom.HTMLInputElement,
      getComputedStyle: () => ({
        visibility: "visible",
        display: "block",
        opacity: "1",
        position: "static",
        overflow: "visible",
        textDecorationLine: "none",
      }),
      setTimeout: (run, ms = 0) => timers.push({ at: now + ms, run }),
    });
    while (timers.length) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers.shift();
      if (next.at > end) break;
      now = next.at;
      next.run();
    }
    return said;
  };
}

const pages = (ui) =>
  ui.webs().filter(({ source }) => source.uri?.includes("amazon"));
/** From "Compare prices" on: every page of Amazon Now that the app opens is a fresh one of these, until there is a price or nothing more to open. */
async function compare(t, options, restarted) {
  const ui = await launch(t, false, ["amazon-now"], undefined, undefined, {
    area,
    restarted,
  });
  const did = [];
  const states = [];
  await ui.search();
  // A price page brings its own script along. The place page always has the same one, and is answered once.
  const seen = new Set();
  const next = () => pages(ui).find((web) => !seen.has(web.injectedJavaScript));
  for (let i = 0; i < 40 && !ui.hasPriceTile(); i++) {
    const web = next();
    if (!web) {
      await ui.tick(1_000);
      continue;
    }
    const own = web.injectedJavaScript;
    seen.add(own);
    const loaded = await ui.load(web);
    const script = own.includes("const context=") ? own : loaded;
    for (const text of nowHome(options, did)(script)) {
      if (text.startsWith("thriftto-location:"))
        states.push(text.split(":").at(-1));
      const open = pages(ui).find((page) => page.injectedJavaScript === own);
      if (open) await ui.send(open, text);
    }
  }
  return { ui, did, states };
}

for (const [where, search] of Object.entries(searchBoxes))
  for (const restarted of [false, true])
    test(`signed in, with our PIN in Now's delivery line and its search box ${where}, "Compare prices" ends in prices without a press${restarted ? ", after a restart too" : ""}`, async (t) => {
      const { ui, did, states } = await compare(t, { search }, restarted);
      // Only words typed into the search box and sent: no press on the place, whoever set it.
      assert.ok(did.length, "nothing was searched");
      assert.deepEqual([...new Set(did)], ["go milk"]);
      if (restarted) assert.equal(states.at(-1), "synced");
      assert.ok(ui.hasPriceTile(), ui.text());
      assert.match(ui.text(), /₹32/);
    });

for (const restarted of [false, true])
  test(`signed in, another PIN in Now's delivery line gives no price and no press${restarted ? ", after a restart too" : ""}, whatever else shows ours`, async (t) => {
    const { ui, did } = await compare(
      t,
      {
        pin: "560001",
        search: searchBoxes["in a form"],
        extra: `<div ${box(10, 130, 370, 40)}>Delivery to Gurugram ${area.pin}</div>`,
      },
      restarted,
    );
    assert.ok(!ui.hasPriceTile(), ui.text());
    assert.deepEqual(
      did.filter((step) => !step.startsWith("go")),
      [],
    );
  });
