import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { webkit } from "playwright";
import {
  captureScript,
  cartScript,
  listingScript,
  locationScript,
} from "../apps/mobile/capture.bundle.ts";
import { PROVIDERS, STORES } from "../apps/mobile/capture.ts";
import { listings } from "../apps/mobile/listing.ts";
import { searchUrl } from "../apps/mobile/search.ts";
import { sane } from "./live-smoke.mjs";
import { mockServer } from "./mock-stores.mjs";

test("loopback pages run the store location and capture bundles in WebKit", async (t) => {
  const server = mockServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const store of PROVIDERS)
    await t.test(store, async () => {
      const page = await browser.newPage();
      let url =
        store === "amazon-now" ? STORES[store].start : searchUrl(store, "milk");
      await page.goto(`${origin}/store/${encodeURIComponent(url)}`);
      const run = async (code) => {
        await page.evaluate(`window.messages=[];window.ReactNativeWebView={postMessage:m=>messages.push(m)};
        ((location)=>{${code}\n})(new URL(${JSON.stringify(url)}))`);
        // The notes "place:", "choosing" and "waiting" go ahead of the result and are none.
        const result = await page.waitForFunction(
          () =>
            window.messages.find(
              (m) => !/:(?:place:.+|choosing|waiting)$/s.test(m),
            ),
          undefined,
          { timeout: 12000 },
        );
        return result.jsonValue();
      };
      const target = {
        url,
        provider: store,
        pin: "500001",
        locality: "Example Park",
        token: "integration",
        check: false,
      };
      assert.equal(
        await run(`const target=${JSON.stringify(target)};${locationScript}`),
        "thriftto-location:integration:synced",
      );
      const result = JSON.parse(
        await run(
          `const store=${JSON.stringify(store)};${store in listings ? listingScript : ""}\n${captureScript}`,
        ),
      );
      assert.equal(result.page, "ok");
      assert.ok(
        result.candidates.some((item) => Number(item.priceInr) > 0),
        JSON.stringify(result.diagnostic),
      );
      if (store === "blinkit" || store === "zepto") {
        const item = result.candidates[0];
        if (store === "blinkit") {
          url = item.productUrl;
          await page.goto(`${origin}/store/${encodeURIComponent(url)}`);
        }
        const job = {
          productId: item.productId,
          priceInr: item.priceInr,
          pack: item.pack,
          quantity: 1,
          ...(store === "zepto" && { label: item.label }),
        };
        const cart = JSON.parse(
          await run(
            `window.__thrifttoCart=${JSON.stringify(job)};${cartScript}`,
          ),
        );
        assert.equal(cart.status, "added", JSON.stringify(cart));
        assert.equal(cart.added, 1);
      }
      if (store === "instamart" || store === "blinkit") {
        const blocked = store === "instamart";
        url = searchUrl(store, blocked ? "refusal" : "login");
        await page.goto(`${origin}/store/${encodeURIComponent(url)}`);
        assert.equal(
          JSON.parse(await run(captureScript)).page,
          blocked ? "blocked" : "login",
        );
      }
      await page.close();
    });
});

test("live smoke requires an available milk price within range and below MRP", () => {
  for (const [price, mrp, inStock, ok] of [
    [32, 35, true, true],
    [0, 35, true, false],
    [2001, null, true, false],
    [40, 35, true, false],
    [32, 35, false, false],
  ]) {
    assert.equal(
      sane({ status: "found", offers: [{ price, mrp, inStock }] }),
      ok,
    );
  }
});
