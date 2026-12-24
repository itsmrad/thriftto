import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { type ComponentType, createElement } from "react";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";
import { ARM_MS, LIFT_MS } from "../rides/cover.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const ORIGIN = "http://127.0.0.1:9456";
const START = "https://m.uber.com/go/home";
const AFTER =
  "If you booked, your ride goes on at Uber. Follow and cancel it there.";
const FAILED = "Couldn't open Uber's page in this phone's browser.";
const ROW = /^Uber\./;
const YES = /^Yes, open/;

/**
 * A small screen that uses the row and the warning as Rides does. `on` turns those switches on,
 * `origin` makes it a test build. The browser is a stand-in, so no address here is ever loaded.
 */
async function bundle(on: string[], origin = "") {
  const result = await build({
    stdin: {
      contents: `
        import { createElement } from "react";
        import { SHEET_ANDROID, SHEET_IPHONE, useUberSheet } from "./own/Sheet.tsx";
        export const switches = [SHEET_IPHONE, SHEET_ANDROID];
        export function Screen({ trip, active }) {
          const sheet = useUberSheet(trip, active);
          return sheet.page ?? createElement("Rides", null, sheet.row);
        }`,
      resolveDir: fileURLToPath(new URL("../rides", import.meta.url)),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    define: {
      __DEV__: "true",
      "process.env.EXPO_PUBLIC_RIDES_MADE_UP": JSON.stringify(origin),
    },
    plugins: [
      {
        name: "phone",
        setup({ onResolve }) {
          onResolve(
            {
              filter:
                /^(react|react\/.*|react-native.*|expo-web-browser|\.\.\/\.\.\/ui)$/,
            },
            ({ path }) => ({ path, external: true }),
          );
        },
      },
    ],
  });
  let code = result.outputFiles[0]?.text ?? "";
  for (const name of on) {
    assert.ok(code.includes(`${name} = false`), name);
    code = code.replace(`${name} = false`, `${name} = true`);
  }
  return code;
}
const [onBuild, shippedBuild, testBuild, iphoneBuild, androidBuild] =
  await Promise.all([
    bundle(["SHEET_IPHONE", "SHEET_ANDROID"]),
    bundle([]),
    bundle(["SHEET_IPHONE", "SHEET_ANDROID"], ORIGIN),
    bundle(["SHEET_IPHONE"]),
    bundle(["SHEET_ANDROID"]),
  ]);

const place = (name: string) => ({
  name,
  area: "Old Quarter",
  city: "Exampur",
  state: "Example Pradesh",
  latitude: 22.01,
  longitude: 80.1,
});
const TRIP = { pickup: place("Lime Street"), drop: place("Fern Park") };

type Props = Record<string, unknown>;
type Opened = {
  url: string;
  options: Props;
  /** The phone answers the call: with a kind of end, or by failing. */
  answer: (type: string | Error) => Promise<void>;
};

function phone(t: TestContext, ios: boolean, code = onBuild) {
  t.mock.timers.enable({
    apis: ["setTimeout", "Date"],
    now: 1_800_000_000_000,
  });
  const states: ((state: string) => void)[] = [];
  const back: (() => boolean)[] = [];
  /** Every sheet that was ever asked for. */
  const opened: Opened[] = [];
  const phoneHas: { browser?: string; fails?: boolean } = {
    browser: "browser.one",
  };
  const listen =
    <T>(list: T[]) =>
    (_: string, listener: T) => {
      list.push(listener);
      return { remove: () => list.splice(list.indexOf(listener), 1) };
    };
  const modules: Props = {
    "react-native": {
      ...Object.fromEntries(
        ["ScrollView", "Text", "View"].map((name) => [name, name]),
      ),
      AppState: { addEventListener: listen(states) },
      BackHandler: { addEventListener: listen(back) },
      StyleSheet: { create: Object, hairlineWidth: 1 },
    },
    "expo-web-browser": {
      async getCustomTabsSupportingBrowsersAsync() {
        // An iPhone doesn't have this call.
        if (ios || phoneHas.fails) throw new Error("not on this phone");
        return { preferredBrowserPackage: phoneHas.browser };
      },
      openBrowserAsync: (url: string, options: Props) =>
        new Promise((resolve, reject) => {
          opened.push({
            url,
            options,
            answer: (type) =>
              act(async () =>
                type instanceof Error ? reject(type) : resolve({ type }),
              ),
          });
        }),
    },
    "../../ui": {
      Button: "Button",
      Icon: () => null,
      design: { ios },
      palette: {},
    },
  };
  const module = {
    exports: {} as { Screen: ComponentType<Props>; switches: boolean[] },
  };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (id: string) => modules[id] ?? require(id),
  );
  const { Screen, switches } = module.exports;
  let props: Props = { trip: TRIP, active: true };
  let tree: ReactTestRenderer | undefined;
  t.after(() => act(() => tree?.unmount()));
  const root = () => tree?.root as ReactTestInstance;
  const all = (type: string) =>
    root().findAll((node) => (node.type as unknown) === type);
  const button = (label: RegExp) =>
    all("Button").find(({ props }) => label.test(props.accessibilityLabel));
  const lines = (nodes = all("Text")) =>
    nodes.map(({ props }) => [props.children].flat(9).join(""));
  const self = {
    all,
    button,
    lines,
    opened,
    phoneHas,
    switches,
    async start() {
      await act(async () => {
        tree = create(createElement(Screen, props));
      });
    },
    async set(next: Props) {
      props = { ...props, ...next };
      await act(async () => tree?.update(createElement(Screen, props)));
    },
    wait: (ms: number) => act(async () => t.mock.timers.tick(ms)),
    /** A press as a finger does it: nothing happens on a button that is off or not there. */
    async press(label: RegExp, times = 1) {
      const found = button(label);
      if (!found || found.props.disabled) return false;
      await act(async () => {
        while (times--) found.props.onPress();
      });
      return true;
    },
    back: () =>
      act(async () => {
        assert.equal(back.at(-1)?.(), true, "Back is ours");
      }),
    app: (state: string) =>
      act(async () => {
        for (const listener of [...states]) listener(state);
      }),
    /** From the row through the warning until a sheet is asked for. */
    async open() {
      assert.ok(await self.press(ROW), "the row");
      await self.wait(ARM_MS);
      assert.ok(await self.press(YES), "the yes");
      await self.wait(LIFT_MS);
    },
  };
  return self;
}

test("each phone has its own switch, both are off, and then there is no row", async (t) => {
  for (const ios of [true, false])
    await t.test(ios ? "iPhone" : "Android", async (t) => {
      const shipped = phone(t, ios, shippedBuild);
      assert.deepEqual(shipped.switches, [false, false]);
      await shipped.start();
      assert.equal(shipped.all("Rides").length, 1);
      assert.equal(shipped.all("Button").length, 0);
    });
  for (const [ios, code, row] of [
    [true, iphoneBuild, 1],
    [true, androidBuild, 0],
    [false, androidBuild, 1],
    [false, iphoneBuild, 0],
  ] as const)
    await t.test(`${ios ? "iPhone" : "Android"}: ${row} row`, async (t) => {
      const app = phone(t, ios, code);
      await app.start();
      assert.equal(app.all("Button").length, row);
    });
});

test("the row has words where a fare would stand, and none without a trip", async (t) => {
  const app = phone(t, true);
  await app.start();
  assert.deepEqual(app.lines(), [
    "Uber",
    "Price on Uber's page, in your browser",
  ]);
  assert.doesNotMatch(
    app.button(ROW)?.props.accessibilityLabel,
    /[₹\d]|low|cheap|dear|high|compare/i,
  );
  await app.set({ trip: undefined });
  assert.equal(app.all("Button").length, 0);
});

test("the warning says what holds on this phone, with both addresses to copy", async (t) => {
  for (const ios of [true, false])
    await t.test(ios ? "iPhone" : "Android", async (t) => {
      const app = phone(t, ios);
      await app.start();
      await app.press(ROW);
      const scroll = app.all("ScrollView")[0] as ReactTestInstance;
      const inside = (type: string) =>
        scroll.findAll((node) => (node.type as unknown) === type);
      assert.deepEqual(app.lines(inside("Text")), [
        "This can call a real driver.",
        "Uber may send a request by itself after a countdown or a payment step.",
        "Uber's own price, fees and rules apply. To cancel, use its page.",
        ios
          ? "thriftto can't cover Uber's page. Close it before you put your phone away: a tap on it can request or cancel a ride."
          : "Uber's app may open instead.",
        "You may have to sign in again. Closing the page doesn't cancel a ride.",
        "Your trip isn't filled in there. Copy what you need first:",
        "Pickup: Lime Street, Old Quarter, Exampur",
        "Drop: Fern Park, Old Quarter, Exampur",
      ]);
      assert.deepEqual(
        app.lines(inside("Text").filter(({ props }) => props.selectable)),
        [
          "Pickup: Lime Street, Old Quarter, Exampur",
          "Drop: Fern Park, Old Quarter, Exampur",
        ],
      );
      // The two buttons don't scroll away with the words.
      assert.equal(inside("Button").length, 0);
      assert.ok(app.button(YES) && app.button(/^Not now/));
      // Which ways to pay work there isn't known.
      assert.doesNotMatch(
        app.lines().join(),
        /google|apple|\bpay\b|card|upi|cash/i,
      );
    });
});

test("no sheet without the warning, and none for a double tap", async (t) => {
  const app = phone(t, true);
  await app.start();
  await app.press(ROW, 2);
  assert.equal(await app.press(YES), false, "too soon");
  await app.wait(ARM_MS - 1);
  assert.equal(await app.press(YES), false, "still too soon");
  assert.equal(app.opened.length, 0);
  await app.wait(1);
  await app.press(YES, 2);
  await app.wait(LIFT_MS - 1);
  assert.equal(app.opened.length, 0, "the second half of the tap is over");
  await app.wait(1);
  assert.equal(app.opened.length, 1);
  assert.equal(app.opened[0]?.url, START);
  await app.wait(60_000);
  assert.equal(app.opened.length, 1);
});

test("whoever turns away before the sheet is there gets none later", async (t) => {
  const ways: Record<
    string,
    (app: ReturnType<typeof phone>) => Promise<unknown>
  > = {
    "Not now": (app) => app.press(/^Not now/),
    "the arrow": (app) => app.press(/^Back/),
    "Android's Back": (app) => app.back(),
    "another app": (app) => app.app("background"),
    "another tab": (app) => app.set({ active: false }),
  };
  for (const [name, turn] of Object.entries(ways))
    for (const confirmed of name === "Not now" ? [false] : [false, true])
      await t.test(
        `${name}${confirmed ? ", after the yes" : ""}`,
        async (t) => {
          const app = phone(t, false);
          await app.start();
          await app.press(ROW);
          await app.wait(ARM_MS);
          if (confirmed) await app.press(YES);
          await turn(app);
          assert.equal(app.all("Rides").length, 1, "back at the row");
          await app.set({ active: true });
          await app.app("active");
          await app.wait(60_000);
          assert.equal(app.opened.length, 0);
          assert.ok(!app.lines().includes(AFTER));
        },
      );
  await t.test("a question of the phone turns nobody away", async (t) => {
    const app = phone(t, true);
    await app.start();
    await app.press(ROW);
    await app.app("inactive");
    assert.ok(app.button(YES));
  });
});

test("iPhone: one sheet until the phone answers, then the row again", async (t) => {
  for (const [name, answer, line] of [
    ["closed", "cancel", AFTER],
    ["closed by the system", "dismiss", AFTER],
    ["not opened", "locked", FAILED],
    ["failed", new Error("no window"), FAILED],
  ] as const)
    await t.test(name, async (t) => {
      const app = phone(t, true);
      await app.start();
      await app.open();
      assert.equal(app.all("Rides").length, 1);
      assert.ok(app.lines().includes(AFTER), "said while the sheet is open");
      assert.equal(await app.press(ROW), false, "no second sheet on the first");
      // Leaving for the sign-in code and coming back neither ends nor opens anything.
      await app.app("background");
      await app.app("active");
      await app.wait(60_000);
      assert.equal(app.opened.length, 1);
      await app.opened[0]?.answer(answer);
      assert.deepEqual(app.lines().slice(2), [line]);
      await app.wait(60_000);
      assert.equal(app.opened.length, 1, "never again by itself");
      await app.open();
      assert.equal(app.opened.length, 2, "a new tap and a new warning");
    });
});

test("Android: the line stands as soon as it was opened, and nothing waits for a closing", async (t) => {
  const app = phone(t, false);
  await app.start();
  await app.open();
  assert.deepEqual(app.opened[0]?.options, { browserPackage: "browser.one" });
  assert.ok(!app.lines().includes(AFTER), "not opened yet");
  await app.opened[0]?.answer("opened");
  assert.deepEqual(app.lines().slice(2), [AFTER]);
  await app.app("background");
  await app.app("active");
  assert.deepEqual(app.lines().slice(2), [AFTER]);
  assert.equal(app.opened.length, 1);
  await app.open();
  assert.equal(app.opened.length, 2);
});

test("Android: without a browser for it nothing is opened, and one line says so", async (t) => {
  for (const has of [{ browser: undefined }, { browser: "" }, { fails: true }])
    await t.test(JSON.stringify(has), async (t) => {
      const app = phone(t, false);
      Object.assign(app.phoneHas, has);
      await app.start();
      await app.open();
      assert.equal(app.opened.length, 0);
      assert.deepEqual(app.lines().slice(2), [FAILED]);
      assert.ok(await app.press(ROW), "the row works again");
    });
});

test("a test build opens its own server only", async (t) => {
  for (const ios of [true, false])
    await t.test(ios ? "iPhone" : "Android", async (t) => {
      const app = phone(t, ios, testBuild);
      await app.start();
      await app.open();
      assert.equal(app.opened.length, 1);
      assert.equal(app.opened[0]?.url, `${ORIGIN}/own/uber`);
    });
});
