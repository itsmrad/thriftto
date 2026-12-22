// Run from the repository root with sh scripts/qc-perf.sh.
import assert from "node:assert/strict";
import { loadavg } from "node:os";
import { monitorEventLoopDelay } from "node:perf_hooks";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { createElement, useRef } from "react";
import { act } from "react-test-renderer";
import { page as mockPage } from "../../../scripts/mock-stores.mjs";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch } from "./journey.mjs";

const trials = 3;
const now = () => performance.now();
const mib = 1024 ** 2;

const expected = {
  blinkit: [31],
  zepto: [32],
  instamart: [37, 80],
  bigbasket: [83],
  "amazon-now": [32],
  "flipkart-minutes": [18, 26],
  jiomart: [29, 32, 38, 77],
};

async function replay(context, web, script, store) {
  const address = !!web.injectedJavaScript?.includes("thriftto-location-ready");
  const page = await context.newPage();
  const url = web.source.uri;
  const body = mockPage(new URL(url), store).replaceAll(
    "Example Park 500001",
    "Test City 560002",
  );
  await page.route(
    url,
    (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><body>${body}</body>`,
      }),
    { times: 1 },
  );
  if (web.injectedJavaScriptBeforeContentLoaded)
    await page.addInitScript(web.injectedJavaScriptBeforeContentLoaded);
  await page.goto(url);
  // Exercise both already-rendered pages and listings hydrated after injection.
  await page.evaluate((late) => {
    window.reply = new Promise((resolve) => {
      window.ReactNativeWebView = {
        postMessage: (data) => {
          if (!data.includes(":session:")) resolve(data);
        },
      };
    });
    window.polls = 0;
    const schedule = window.setTimeout;
    window.begin = () => {
      window.started = performance.now();
      if (late) {
        const nodes = Array.from(document.body.childNodes);
        document.body.replaceChildren();
        schedule(() => document.body.append(...nodes), 100);
      }
      window.setTimeout = (...args) => {
        window.polls++;
        return schedule(...args);
      };
    };
  }, !address && ["blinkit", "zepto", "bigbasket", "jiomart"].includes(store));
  await page.evaluate(`window.begin();${script}`);
  const data = await page.evaluate(() => window.reply);
  const sample = await page.evaluate(() => ({
    reader: performance.now() - window.started,
    polls: window.polls,
    heap: performance.memory.usedJSHeapSize,
  }));
  return { web, store, data, page, sample, address };
}

async function measure(t, browser, sync) {
  console.log("Load average", loadavg());
  const context = await browser.newContext({ serviceWorkers: "block" });
  t.after(() => context.close());
  await context.route("**/*", (route) => route.abort());
  const setup = {};
  const arrival = new Map();
  let lists = 0,
    rows = 0,
    renders = 0,
    items = [];
  const ui = await launch(t, sync, PROVIDERS, {
    list(products) {
      lists++;
      rows += products.length;
      items = products.flatMap((p) => p.packs.flatMap((pack) => pack.items));
      for (const item of items)
        if (!arrival.has(item.provider)) arrival.set(item.provider, now());
    },
    WebView(props) {
      const key = useRef({});
      renders++;
      return createElement("Web", { ...props, instance: key.current });
    },
  });
  if (sync) {
    await ui.send(ui.webs()[0], JSON.stringify({ lat: 12, lng: 77 }));
    await act(async () => {
      await sleep(500);
    });
  } else await ui.change("Search groceries", "milk");
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  t.after(() => loop.disable());
  let tile, withoutPlaceholder;
  const start = now();
  await ui.press(sync ? "Confirm location" : "Compare prices");
  const pages = new Map(),
    pending = new Map(),
    result = {};
  let peak = 0,
    rss = 0,
    loads = 0;
  do {
    const webs = ui.webs();
    peak = Math.max(peak, webs.length);
    for (const web of webs) {
      const url = new URL(web.source.uri);
      const store = PROVIDERS.find((id) => STORES[id].host === url.host);
      assert.ok(store);
      if (pages.get(web.instance)?.url === url.href) continue;
      loads++;
      assert.ok(!result[store] && !pending.has(store), `repeat load: ${store}`);
      const loaded = await ui.load(web);
      const script = web.injectedJavaScript?.includes("const context=")
        ? web.injectedJavaScript
        : loaded;
      if (sync && !setup[store]) setup[store] = { queue: now() - start };
      assert.ok(script, store);
      pages.set(web.instance, { url: url.href });
      pending.set(store, replay(context, web, script, store));
    }
    assert.ok(pending.size, "missing a scheduled store");
    const { web, store, data, page, sample, address } = await Promise.race(
      pending.values(),
    );
    pending.delete(store);
    pages.get(web.instance).page = page;
    const current = webs.find((w) => w.instance === web.instance);
    assert.ok(current, store);
    lists = rows = renders = 0;
    const before = now();
    await ui.send(current, data);
    const end = now();

    if (address) {
      assert.ok(data.endsWith(":synced"), store);
      setup[store].location = sample.reader;
      setup[store].synced = end - start;
    } else if (sync) {
      ui.label(new RegExp(`^${STORES[store].name}, Connected`));
      result[store] = {
        ...setup[store],
        verify: end - start - setup[store].synced,
        ready: end - start,
      };
    } else {
      if (ui.hasPriceTile()) {
        tile ??= end - start;
        if (!ui.labels().includes("Searching your stores"))
          withoutPlaceholder ??= end - start;
      }
      const offers = items.filter((item) => item.provider === store);
      assert.deepEqual(
        offers.map((i) => Number(i.priceInr)).sort((a, b) => a - b),
        expected[store],
        store,
      );
      result[store] = {
        first: arrival.get(store) - start,
        final: end - start,
        js: end - before,
        lists,
        rows,
        renders,
        reader: sample.reader,
        polls: sample.polls,
        heap: sample.heap / mib,
        prices: offers.length,
      };
    }
    rss = Math.max(rss, process.memoryUsage.rss() / mib);
    const mounted = new Set(ui.webs().map((w) => w.instance));
    for (const [key, entry] of pages) {
      if (!mounted.has(key)) {
        pages.delete(key);
        await entry.page.close();
      }
    }
  } while (Object.keys(result).length < PROVIDERS.length - Number(sync));
  if (sync) {
    assert.equal(loads, 12);
    assert.equal(ui.webs().length, 0);
    result.sync = {
      peak,
      loads,
      ready: Math.max(...Object.values(result).map((s) => s.ready)),
    };
    return result;
  }
  const samples = Object.values(result);
  assert.ok(tile && withoutPlaceholder, "missing rendered price");
  result.search = {
    tile,
    withoutPlaceholder,
    maxLoopInterval: loop.max / 1e6,
    first: Math.min(...samples.map((s) => s.first)),
    final: Math.max(...samples.map((s) => s.final)),
    peak,
    retained: ui.webs().length,
    loads,
    reloads: loads - PROVIDERS.length,
    rss,
  };
  return result;
}

test("offline journeys", { timeout: 180_000 }, async (t) => {
  const browser = await chromium.launch({
    args: ["--enable-precise-memory-info"],
  });
  t.after(() => browser.close());
  for (const sync of [true, false]) {
    const runs = [];
    for (let i = 0; i < trials; i++) {
      await t.test(
        `${sync ? "location" : "search"} trial ${i + 1}`,
        async (trial) => {
          runs.push(await measure(trial, browser, sync));
        },
      );
      assert.equal(runs.length, i + 1);
    }
    console.log("Median [min, max]. Times in ms, memory in MiB.");
    for (const name of Object.keys(runs[0])) {
      const fields = Object.keys(runs[0][name]);
      console.log(
        name,
        fields
          .map((field) => {
            const values = runs
              .map((run) => run[name][field])
              .sort((a, b) => a - b)
              .map((x) => +x.toFixed(2));
            return `${field}=${values[Math.floor(trials / 2)]} [${values[0]}, ${values.at(-1)}]`;
          })
          .join(" "),
      );
    }
  }
});
