import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { STORES } from "../dist/shop.js";
import { pageAnswerSchema, SOURCES } from "../dist/source.js";

const onSite = (site: string) =>
  Object.entries(SOURCES)
    .filter(([, source]) => source.site === site)
    .map(([id]) => id);

test("every store is a source, and only known pairs share a site", () => {
  for (const store of STORES) assert.ok(SOURCES[store], store);
  assert.deepEqual(onSite("amazon"), ["amazon-now", "amazon"]);
  assert.deepEqual(onSite("flipkart"), ["flipkart-minutes", "flipkart"]);
  assert.deepEqual(onSite("swiggy"), ["instamart", "swiggy"]);
  const shared = new Set(["amazon", "flipkart", "swiggy"]);
  for (const { site } of Object.values(SOURCES))
    if (!shared.has(site)) assert.equal(onSite(site).length, 1, site);
});

test("a page can say only what the contract allows", () => {
  const answer = pageAnswerSchema(z.strictObject({ paise: z.int() }));
  for (const good of [
    { state: "ok", data: { paise: 100 } },
    { state: "empty" },
    { state: "needs-user", why: "sign-in" },
    { state: "blocked" },
    { state: "changed", code: "no-cards" },
    { state: "closed", opensAt: null },
    { state: "closed", opensAt: "7 am" },
  ])
    assert.equal(answer.safeParse(good).success, true, good.state);
  for (const bad of [
    { state: "ok" },
    { state: "ok", data: { paise: "100" } },
    { state: "ok", data: { paise: 100 }, at: "2026-12-22T10:00:00.000Z" },
    { state: "empty", data: { paise: 100 } },
    { state: "needs-user", why: "password" },
    { state: "blocked", retryAt: "2026-12-22T10:00:00.000Z" },
    { state: "changed", code: "Deliver to 12 Example Street" },
    { state: "closed", opensAt: "7\u202e am" },
    { state: "closed", opensAt: "7 am\n" },
    { state: "timeout" },
    null,
  ])
    assert.equal(answer.safeParse(bad).success, false, JSON.stringify(bad));
});
