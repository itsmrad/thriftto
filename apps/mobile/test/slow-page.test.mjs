import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
import { STORES } from "../capture.ts";
import { storeTimeout } from "../search.ts";
import { accountPages } from "../session.ts";
import { launch, withInstamart } from "./journey.mjs";
import { openStores, webOf } from "./store-pages.mjs";

/** A store page whose load never ends: seen at BigBasket, where one script of its own hung. */
const area = { pin: "122002", locality: "DLF Phase 1" };

/** The keys above the store's page: a new load gives it a new one. */
const mounts = (ui) => {
  const web = ui.hosts().find(({ type }) => type === "Web");
  const keys = [];
  for (let at = web._fiber; at; at = at.return) keys.push(at.key);
  return keys.join();
};

const start = (ui, provider, url = webOf(ui, provider).source.uri) =>
  act(async () => webOf(ui, provider).onLoadStart?.({ nativeEvent: { url } }));
const has = (ui, label) => ui.labels().includes(label);

for (const provider of [
  "bigbasket",
  "zepto",
  "blinkit",
  "jiomart",
  "amazon-now",
  "flipkart-minutes",
]) {
  const { name } = STORES[provider];
  const slow = `${name}’s page is taking too long. Tap Retry.`;
  const limit = 3 * storeTimeout(provider);
  /** The user opens the store, and its page starts without an end. */
  const open = async (t, more = {}) => {
    const ui = await launch(t, false, ["instamart"], undefined, {
      area,
      ...more,
    });
    await openStores(ui);
    await ui.press(new RegExp(`^${name}, (?!not connected)`));
    await start(ui, provider);
    return ui;
  };

  test(`${provider}: a page that never finishes loading says so and offers one new load per tap, never by itself`, async (t) => {
    const ui = await open(t);
    const first = mounts(ui);
    const uri = webOf(ui, provider).source.uri;
    await ui.tick(limit - 1000);
    assert.ok(!ui.text().includes(slow), "only slow so far");
    assert.equal(ui.label(`Done with ${name}`).disabled, true);
    await ui.tick(1000);
    assert.ok(ui.text().includes(slow), ui.text());
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    assert.equal(mounts(ui), first, "nothing loaded by itself");
    await ui.press(`Retry ${name}`);
    const second = mounts(ui);
    assert.notEqual(second, first, "the tap loads it again");
    assert.equal(webOf(ui, provider).source.uri, uri);
    assert.ok(!ui.text().includes(slow));
    assert.ok(!has(ui, `Retry ${name}`), "no second tap before the limit");
    assert.equal(ui.label(`Done with ${name}`).disabled, true);
    await start(ui, provider);
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    assert.equal(mounts(ui), second, "one load for one tap");
    assert.ok(ui.text().includes(slow), "the new load has the same limit");
    await ui.press(`Close ${name}`);
    if (!has(ui, "Close store list")) await openStores(ui);
    assert.ok(!ui.list().connected.includes(provider));
  });

  test(`${provider}: a page that finishes after its time limit is as usable as ever`, async (t) => {
    const ui = await open(t);
    const first = mounts(ui);
    await ui.tick(limit);
    assert.ok(ui.text().includes(slow));
    const web = webOf(ui, provider);
    await act(async () => web.onLoad({ nativeEvent: { url: web.source.uri } }));
    assert.ok(!ui.text().includes(slow));
    assert.ok(!has(ui, `Retry ${name}`));
    // The store has no place yet, so its page waits for the user, as after a quick load.
    const token = /"token":"([^"]+)"/.exec(ui.script(web.source.uri))[1];
    await ui.send(webOf(ui, provider), `thriftto-location:${token}:manual`);
    assert.ok(!ui.label(`Done with ${name}`).disabled);
    assert.equal(mounts(ui), first);
  });
}

for (const provider of Object.keys(accountPages)) {
  const { name } = STORES[provider];
  const slow = `${name}’s page is taking too long. Tap Retry.`;
  const limit = 3 * storeTimeout(provider);
  /** The user checks the sign-in of a store they said yes to. */
  const check = async (t) => {
    const ui = await launch(t, false, [provider], undefined, { area });
    await openStores(ui);
    const access = () => ui.saved.get("thriftto.storeAccess");
    const { connected } = ui.list();
    await ui.press(`Check sign-in on ${name}`);
    assert.equal(webOf(ui, provider).source.uri, accountPages[provider]);
    const before = access();
    return { ui, access, before, connected };
  };

  test(`${provider}: a sign-in check that stays white says so and offers one new load per tap, never by itself`, async (t) => {
    const { ui, access, before, connected } = await check(t);
    const row = () =>
      ui.labels().find((label) => label.startsWith(`${name}, `));
    const first = mounts(ui);
    await start(ui, provider);
    await ui.tick(limit - 1000);
    assert.ok(!ui.text().includes(slow), "only slow so far");
    await ui.tick(1000);
    assert.ok(ui.text().includes(slow), ui.text());
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    assert.equal(mounts(ui), first, "nothing loaded by itself");
    await ui.press("Retry");
    const second = mounts(ui);
    assert.notEqual(second, first, "the tap loads it again");
    assert.equal(webOf(ui, provider).source.uri, accountPages[provider]);
    assert.ok(!ui.text().includes(slow));
    assert.ok(!has(ui, "Retry"), "no second tap before the limit");
    await start(ui, provider);
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    assert.equal(mounts(ui), second, "one load for one tap");
    assert.ok(ui.text().includes(slow));
    assert.equal(access(), before, "nothing is saved about it");
    await ui.press(`Close ${name}`);
    if (!has(ui, "Close store list")) await openStores(ui);
    assert.deepEqual(ui.list().connected, connected);
    assert.doesNotMatch(row() ?? "", /signed (in|out)|sign.?in needed/i);
  });

  test(`${provider}: a sign-in page that has loaded has no time limit, not even where it changes its address`, async (t) => {
    const { ui } = await check(t);
    const first = mounts(ui);
    await start(ui, provider);
    await ui.tick(limit);
    assert.ok(ui.text().includes(slow));
    const web = webOf(ui, provider);
    const { uri } = web.source;
    await act(async () => web.onLoad({ nativeEvent: { url: uri } }));
    assert.ok(!ui.text().includes(slow), "it came after all");
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    // Android reports a start for a mere change of address, and no end.
    await start(ui, provider, `${uri}?step=2`);
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    assert.ok(!ui.text().includes(slow));
    assert.equal(mounts(ui), first);
  });
}

/** The store's search ended so, and the user opens its row. */
const after = (end) => async (ui, provider) => {
  await ui.search();
  const { hostname } = new URL(STORES[provider].start);
  await ui.capture(hostname.replace("www.", "").split(".")[0], [], end);
  await openStores(ui);
  await ui.press(new RegExp(`^${STORES[provider].name}, `));
};
const signIns = [
  [
    "flipkart-minutes",
    '"Sign in for saved addresses"',
    async (ui, provider) => {
      await openStores(ui);
      await ui.press(/^Flipkart Minutes, (?!not connected)/);
      const { uri } = webOf(ui, provider).source;
      const token = /"token":"([^"]+)"/.exec(
        await ui.load(webOf(ui, provider)),
      )[1];
      await ui.send(webOf(ui, provider), `thriftto-location:${token}:manual`);
      await ui.press("Sign in to Flipkart for your saved addresses, optional");
      assert.notEqual(webOf(ui, provider).source.uri, uri);
    },
    // Minutes is still to be set up.
    "instamart",
  ],
  ["flipkart-minutes", "the sign-in for prices", after("login")],
  ...Object.keys(STORES).map((provider) => [
    provider,
    "the store's own check",
    after("captcha"),
  ]),
];
for (const [provider, what, open, connected = provider] of signIns) {
  const { name } = STORES[provider];
  const slow = `${name}’s page is taking too long. Tap Retry.`;
  const limit = 3 * storeTimeout(provider);
  const begin = async (t) => {
    const ui = await launch(t, false, [connected], undefined, { area });
    await open(ui, provider);
    await start(ui, provider);
    return ui;
  };

  test(`${provider}: ${what} that never finishes loading says so and offers one new load per tap, never by itself`, async (t) => {
    if (provider === "instamart") withInstamart(t);
    const ui = await begin(t);
    const access = () => ui.saved.get("thriftto.storeAccess");
    const before = access();
    const first = mounts(ui);
    const { uri } = webOf(ui, provider).source;
    await ui.tick(limit - 1000);
    assert.ok(!ui.text().includes(slow), "only slow so far");
    await ui.tick(1000);
    assert.ok(ui.text().includes(slow), ui.text());
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    assert.equal(mounts(ui), first, "nothing loaded by itself");
    await ui.press(`Retry ${name}`);
    const second = mounts(ui);
    assert.notEqual(second, first, "the tap loads it again");
    assert.equal(webOf(ui, provider).source.uri, uri);
    assert.ok(!ui.text().includes(slow));
    assert.ok(!has(ui, `Retry ${name}`), "no second tap before the limit");
    await start(ui, provider);
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    assert.equal(mounts(ui), second, "one load for one tap");
    assert.ok(ui.text().includes(slow));
    assert.equal(access(), before, "nothing is saved about it");
  });

  test(`${provider}: ${what} has no time limit once it has loaded, not even where it changes its address`, async (t) => {
    if (provider === "instamart") withInstamart(t);
    const ui = await begin(t);
    const first = mounts(ui);
    await ui.tick(limit);
    assert.ok(ui.text().includes(slow));
    const web = webOf(ui, provider);
    const { uri } = web.source;
    await act(async () => web.onLoad({ nativeEvent: { url: uri } }));
    assert.ok(!ui.text().includes(slow), "it came after all");
    assert.ok(!ui.label(`Done with ${name}`).disabled);
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    const next = new URL(uri);
    next.searchParams.set("step", "2");
    await start(ui, provider, next.href);
    for (let i = 0; i < 5; i++) await ui.tick(limit);
    assert.ok(!ui.text().includes(slow));
    assert.equal(mounts(ui), first);
  });

  test(`${provider}: ${what} leaves no time limit behind when it is closed and another store is opened`, async (t) => {
    if (provider === "instamart") withInstamart(t);
    const ui = await begin(t);
    await ui.tick(limit - 1000);
    await ui.press(`Close ${name}`);
    if (!has(ui, "Close store list")) await openStores(ui);
    const other = provider === "bigbasket" ? "jiomart" : "bigbasket";
    await ui.press(new RegExp(`^${STORES[other].name}, (?!not connected)`));
    await start(ui, other);
    await ui.tick(3 * storeTimeout(other) - 1000);
    assert.doesNotMatch(ui.text(), /is taking too long/);
    await ui.tick(1000);
    assert.match(
      ui.text(),
      new RegExp(`${STORES[other].name}’s page is taking too long`),
    );
  });
}
