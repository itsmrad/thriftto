import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { act } from "react-test-renderer";
import { STORES } from "../capture.ts";
import { storeTimeout } from "../search.ts";
import { accountPages } from "../session.ts";
import { launch } from "./journey.mjs";

/** Flipkart's page can also say it by its two entries of a user's own. */
const signedIn = {
  "Log out": '<div class="row"><svg></svg><span>Log out</span></div>',
  "Edit Profile and Saved Addresses":
    "<div>Edit Profile</div><a>Saved Addresses</a>",
};
/** Things on an account page that say nothing about who is there. */
const nobody =
  '<header><a href="/account" aria-label="Profile"></a></header><p>Help</p>';

/** The app at "Check sign-in", and a made-up account page that runs the app's own script. */
async function check(t, provider) {
  const ui = await launch(t, false, [provider]);
  const { name } = STORES[provider];
  await ui.press(/^Connect your stores/);
  await ui.press(`Check sign-in on ${name}`);
  const { document } = parseHTML("<html><body></body></html>");
  Object.defineProperty(document.body, "innerText", {
    get: () => document.body.textContent,
  });
  const web = () =>
    ui.webs().find((w) => w.source.uri === accountPages[provider]);
  const posted = [];
  let looks = 0;
  return {
    ui,
    posted,
    looks: () => looks,
    show(html) {
      document.body.innerHTML = html;
      for (const el of document.querySelectorAll("*"))
        Object.assign(el, {
          getBoundingClientRect: () => ({ width: 20, height: 20 }),
        });
    },
    /** The page has loaded: the app puts its script into it. */
    async load() {
      // A phone reports the start and the end of a load one after the other.
      await act(async () =>
        web().onLoadStart({ nativeEvent: { url: web().source.uri } }),
      );
      const script = await ui.load(web());
      const window = {
        ReactNativeWebView: { postMessage: (data) => posted.push(data) },
      };
      runInNewContext(script, {
        window,
        top: window,
        document,
        location: new URL(accountPages[provider]),
        setTimeout: (run, ms) => {
          looks++;
          return setTimeout(run, ms);
        },
      });
      await this.wait(0);
    },
    /** In small steps, so that each answer arrives when it is given. */
    async wait(seconds) {
      const deliver = async () => {
        while (posted.length) {
          const data = posted.shift();
          if (web()) await ui.send(web(), data);
        }
      };
      await deliver();
      for (let i = 0; i < seconds * 5; i++) {
        await ui.tick(200);
        await deliver();
      }
    },
  };
}
const unsure = /Couldn’t tell if you’re signed in/;
const checks = Object.keys(accountPages);

for (const provider of checks) {
  const { name } = STORES[provider];
  const words =
    provider === "flipkart-minutes" ? Object.keys(signedIn) : ["Log out"];
  for (const word of words)
    test(`${name}: an account page that takes 30 s to load says Signed in by "${word}", and never that it couldn't tell`, async (t) => {
      const page = await check(t, provider);
      const loads = page.ui.loads.length;
      for (let i = 0; i < 30; i++) {
        await page.wait(1);
        assert.doesNotMatch(page.ui.text(), unsure, `after ${i + 1} s`);
      }
      page.show(nobody + signedIn[word]);
      await page.load();
      assert.match(page.ui.text(), /Signed in/);
      assert.doesNotMatch(page.ui.text(), unsure);
      assert.equal(page.ui.loads.length, loads, "no second load");
    });

  test(`${name}: "Log out" that is drawn 30 s after the load still says Signed in`, async (t) => {
    const page = await check(t, provider);
    page.show(nobody);
    await page.load();
    await page.wait(30);
    assert.doesNotMatch(page.ui.text(), /Signed in|Guest/);
    page.show(nobody + signedIn["Log out"]);
    await page.wait(2);
    assert.match(page.ui.text(), /Signed in/);
    assert.doesNotMatch(page.ui.text(), unsure);
  });

  test(`${name}: a loaded page without a sign-in control proves nothing, and the look ends`, async (t) => {
    const page = await check(t, provider);
    page.show("<p>Help</p><a>Saved Addresses</a>");
    await page.load();
    await page.wait(storeTimeout(provider) / 1000 - 1);
    assert.doesNotMatch(page.ui.text(), unsure);
    await page.wait(6);
    assert.match(page.ui.text(), unsure);
    await page.wait(100);
    assert.match(page.ui.text(), unsure);
    assert.doesNotMatch(page.ui.text(), /Signed in|Guest/);
    const looks = page.looks();
    await page.wait(60);
    assert.equal(page.looks(), looks, "it still looks");
  });
}

test("a page that never loads, or loads itself again and again, ends after 90 s", async (t) => {
  for (const again of [false, true])
    await t.test(again ? "again and again" : "never", async (t) => {
      const page = await check(t, "blinkit");
      const loads = page.ui.loads.length;
      page.show(nobody);
      for (let i = 0; i < 89; i++) {
        if (again && i % 10 === 0) await page.load();
        await page.wait(1);
        assert.doesNotMatch(page.ui.text(), unsure, `after ${i + 1} s`);
      }
      await page.wait(1);
      assert.match(page.ui.text(), unsure);
      assert.equal(page.ui.loads.length, loads, "no second load");
    });
});

test("an account page that couldn't be loaded says so at once, with a way to try again", async (t) => {
  const { ui } = await check(t, "blinkit");
  await act(async () => ui.webs()[0].onError({ nativeEvent: {} }));
  ui.label("Try again");
});

test("the script tells the app only what is new", async (t) => {
  const page = await check(t, "blinkit");
  page.show(nobody);
  const told = [];
  const { push } = page.posted;
  page.posted.push = function (data) {
    if (data.includes(":session:")) told.push(data.split(":").at(-1));
    return push.call(this, data);
  };
  await page.load();
  await page.wait(20);
  page.show(signedIn["Log out"]);
  await page.wait(20);
  assert.deepEqual(told, ["unclear", "signed-in"]);
});
