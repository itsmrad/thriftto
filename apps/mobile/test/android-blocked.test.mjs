import assert from "node:assert/strict";
import test from "node:test";
import { phone, sync, targetOf } from "./android-web.mjs";

for (const ios of [true, false])
  test(`${ios ? "iPhone" : "Android"}: Amazon Now sends a guest to its sign-in, and the set-up goes on at amazon.in`, async (t) => {
    const { ui, web, open, go, until, scripts } = await phone(t, [], { ios });
    await sync(ui);
    await until("amazon.in");
    const signIn = "https://www.amazon.in/ap/signin?x=1";
    assert.equal(await go("amazon.in", signIn), false);
    assert.equal(web("amazon.in")?.source.uri, "https://www.amazon.in/");
    const page = await open("amazon.in");
    await page.drawn();
    await page.loaded();
    assert.equal(targetOf(scripts).provider, "amazon-now");
  });
