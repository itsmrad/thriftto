import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium, webkit } from "playwright";
import { PROVIDERS, STORES } from "../capture.ts";
import { madeUp, milkPrice, places, store } from "./made-up-stores.mjs";
import { phone } from "./phone.mjs";

/**
 * Unfinished: steps 5 and 6 and the other cases are not here yet.
 * Every store through every step, in the whole app, on made-up pages in a real browser: WebKit stands for the
 * iPhone, Chromium for Android. A store or a step without a page here is a gap, and only these are allowed.
 */
const gaps = {
  blinkit: { all: "no made-up store yet" },
  zepto: { all: "no made-up store yet" },
  instamart: { all: "no made-up store yet" },
  bigbasket: { all: "no made-up store yet" },
  "flipkart-minutes": { all: "no made-up store yet" },
};

/** Nobody but the user presses these, at any store. */
const never =
  /^(?:PAY|AGREE|LOG IN|sign in|saved address|edit address|add address|phone's position)$/;
const phones = [
  // A machine without WebKit's system libraries tries the iPhone's rules in Chromium. GitHub never does.
  ["iPhone", process.env.TABLE_IN_CHROMIUM ? chromium : webkit, true],
  ["Android", chromium, false],
];

const browsers = {};
before(async () => {
  for (const [name, engine] of phones) browsers[name] = await engine.launch();
});
after(() => Promise.all(Object.values(browsers).map((b) => b.close())));

/** A new phone with the app on it, and one made-up store. */
async function start(t, on, provider, how = {}) {
  const [name, , ios] = on;
  const context = await browsers[name].newContext({
    offline: true,
    serviceWorkers: "block",
    viewport: { width: 390, height: 800 },
  });
  t.after(() => context.close());
  const site = Object.assign(store(provider), how);
  const app = await phone(t, { context, site, ios, only: provider });
  return { app, site, context, ios };
}

/** Whatever happens: no tick and no price while the store stands at another place than thriftto. */
function watched(run, place) {
  const wrong = new Set();
  const look = () => {
    const { app, site } = run;
    if (site.place?.pin === place.pin) return;
    if (app.ticked()) wrong.add(`a tick: ${app.row()}`);
    if (app.ui.hasPriceTile()) wrong.add("a price");
  };
  const timer = setInterval(look, 25);
  return () => {
    clearInterval(timer);
    assert.deepEqual([...wrong], [], "before the store has the place");
  };
}
function nothingForbidden({ app }) {
  assert.deepEqual(
    app.presses.filter(({ what }) => never.test(what)),
    [],
  );
  assert.deepEqual(app.strangers, [], "a request to a real address");
  assert.equal(app.crashed, undefined, "the app ended itself");
}

async function setPlace(run, place) {
  const { app, site } = run;
  const end = watched(run, place);
  await app.choose(place);
  await app.until(`the tick at ${place.pin}`, () => app.ticked(), 40_000);
  end();
  assert.equal(site.place?.pin, place.pin);
}
async function searchMilk(run, place) {
  const { app } = run;
  if (app.has(/^Close store list$/)) await app.press("Close store list");
  await app.type("Search groceries", "milk");
  await app.press("Compare prices");
  await app.until("a price", () => app.ui.hasPriceTile(), 30_000);
  await app.until(
    `₹${milkPrice[place.pin]}, the price at ${place.pin}`,
    () => app.has(new RegExp(`₹${milkPrice[place.pin]}(?!\\d)`)),
    5_000,
  );
}

const steps = {
  "1 place": (run) => setPlace(run, places.a),
  "2 change": (run) => setPlace(run, places.b),
  "3 search": (run) => searchMilk(run, places.b),
  async "4 basket"({ app, site }) {
    const name = STORES[site.provider].name;
    const milk = site.milk.source.slice(1);
    await app.press(new RegExp(`^Add ${milk}`));
    await app.press(new RegExp(`^Add 1 ${milk}`));
    await app.press(/^View cart/);
    await app.press(`Checkout on ${name}`);
    await app.press(/^Review on/);
    await app.until("the store's basket", () => site.basket.length, 30_000);
    await app.until("the store's own page", () => app.has(/^Close /), 20_000);
    assert.equal(site.basket.length, 1);
  },
};

for (const provider of PROVIDERS) {
  if (gaps[provider]?.all) {
    test(`${provider}`, {
      skip: `MISSING ${provider}/all steps: ${gaps[provider].all}`,
    });
    continue;
  }
  assert.ok(
    madeUp.includes(provider),
    `MISSING ${provider}: not in the list of gaps`,
  );
  for (const on of phones)
    test(`${provider}, ${on[0]}, guest`, async (t) => {
      const run = await start(t, on, provider);
      for (const [name, step] of Object.entries(steps))
        await t.test(name, async () => {
          const at = Date.now();
          await step(run);
          nothingForbidden(run);
          console.log(
            provider,
            on[0],
            name,
            Date.now() - at,
            "ms",
            run.site.pages.splice(0).length,
            "loads",
          );
        });
    });
}
