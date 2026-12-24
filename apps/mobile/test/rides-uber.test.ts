import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { type ComponentType, createElement, useState } from "react";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";
import { companies, screenWords } from "../rides/companies.ts";
import { ARM_MS, LIFT_MS } from "../rides/cover.ts";
import { uberOwn, uberStart } from "../rides/uber/addresses.ts";
import { madeUpUber, OUTSIDE } from "../rides/uber/made-up/server.mjs";
import { UBER_ROW_ON } from "../rides/uber/switch.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const ORIGIN = "http://127.0.0.1:9456";
const WARNING =
  "A tap on Uber's page can call a real driver, and Uber may send a request by itself after a countdown or a payment step.";
const RULES =
  "Uber's own price, fees and rules apply. To cancel, use its page.";
const KEEPS =
  "Closing this page doesn't cancel a ride. If you booked, follow and cancel it at Uber.";

/** A small screen that uses the row and the page as Rides does. `on` replaces the switch. */
async function bundle(on: boolean) {
  const result = await build({
    stdin: {
      contents: `
        import { createElement } from "react";
        import { useUber } from "./uber/Uber.tsx";
        export function Screen({ trip, active }) {
          const uber = useUber(trip, active);
          return uber.page ?? createElement("Rides", null, uber.row);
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
      "process.env.EXPO_PUBLIC_RIDES_MADE_UP": JSON.stringify(ORIGIN),
    },
    plugins: [
      {
        name: "phone",
        setup({ onResolve, onLoad }) {
          onResolve(
            {
              filter:
                /^(react|react\/.*|react-native.*|expo\/fetch|\.\.\/\.\.\/ui)$/,
            },
            ({ path }) => ({ path, external: true }),
          );
          if (on)
            onLoad({ filter: /uber\/switch\.ts$/ }, () => ({
              contents: "export const UBER_ROW_ON = true;",
              loader: "ts",
            }));
        },
      },
    ],
  });
  return result.outputFiles[0]?.text ?? "";
}
const [onBuild, shippedBuild] = await Promise.all([
  bundle(true),
  bundle(false),
]);

const place = (name: string, latitude: number) => ({
  name,
  area: "Old Quarter",
  city: "Exampur",
  state: "Example Pradesh",
  latitude,
  longitude: 80.1,
});
const TRIP = {
  pickup: place("Lime Street", 22.01),
  drop: place("Fern Park", 22.02),
};
const OTHER = { pickup: place("Oak Gate", 22.03), drop: TRIP.drop };

type Props = Record<string, unknown>;

function phone(t: TestContext, code = onBuild, ios = false) {
  t.mock.timers.enable({
    apis: ["setTimeout", "Date"],
    now: 1_800_000_000_000,
  });
  const background: ((state: string) => void)[] = [];
  const back: (() => boolean)[] = [];
  /** What happened to the field of ours that takes the keys. */
  const keys: string[] = [];
  /** Every page made, also one that is gone. */
  const made: string[] = [];
  const listen =
    <T>(list: T[]) =>
    (_: string, listener: T) => {
      list.push(listener);
      return { remove: () => list.splice(list.indexOf(listener), 1) };
    };
  const modules: Props = {
    "react-native": {
      ...Object.fromEntries(
        ["ScrollView", "Text", "TextInput", "View"].map((name) => [name, name]),
      ),
      AppState: { addEventListener: listen(background) },
      BackHandler: { addEventListener: listen(back) },
      StyleSheet: { create: Object, hairlineWidth: 1 },
    },
    "react-native-webview": {
      WebView(props: Props) {
        useState(() => made.push("page"));
        return createElement("WebView", props);
      },
    },
    "../../ui": {
      Button: "Button",
      Icon: () => null,
      design: { ios },
      palette: {},
    },
    "expo/fetch": {},
  };
  const module = { exports: {} as Record<string, ComponentType<Props>> };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (id: string) => modules[id] ?? require(id),
  );
  const Screen = module.exports.Screen as ComponentType<Props>;
  let props: Props = { trip: TRIP, active: true };
  let tree: ReactTestRenderer | undefined;
  t.after(() => act(() => tree?.unmount()));
  const root = () => tree?.root as ReactTestInstance;
  const all = (type: string) =>
    root().findAll((node) => (node.type as unknown) === type);
  const button = (label: RegExp) =>
    all("Button").find(({ props }) => label.test(props.accessibilityLabel));
  const self = {
    all,
    button,
    keys,
    made,
    pages: () => all("WebView").length,
    words: () =>
      all("Text")
        .map(({ props }) => [props.children].flat(9).filter(Boolean).join(""))
        .join("\n"),
    async start() {
      await act(async () => {
        tree = create(createElement(Screen, props), {
          createNodeMock: () => ({
            focus: () => keys.push("focus"),
            blur: () => keys.push("blur"),
          }),
        });
      });
    },
    async set(next: Props) {
      props = { ...props, ...next };
      await act(async () => tree?.update(createElement(Screen, props)));
    },
    wait: (ms: number) => act(async () => t.mock.timers.tick(ms)),
    /** A press as a finger does it: nothing happens on a button that is off or not there. */
    async press(label: RegExp) {
      const found = button(label);
      if (!found || found.props.disabled) return false;
      await act(async () => found.props.onPress());
      return true;
    },
    /** Android's Back, more than once before the screen is drawn again. */
    async back(times = 1) {
      const ours: (boolean | undefined)[] = [];
      await act(async () => {
        while (times--) ours.push(back.at(-1)?.());
      });
      return ours;
    },
    app: (state: string) =>
      act(async () => {
        for (const listener of [...background]) listener(state);
      }),
    /** Something the web view tells the app. */
    async tell(name: string, event?: object) {
      let answer: unknown;
      await act(async () => {
        answer = all("WebView")[0]?.props[name](event);
      });
      return answer;
    },
    async confirm() {
      await self.wait(ARM_MS);
      assert.ok(await self.press(/^Yes, open/));
      await self.wait(LIFT_MS);
    },
    async open() {
      await self.start();
      assert.ok(await self.press(/^Uber\./));
      await self.confirm();
      assert.equal(self.pages(), 1);
      self.reachable(true);
    },
    /** Whether a finger, a key or a screen reader gets to the page. */
    reachable(yes: boolean) {
      const holder = all("View").find(
        (view) =>
          view.props.pointerEvents &&
          view.findAll((node) => (node.type as unknown) === "WebView").length,
      )?.props;
      assert.ok(holder, "the page's holder");
      assert.equal(holder.pointerEvents, yes ? "auto" : "none");
      assert.equal(holder.accessibilityElementsHidden, !yes);
      assert.equal(
        holder.importantForAccessibility,
        yes ? "auto" : "no-hide-descendants",
      );
      const { display, opacity } = holder.style;
      assert.equal(display === "none" || opacity === 0, !yes);
    },
  };
  return self;
}

test("the row is switched off, and then nothing of it can be reached", async (t) => {
  assert.equal(UBER_ROW_ON, false);
  const app = phone(t, shippedBuild);
  await app.start();
  assert.equal(app.all("Rides").length, 1);
  assert.equal(app.all("Button").length + app.pages(), 0);
  // What Rides says of Uber until then, in a normal and a test build.
  for (const list of [companies(undefined), companies(ORIGIN)]) {
    const uber = list.find(({ id }) => id === "uber");
    assert.equal(uber?.note, "Uber fares aren't available in thriftto yet.");
    assert.equal(uber.url, undefined);
  }
});

test("the row has words where a fare would stand, and Uber never counts", async (t) => {
  const app = phone(t);
  await app.start();
  assert.equal(app.words(), "Uber\nPrice on Uber's page");
  const label = app.button(/^Uber/)?.props.accessibilityLabel;
  assert.doesNotMatch(label, /[₹\d]|low|cheap|dear|high|compare/i);
  // The lowest is found among fares, and Uber's row brings none.
  for (const list of [companies(undefined), companies(ORIGIN)])
    assert.equal(list.find(({ id }) => id === "uber")?.reads, false);
  assert.doesNotMatch(
    Object.values(screenWords(companies(undefined))).join(),
    /compare/i,
  );
});

test("nothing is read: no script, no message, no fare code in the folder", async (t) => {
  const app = phone(t);
  await app.open();
  // Every property is named, so a new one that reads the page fails here.
  assert.deepEqual(Object.keys(app.all("WebView")[0]?.props ?? {}).sort(), [
    "allowFileAccess",
    "geolocationEnabled",
    "javaScriptCanOpenWindowsAutomatically",
    "onContentProcessDidTerminate",
    "onError",
    "onLoadStart",
    "onRenderProcessGone",
    "onShouldStartLoadWithRequest",
    "originWhitelist",
    "setSupportMultipleWindows",
    "source",
  ]);
  const folder = new URL("../rides/uber/", import.meta.url);
  const code = readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(new URL(name, folder), "utf8"))
    .join("\n");
  const from = [...code.matchAll(/from "(\.[^"]+)"/g)].map(([, path]) => path);
  assert.ok(from.length > 5);
  for (const path of from)
    assert.doesNotMatch(path ?? "", /fares|CompanyRead|bundle|inject|shown/);
  assert.doesNotMatch(code, /graphql|postMessage|injectJavaScript|fetch\(/);
});

test("one way in: the row, then the warning, then the page", async (t) => {
  const app = phone(t);
  await app.start();
  // Another trip, another tab, the app in the background: no page.
  await app.set({ trip: OTHER });
  await app.set({ active: false });
  await app.set({ active: true, trip: TRIP });
  await app.app("background");
  await app.app("active");
  await app.wait(60_000);
  assert.equal(app.pages(), 0);

  await app.press(/^Uber\./);
  assert.ok(app.words().includes(WARNING));
  assert.equal(app.pages(), 0, "no page behind the warning");
  // The second half of a double tap.
  await app.wait(ARM_MS - 1);
  assert.equal(await app.press(/^Yes, open/), false);
  assert.equal(await app.press(/^Not now/), false);
  await app.wait(1);
  assert.ok(await app.press(/^Yes, open/));
  assert.equal(app.all("Button").length, 1, "only our Back is there");
  await app.press(/^Back/);
  assert.equal(app.pages(), 0);

  await app.press(/^Uber\./);
  await app.wait(ARM_MS);
  await app.press(/^Yes, open/);
  await app.wait(LIFT_MS - 1);
  assert.equal(app.pages(), 0, "no page under the second half of a tap");
  await app.wait(1);
  assert.equal(app.made.length, 1, "the first page ever made");
  app.reachable(true);
  assert.equal(app.all("WebView")[0]?.props.source.uri, `${ORIGIN}/uber`);
});

test("a warning that isn't confirmed leaves nothing", async (t) => {
  const app = phone(t);
  await app.start();
  const ways: [string, () => Promise<unknown>][] = [
    ["Not now", () => app.press(/^Not now/)],
    ["the arrow", () => app.press(/^Back/)],
    ["Android's Back", () => app.back()],
    ["another tab", () => app.set({ active: false })],
    ["the background", () => app.app("background")],
  ];
  for (const lifting of [false, true])
    for (const [name, way] of ways) {
      if (lifting && name === "Not now") continue;
      assert.ok(await app.press(/^Uber\./), name);
      await app.wait(ARM_MS);
      if (lifting) await app.press(/^Yes, open/);
      await way();
      await app.set({ active: true });
      await app.wait(60_000);
      assert.equal(app.all("Rides").length, 1, name);
      assert.equal(app.pages(), 0, name);
    }
});

for (const ios of [false, true])
  test(`another tab covers the page, and only the warning lifts it (${ios ? "iPhone" : "Android"})`, async (t) => {
    const app = phone(t, onBuild, ios);
    await app.open();
    for (const away of [
      () => app.set({ active: false }),
      () => app.app("inactive"),
    ]) {
      app.keys.length = 0;
      await away();
      app.reachable(false);
      assert.deepEqual(app.keys, ios ? ["focus", "blur"] : []);
      await app.set({ active: true });
      await app.app("active");
      await app.wait(60_000);
      app.reachable(false);
      assert.match(app.words(), /countdown on it can still run/);

      // Back on the warning closes only the warning.
      await app.press(/^Show Uber's page again/);
      assert.ok(app.words().includes(WARNING));
      app.reachable(false);
      assert.equal(await app.press(/^Yes, open/), false, "too soon");
      await app.back();
      assert.doesNotMatch(app.words(), /can call a real driver/);
      app.reachable(false);

      await app.press(/^Show Uber's page again/);
      await app.confirm();
      app.reachable(true);
      assert.equal(app.made.length, 1, "the same page, not a new one");
    }
  });

for (const [name, back] of [
  ["Android's Back", (app) => app.back()],
  ["our arrow", (app) => app.press(/^Back/)],
] as [string, (app: ReturnType<typeof phone>) => Promise<unknown>][]) {
  test(`${name} on an open page covers it, and the next one closes it`, async (t) => {
    const app = phone(t);
    await app.open();
    await back(app);
    app.reachable(false);
    assert.equal(app.pages(), 1, "covered and kept");
    // Uncovering goes through the warning.
    await app.press(/^Show Uber's page again/);
    app.reachable(false);
    assert.ok(app.words().includes(WARNING));
    await app.confirm();
    app.reachable(true);
    assert.equal(app.made.length, 1, "the same page");

    await back(app);
    assert.ok(app.words().includes(KEEPS), "said before it is closed");
    await back(app);
    assert.equal(app.pages(), 0);
    assert.equal(app.all("Rides").length, 1);
    await app.wait(60_000);
    assert.equal(app.made.length, 1);
    // Another one needs the row and the warning.
    await app.press(/^Uber\./);
    assert.ok(app.words().includes(WARNING));
    assert.equal(app.made.length, 1);
    await app.confirm();
    assert.equal(app.made.length, 2);
  });

  test(`${name} on the warning closes only the warning`, async (t) => {
    const app = phone(t);
    await app.open();
    await back(app);
    await app.press(/^Show Uber's page again/);
    await back(app);
    assert.ok(!app.words().includes(WARNING));
    assert.equal(app.pages(), 1, "the page stays, covered");
    app.reachable(false);
    await back(app);
    assert.equal(app.pages(), 0);
  });
}

test("two quick Backs never uncover the page or make one", async (t) => {
  const app = phone(t);
  await app.open();
  // Before the screen is drawn again: both only cover.
  assert.deepEqual(await app.back(2), [true, true]);
  assert.equal(app.pages(), 1);
  app.reachable(false);
  // On the warning: both only close it.
  await app.press(/^Show Uber's page again/);
  await app.back(2);
  assert.equal(app.pages(), 1);
  app.reachable(false);
  assert.ok(!app.words().includes(WARNING));
  // One after the other: covered, then closed. The first warning: back to the fares.
  await app.back(2);
  assert.equal(app.all("Rides").length, 1);
  await app.press(/^Uber\./);
  await app.back(2);
  assert.equal(app.all("Rides").length, 1);
  await app.wait(60_000);
  assert.equal(app.made.length, 1);
});

test("while another tab is shown, Back is that tab's", async (t) => {
  const app = phone(t);
  await app.open();
  await app.set({ active: false });
  assert.deepEqual(await app.back(), [undefined]);
  assert.equal(app.pages(), 1);
});

test("the warning says it all, and its buttons don't scroll away with the words", async (t) => {
  const app = phone(t);
  await app.start();
  await app.press(/^Uber\./);
  const inside = (type: string) =>
    app
      .all("ScrollView")
      .flatMap((view) =>
        view.findAll((node) => (node.type as unknown) === type),
      );
  const words = inside("Text").map(({ props }) => props.children);
  assert.ok(words.includes(WARNING) && words.includes(RULES));
  assert.equal(inside("Button").length, 0);
  assert.ok(app.button(/^Yes, open/) && app.button(/^Not now/));
});

test("a page that stops or doesn't load isn't opened again", async (t) => {
  for (const [event, words] of [
    ["onRenderProcessGone", /stopped working/],
    ["onContentProcessDidTerminate", /stopped working/],
    ["onError", /Couldn't load/],
  ] as const) {
    await t.test(event, async (t) => {
      const app = phone(t);
      await app.open();
      await app.tell(event, { nativeEvent: {} });
      assert.equal(app.pages(), 0);
      assert.match(app.words(), words);
      assert.ok(app.words().includes(KEEPS));
      await app.set({ active: false });
      await app.set({ active: true });
      await app.wait(60_000);
      assert.equal(app.pages(), 0);
      assert.equal(app.made.length, 1);
      assert.equal(app.all("Button").length, 1, "only Back");
      await app.press(/^Back/);
      assert.equal(app.all("Rides").length, 1);
    });
  }
});

test("our two addresses stay above the page and can be copied", async (t) => {
  const app = phone(t);
  await app.open();
  // The page belongs to the trip it was opened for.
  await app.set({ trip: OTHER });
  const lines = app
    .all("Text")
    .filter(({ props }) => props.selectable)
    .map(({ props }) => [props.children].flat().join(""));
  assert.deepEqual(lines, [
    "Pickup: Lime Street, Old Quarter, Exampur",
    "Drop: Fern Park, Old Quarter, Exampur",
  ]);
});

test("only Uber's page and its sign-in open, over https", () => {
  // Read as text only: nothing here loads them.
  assert.ok(uberOwn(uberStart(undefined), undefined));
  assert.ok(uberOwn("https://auth.uber.com/v2/?next_url=x", undefined));
  for (const url of [
    ...OUTSIDE,
    "http://m.uber.com/go/home",
    "https://m.uber.com:8443/",
    "https://uber.com/",
    "https://www.uber.com/",
    "https://m.uber.com.outside.example/",
    "https://m.uber.com@outside.example/",
    "https://outside.example/?u=https://m.uber.com/",
    "uber://riderequest",
    "intent://m.uber.com/#Intent;scheme=https;end",
    "blob:https://m.uber.com/1",
    "javascript:1",
    "about:blank",
    ORIGIN,
    "",
  ])
    assert.equal(uberOwn(url, undefined), false, url);
});

test("a test build refuses the real address", () => {
  assert.equal(uberStart(ORIGIN), `${ORIGIN}/uber`);
  assert.ok(uberOwn(`${ORIGIN}/uber/signed-in`, ORIGIN));
  for (const url of [uberStart(undefined), "https://auth.uber.com/"])
    assert.equal(uberOwn(url, ORIGIN), false, url);
});

test("an address outside stays shut with one line; a page that got there is closed", async (t) => {
  const app = phone(t);
  await app.open();
  const line = /leads outside Uber/;
  assert.doesNotMatch(app.words(), line);
  assert.equal(
    await app.tell("onShouldStartLoadWithRequest", { url: `${ORIGIN}/uber` }),
    true,
  );
  for (const url of [...OUTSIDE, "https://m.uber.com/go/home"]) {
    assert.equal(
      await app.tell("onShouldStartLoadWithRequest", { url }),
      false,
      url,
    );
    assert.equal(app.words().split(line).length, 2, "one line");
    assert.equal(app.pages(), 1);
  }
  const start = (url?: string) =>
    app.tell("onLoadStart", { nativeEvent: { url } });
  await start(`${ORIGIN}/uber/x`);
  assert.doesNotMatch(app.words(), line);
  await start(OUTSIDE[0]);
  assert.equal(app.pages(), 0);
  assert.match(app.words(), /went outside Uber/);
});

test("the made-up page has a sign-in, a countdown and the ways out", async (t) => {
  const server = madeUpUber();
  t.after(() => server.close());
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const read = async (path: string) => (await fetch(origin + path)).text();
  const first = await read("/uber");
  assert.match(first, /action="\/uber\/signed-in"/);
  for (const url of OUTSIDE) assert.ok(first.includes(`href="${url}"`), url);
  assert.match(await read("/uber/signed-in"), /setTimeout\(send, 15000/);
  await read("/uber/sent?how=countdown");
  assert.deepEqual(JSON.parse(await read("/uber/ctl")), {
    loads: 2,
    sent: ["countdown"],
  });
  assert.match(await read("/c/birch"), /Birch/, "the others are there too");
});
