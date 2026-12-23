import assert from "node:assert/strict";
import test from "node:test";
import { phone, stores, sync } from "./android-web.mjs";

const advert = "data:text/html,<p>advert</p>";
const app = "intent://open#Intent;scheme=shop;end";
for (const ios of [true, false])
  for (const [store, part] of stores)
    for (const url of [app, advert]) {
      const name = `${ios ? "iPhone" : "Android"}, ${store}: a frame for "${url.split(":")[0]}:"`;
      test(`${name} leaves the search alone`, async (t) => {
        const { ui, web, open, frame } = await phone(t, [store], { ios });
        await ui.search();
        await open(part);
        await frame(part, url);
        assert.ok(web(part), "the search ended");
      });
      test(`${name} leaves the place step alone`, async (t) => {
        const { ui, web, open, frame, until } = await phone(t, [], { ios });
        await sync(ui);
        await until(part);
        const { uri } = web(part).source;
        const page = await open(part);
        await page.drawn();
        await page.loaded();
        await frame(part, url);
        assert.equal(web(part)?.source.uri, uri, "the set-up ended");
      });
    }

for (const [store, part] of stores) {
  const home = `https://www.${part}`;
  const away = ["https://other.example/", `${home}/login`];
  test(`Android, ${store}: the page itself asking for the store's app leaves the search alone`, async (t) => {
    const search = await phone(t, [store]);
    await search.ui.search();
    await search.open(part);
    assert.equal(await search.go(part, app), false);
    assert.ok(search.web(part), "the search ended");
  });
  test(`Android, ${store}: the page itself asking for the store's app leaves the place step alone`, async (t) => {
    const { ui, web, open, go, until } = await phone(t, []);
    await sync(ui);
    await until(part);
    const { uri } = web(part).source;
    await open(part);
    assert.equal(await go(part, app), false);
    assert.equal(web(part)?.source.uri, uri, "the set-up ended");
  });
  for (const url of away) {
    test(`Android, ${store}: a page leaving for ${url} still ends the search`, async (t) => {
      const { ui, web, open, go } = await phone(t, [store]);
      await ui.search();
      await open(part);
      assert.equal(await go(part, url), false);
      assert.equal(web(part), undefined);
    });
    test(`Android, ${store}: a page leaving for ${url} still ends the place step`, async (t) => {
      const { ui, web, open, go, until } = await phone(t, []);
      await sync(ui);
      await until(part);
      const { uri } = web(part).source;
      await open(part);
      assert.equal(await go(part, url), false);
      assert.notEqual(web(part)?.source.uri, uri);
    });
  }
}
