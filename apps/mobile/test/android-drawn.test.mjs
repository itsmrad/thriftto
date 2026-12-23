import assert from "node:assert/strict";
import test from "node:test";
import { phone, stores, sync } from "./android-web.mjs";

for (const ios of [true, false])
  for (const [store, part] of stores) {
    const name = `${ios ? "iPhone" : "Android"}, ${store}`;
    test(`${name}: the search page is read once it is drawn, though a picture still loads`, async (t) => {
      const { ui, open, scripts } = await phone(t, [store], { ios });
      await ui.search();
      const page = await open(part);
      await ui.tick(2_000);
      await page.drawn();
      await ui.tick(10_000);
      assert.ok(scripts.some((code) => code.includes("const context=")));
    });
    test(`${name}: the place page is read once it is drawn, though a picture still loads`, async (t) => {
      const { ui, open, scripts, until } = await phone(t, [], { ios });
      await sync(ui);
      await until(part);
      const page = await open(part);
      await ui.tick(2_000);
      await page.drawn();
      await ui.tick(10_000);
      assert.ok(scripts.some((code) => code.includes("const target=")));
    });
  }

const reads = (scripts) =>
  scripts.filter((code) => /const (?:context|target)=/.test(code)).length;
for (const [store, part] of stores) {
  const kinds = [
    ["search", [store], (ui) => ui.search()],
    ["place", [], sync],
  ];
  for (const [kind, connected, begin] of kinds) {
    const opened = async (t) => {
      const it = await phone(t, connected);
      await begin(it.ui);
      await it.until(part);
      return it;
    };
    test(`Android, ${store}: the ${kind} page is read once, not again at the end of its load`, async (t) => {
      const { open, scripts, web } = await opened(t);
      const { uri } = web(part).source;
      const page = await open(part);
      assert.equal(reads(scripts), 0, "read before it was drawn");
      await page.drawn();
      assert.equal(reads(scripts), 1);
      // Its own address written once more: Android tells that as a start.
      await page.push(uri);
      await page.loaded();
      assert.equal(reads(scripts), 1);
      assert.equal(web(part).source.uri, uri, "loaded again");
    });
    for (const url of [`https://www.${part}/login`, "https://other.example/"])
      test(`Android, ${store}: at ${url} nothing is read for the ${kind}`, async (t) => {
        const { open, scripts } = await opened(t);
        const page = await open(part, url);
        await page.drawn();
        assert.equal(reads(scripts), 0);
      });
  }
}
