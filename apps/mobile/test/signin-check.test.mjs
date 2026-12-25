import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { act } from "react-test-renderer";
import { STORES } from "../capture.ts";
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
  let current = 0;
  let at = accountPages[provider];
  let here;
  /** The app's newest script begins in the page that is open. */
  const run = () => {
    const mine = current;
    const window = {
      ReactNativeWebView: { postMessage: (data) => posted.push(data) },
    };
    runInNewContext(ui.script(accountPages[provider]), {
      window,
      top: window,
      document,
      location: here,
      setTimeout: (run, ms) => {
        looks++;
        // The page takes its timers with it.
        return setTimeout(() => mine === current && run(), ms);
      },
    });
  };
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
    /**
     * A page has loaded in place of the one before. False: the app put no script into it.
     * `early`: iOS tells the new address before the load is allowed, so not yet as loading.
     */
    async load(url = accountPages[provider], early = false) {
      const event = { nativeEvent: { url } };
      current++;
      at = url;
      here = new URL(url);
      // A phone reports the start and the end of a load one after the other.
      await act(async () => {
        web().onLoadStart(event);
        web().onNavigationStateChange({ url, loading: !early });
      });
      const before = ui.script(accountPages[provider]);
      await act(async () => web().onLoad(event));
      await act(async () =>
        web().onNavigationStateChange({ url, loading: false }),
      );
      if (ui.script(accountPages[provider]) === before) return false;
      run();
      await this.wait(0);
      return true;
    },
    /** The page changes its address without a load. iOS reports a finished load all the same. */
    async move(url, ios) {
      const before = ui.script(accountPages[provider]);
      at = here.href = url;
      if (ios) await act(async () => web().onLoad({ nativeEvent: { url } }));
      await act(async () =>
        web().onNavigationStateChange({ url, loading: false }),
      );
      if (ui.script(accountPages[provider]) !== before) run();
      await this.wait(0);
    },
    /** In small steps, so that each answer arrives when it is given. */
    async wait(seconds) {
      const deliver = async () => {
        while (posted.length) {
          const data = posted.shift();
          if (web())
            await act(async () =>
              web().onMessage({ nativeEvent: { url: at, data } }),
            );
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
const checks = Object.keys(accountPages);

for (const provider of checks) {
  const { name } = STORES[provider];
  const words =
    provider === "flipkart-minutes" ? Object.keys(signedIn) : ["Log out"];
  for (const word of words)
    test(`${name}: an account page that takes 30 s to load says Signed in by "${word}", and nothing before`, async (t) => {
      const page = await check(t, provider);
      const loads = page.ui.loads.length;
      const quiet = page.ui.text();
      for (let i = 0; i < 30; i++) {
        await page.wait(1);
        assert.equal(page.ui.text(), quiet, `after ${i + 1} s`);
      }
      page.show(nobody + signedIn[word]);
      await page.load();
      assert.match(page.ui.text(), /Signed in/);
      assert.equal(page.ui.loads.length, loads, "no second load");
    });

  test(`${name}: "Log out" that is drawn 80 s after the load still says Signed in`, async (t) => {
    const page = await check(t, provider);
    page.show(nobody);
    await page.load();
    await page.wait(80);
    assert.doesNotMatch(page.ui.text(), /Signed in|Guest/);
    page.show(nobody + signedIn["Log out"]);
    await page.wait(2);
    assert.match(page.ui.text(), /Signed in/);
  });

  test(`${name}: a loaded page without a sign-in control says nothing, and the look ends after 90 s`, async (t) => {
    const page = await check(t, provider);
    const quiet = page.ui.text();
    const loads = page.ui.loads.length;
    page.show("<p>Help</p><a>Saved Addresses</a>");
    await page.load();
    await page.wait(95);
    assert.equal(page.ui.text(), quiet);
    assert.equal(page.ui.loads.length, loads, "no second load");
    const looks = page.looks();
    assert.ok(looks > 0);
    await page.wait(60);
    assert.equal(page.looks(), looks, "it still looks");
  });

  test(`${name}: after a page without an answer the store's next page is read once, and never its sign-in form or another site`, async (t) => {
    const page = await check(t, provider);
    const { origin } = new URL(accountPages[provider]);
    const loads = page.ui.loads.length;
    const quiet = page.ui.text();
    page.show(nobody);
    assert.ok(await page.load(), "its account page");
    await page.wait(5);
    assert.ok(!(await page.load("https://elsewhere.example/")), "another site");
    const form = provider === "amazon-now" ? "/ap/signin" : "/login";
    assert.ok(!(await page.load(origin + form)), "its sign-in form");
    assert.equal(page.ui.text(), quiet);
    assert.ok(await page.load(`${origin}/next`), "the next page");
    // What each store shows on its other pages is read in session.test.ts.
    const { token } = JSON.parse(
      /const target=(.*?);/.exec(page.ui.script(accountPages[provider]))[1],
    );
    page.posted.push(`thriftto-location:${token}:session:signed-in`);
    await page.wait(0);
    assert.match(page.ui.text(), /Signed in/);
    page.show(nobody);
    assert.ok(!(await page.load(`${origin}/later`)), "a page after that");
    assert.ok(await page.load(), "its account page again");
    assert.equal(page.ui.loads.length, loads, "no load of its own");
  });

  for (const [ios, back] of [
    [true, false],
    [true, true],
    [false, false],
    [false, true],
  ])
    test(`${name}: after signing out on ${ios ? "iOS" : "Android"} the page that is still drawn${back ? ", back at the account's address," : ""} never says Signed in again`, async (t) => {
      const page = await check(t, provider);
      const { origin } = new URL(accountPages[provider]);
      page.show("<button>Log out</button>");
      await page.load();
      assert.match(page.ui.text(), /Signed in/);
      await page.move(`${origin}/bye`, ios);
      if (back) await page.move(accountPages[provider], ios);
      for (let i = 0; i < 20; i++) {
        assert.doesNotMatch(page.ui.text(), /Signed in/, `${i / 5} s`);
        if (i === 7) page.show(nobody);
        await page.wait(0.2);
      }
      await page.ui.press(`Close ${name}`);
      const row = page.ui.label(
        new RegExp(
          `^${name}, ${["zepto", "blinkit", "amazon-now", "flipkart-minutes"].includes(provider) ? "Check your area" : "Connected"}`,
        ),
      );
      assert.equal(row.accessibilityValue.text, "Sign-in status unknown");
    });

  test(`${name}: an ordinary link that iOS tells early is read after its load, and a change after the # isn't another page`, async (t) => {
    const page = await check(t, provider);
    const { origin } = new URL(accountPages[provider]);
    page.show(nobody);
    await page.load();
    await page.move(`${accountPages[provider]}#top`, true);
    assert.ok(await page.load(`${origin}/next`, true));
  });
}

test("a page that never loads says so once its time is up, one that loads itself again and again says nothing, and neither is loaded again", async (t) => {
  for (const again of [false, true])
    await t.test(again ? "again and again" : "never", async (t) => {
      const page = await check(t, "blinkit");
      const loads = page.ui.loads.length;
      const quiet = page.ui.text();
      page.show(nobody);
      for (let i = 0; i < 100; i++) {
        if (again && i % 10 === 0) await page.load();
        await page.wait(1);
        if (again || i + 1 < 90)
          assert.equal(page.ui.text(), quiet, `after ${i + 1} s`);
        else assert.match(page.ui.text(), /Blinkit’s page is taking too long/);
      }
      assert.equal(page.ui.loads.length, loads, "no second load");
    });
});

test("an account page that couldn't be loaded says so at once, with a way to try again", async (t) => {
  const { ui } = await check(t, "blinkit");
  const loads = ui.loads.length;
  await act(async () => ui.webs()[0].onError({ nativeEvent: {} }));
  assert.match(ui.text(), /Couldn’t load the store/);
  await ui.press("Retry");
  assert.equal(ui.loads.length, loads + 1);
  assert.doesNotMatch(ui.text(), /Couldn’t load the store/);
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
