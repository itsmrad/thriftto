import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type TestContext, test } from "node:test";
import { transformSync } from "esbuild";

const { code } = transformSync(
  readFileSync(new URL("../instamart-sheet.ts", import.meta.url), "utf8"),
  { loader: "ts", format: "cjs" },
);
const URL_OF_BUTTON = "https://www.swiggy.com/instamart";

type Answer = { type: string } | Error;
/** A phone of its own, on which the user taps the button. No address is ever loaded. */
function phone(
  t: TestContext,
  OS: "ios" | "android",
  browsers: () => Promise<{ preferredBrowserPackage?: string }> = async () => ({
    preferredBrowserPackage: "browser.one",
  }),
  hasPackage = true,
) {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  /** Every sheet asked for, as the arguments of its call. */
  const sheets: unknown[][] = [];
  const answers: ((answer: Answer) => void)[] = [];
  const outside = t.mock.fn();
  const fatal = t.mock.fn();
  const module = { exports: {} as typeof import("../instamart-sheet.ts") };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (id: string) => {
      if (id === "react-native") return { Platform: { OS } };
      if (id === "expo")
        return { requireOptionalNativeModule: () => (hasPackage ? {} : null) };
      // Metro doesn't throw: it ends the app and hands over nothing.
      if (!hasPackage) return void fatal();
      return {
        getCustomTabsSupportingBrowsersAsync: browsers,
        openBrowserAsync: (...call: unknown[]) =>
          new Promise((resolve, reject) => {
            sheets.push(call);
            answers.push((answer) =>
              answer instanceof Error ? reject(answer) : resolve(answer),
            );
          }),
      };
    },
  );
  const settle = () => new Promise((done) => setImmediate(done));
  return {
    sheets,
    /** How often the app was ended. */
    fatal: () => fatal.mock.callCount(),
    /** How often the button did what it did before there was a sheet. */
    outside: () => outside.mock.callCount(),
    wait: (ms: number) => t.mock.timers.tick(ms),
    async tap() {
      void module.exports.openSheet(URL_OF_BUTTON, outside);
      await settle();
    },
    async answer(answer: Answer) {
      answers.at(-1)?.(answer);
      await settle();
    },
  };
}
const SHEET = {
  // Nothing of ours goes with the address.
  ios: [URL_OF_BUTTON],
  // No `createTask: false`: Android would close that sheet when the user comes back by thriftto's icon.
  android: [URL_OF_BUTTON, { browserPackage: "browser.one" }],
};
const CLOSED = { ios: { type: "cancel" }, android: { type: "opened" } };

for (const OS of ["ios", "android"] as const) {
  test(`${OS}: a tap opens one sheet with the plain address, a double tap no second`, async (t) => {
    const app = phone(t, OS);
    await app.tap();
    await app.tap();
    assert.deepEqual(app.sheets, [SHEET[OS]]);
    await app.answer(CLOSED[OS]);
    // Android has answered by now, and its sheet is still on its way.
    app.wait(999);
    await app.tap();
    assert.equal(app.sheets.length, 1);
    app.wait(1);
    await app.tap();
    assert.deepEqual(app.sheets, [SHEET[OS], SHEET[OS]]);
    assert.equal(app.outside(), 0);
  });

  test(`${OS}: a sheet that fails goes the old way once, and the next tap tries again`, async (t) => {
    const app = phone(t, OS);
    await app.tap();
    await app.answer(new Error("no window"));
    assert.equal(app.outside(), 1);
    app.wait(1000);
    await app.tap();
    assert.equal(app.sheets.length, 2);
    assert.equal(app.outside(), 1);
  });

  test(`${OS}: without any answer the next tap goes the old way, never to a second sheet`, async (t) => {
    const app = phone(t, OS);
    await app.tap();
    app.wait(60_000);
    assert.equal(app.outside(), 0, "nothing by itself");
    await app.tap();
    await app.tap();
    assert.equal(app.outside(), 1);
    assert.equal(app.sheets.length, 1);
    // Its late answer asks nothing once more, and the button isn't stuck.
    await app.answer(new Error("late"));
    assert.equal(app.outside(), 1);
    app.wait(1000);
    await app.tap();
    assert.equal(app.sheets.length, 2);
  });
}

test("an app built without the package starts, and the button goes the old way", async (t) => {
  for (const OS of ["ios", "android"] as const)
    await t.test(OS, async (t) => {
      const app = phone(t, OS, undefined, false);
      await app.tap();
      assert.equal(app.outside(), 1);
      app.wait(1000);
      await app.tap();
      assert.equal(app.outside(), 2);
      assert.equal(app.fatal(), 0);
    });
});

test("ios: a sheet the phone didn't open goes the old way", async (t) => {
  const app = phone(t, "ios");
  await app.tap();
  await app.answer({ type: "locked" });
  assert.equal(app.outside(), 1);
});

test("android: without a browser that has sheets it goes the old way", async (t) => {
  const app = phone(t, "android", async () => ({}));
  await app.tap();
  assert.equal(app.sheets.length, 0);
  assert.equal(app.outside(), 1);
});

test("android: a browser found too late opens no sheet over the question", async (t) => {
  let found: (of: { preferredBrowserPackage: string }) => void = () => {};
  const app = phone(
    t,
    "android",
    () =>
      new Promise((resolve) => {
        found = resolve;
      }),
  );
  await app.tap();
  app.wait(1000);
  await app.tap();
  assert.equal(app.outside(), 1);
  found({ preferredBrowserPackage: "browser.one" });
  await new Promise((done) => setImmediate(done));
  assert.equal(app.sheets.length, 0);
  assert.equal(app.outside(), 1);
});

test("a phone whose clock was set back doesn't leave the button dead", async (t) => {
  const app = phone(t, "ios");
  await app.tap();
  await app.answer(CLOSED.ios);
  t.mock.timers.setTime(1_700_000_000_000);
  await app.tap();
  assert.equal(app.sheets.length, 2);
});
