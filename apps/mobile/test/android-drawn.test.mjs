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
