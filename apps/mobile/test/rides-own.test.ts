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
import { opens } from "../rides/addresses.ts";
import { companies, screenWords } from "../rides/companies.ts";
import { ARM_MS, LIFT_MS } from "../rides/cover.ts";
import { madeUpOwn } from "../rides/own/made-up/server.mjs";
import { sites } from "../rides/own/sites.ts";
import { OLA_ON, UBER_ON } from "../rides/own/switch.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const ORIGIN = "http://127.0.0.1:9456";
const START = "https://m.uber.com/go/home";
const CALLS = "This can call a real driver.";
const COUNTDOWN =
  "Uber may send a request by itself after a countdown or a payment step.";
const RUNNING =
  "Your ride may still be running. Check at Uber before you book again.";

/**
 * A small screen that uses the rows and the page as Rides does. `on` replaces the switches, `origin`
 * makes it a test build. The web view is a stand-in, so no address here is ever loaded.
 */
async function bundle(on: boolean, origin = "") {
  const result = await build({
    stdin: {
      contents: `
        import { createElement } from "react";
        import { useOwnPage } from "./own/OwnPage.tsx";
        export function Screen({ trip, active }) {
          const own = useOwnPage(trip, active);
          return own.page ?? createElement("Rides", null, own.rows.uber, own.rows.ola);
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
        setup({ onResolve, onLoad }) {
          onResolve(
            {
              filter:
                /^(react|react\/.*|react-native.*|expo\/fetch|\.\.\/\.\.\/ui)$/,
            },
            ({ path }) => ({ path, external: true }),
          );
          if (on)
            onLoad({ filter: /own\/switch\.ts$/ }, () => ({
              contents: "export const UBER_ON = true, OLA_ON = true;",
              loader: "ts",
            }));
        },
      },
    ],
  });
  return result.outputFiles[0]?.text ?? "";
}
const [onBuild, shippedBuild, testBuild] = await Promise.all([
  bundle(true),
  bundle(false),
  bundle(true, ORIGIN),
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
  /** What another app was asked to open, and the questions before it. */
  const handed: string[] = [];
  const questions: {
    text: string;
    answer: (label: string) => void;
    dismiss?: (() => void) | undefined;
  }[] = [];
  const phoneHas = { app: true };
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
      Alert: {
        alert(
          _: string,
          text: string,
          buttons: { text: string; onPress: () => void }[],
          options?: { onDismiss?: () => void },
        ) {
          questions.push({
            text,
            dismiss: options?.onDismiss,
            answer: (label) =>
              buttons.find((one) => one.text === label)?.onPress(),
          });
        },
      },
      AppState: { addEventListener: listen(background) },
      Linking: {
        openURL: async (url: string) => {
          if (!phoneHas.app) throw new Error("no app for it");
          handed.push(url);
        },
      },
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
    handed,
    keys,
    made,
    phoneHas,
    questions,
    answer: (label: string) => act(async () => questions.at(-1)?.answer(label)),
    /** The page opens a new window. */
    window: (targetUrl?: string, which = 0) =>
      self.tell("onOpenWindow", { nativeEvent: { targetUrl } }, which),
    /** The page wants to go somewhere: whether it may, by what the web view is told. */
    go: (url: string, isTopFrame?: boolean) =>
      self.tell("onShouldStartLoadWithRequest", { url, isTopFrame }),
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
    async tell(name: string, event?: object, which = 0) {
      let answer: unknown;
      await act(async () => {
        answer = all("WebView")[which]?.props[name](event);
      });
      return answer;
    },
    async confirm() {
      await self.wait(ARM_MS);
      assert.ok(await self.press(/^Yes, open/));
      await self.wait(LIFT_MS);
    },
    async open(row = /^Uber\./) {
      await self.start();
      assert.ok(await self.press(row));
      await self.confirm();
      assert.equal(self.pages(), 1);
      self.reachable(true);
    },
    /** Whether a finger, a key or a screen reader gets to the page. */
    reachable(yes: boolean, which = 0) {
      const holder = all("View").filter(
        (view) =>
          view.props.pointerEvents &&
          view.findAll((node) => (node.type as unknown) === "WebView").length,
      )[which]?.props;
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

test("both rows are switched off, and then nothing of them can be reached", async (t) => {
  assert.deepEqual([UBER_ON, OLA_ON], [false, false]);
  const app = phone(t, shippedBuild);
  await app.start();
  assert.equal(app.all("Rides").length, 1);
  assert.equal(app.all("Button").length + app.pages(), 0);
  // What Rides says of Uber until then.
  const uber = companies(undefined).find(({ id }) => id === "uber");
  assert.equal(uber?.note, "Uber fares aren't available in thriftto yet.");
  assert.equal(uber.url, undefined);
});

test("a row has words where a fare would stand, and never counts", async (t) => {
  const app = phone(t);
  await app.start();
  assert.equal(
    app.words(),
    "Uber\nPrice on Uber's page\nOla\nPrice on Ola's page",
  );
  for (const { props } of app.all("Button"))
    assert.doesNotMatch(
      props.accessibilityLabel,
      /[₹\d]|low|cheap|dear|high|compare/i,
    );
  // The lowest is found among fares, and Uber's row brings none.
  assert.equal(
    companies(undefined).find(({ id }) => id === "uber")?.reads,
    false,
  );
  assert.doesNotMatch(
    Object.values(screenWords(companies(undefined))).join(),
    /compare/i,
  );
});

test("nothing of ours runs in the page and nothing is read from it", async (t) => {
  const app = phone(t);
  await app.open();
  // Every property is named, so a new one that reads or changes the page fails here.
  assert.deepEqual(Object.keys(app.all("WebView")[0]?.props ?? {}).sort(), [
    "allowFileAccess",
    "geolocationEnabled",
    "javaScriptCanOpenWindowsAutomatically",
    "onContentProcessDidTerminate",
    "onError",
    "onLoad",
    "onLoadStart",
    "onOpenWindow",
    "onRenderProcessGone",
    "onShouldStartLoadWithRequest",
    "originWhitelist",
    "renderError",
    "setSupportMultipleWindows",
    "source",
  ]);
  const folder = new URL("../rides/own/", import.meta.url);
  const code = readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name))
    .concat("../addresses.ts")
    .map((name) => readFileSync(new URL(name, folder), "utf8"))
    .join("\n");
  const from = [...code.matchAll(/from "(\.[^"]+)"/g)].map(([, path]) => path);
  assert.ok(from.length > 5);
  for (const path of from)
    assert.doesNotMatch(path ?? "", /fares|CompanyRead|bundle|inject|shown/);
  assert.doesNotMatch(
    code,
    /graphql|postMessage|injectJavaScript|fetch\(|reload|goBack/,
  );
  assert.doesNotMatch(code, /console|\blog\b/, "no trip or address in a log");
});

test("the page and its window never replace each other, and every link is ours to judge", async (t) => {
  const app = phone(t);
  await app.open();
  await app.window("https://help.example/ride");
  assert.equal(app.pages(), 2);
  for (const { props } of app.all("WebView")) {
    // Off, Android loads a new window over a running booking.
    assert.equal(props.setSupportMultipleWindows, true);
    // Any narrower, the library opens the company's app by itself.
    assert.deepEqual(props.originWhitelist, ["*"]);
  }
});

test("Ola opens with the trip, Uber without it", async (t) => {
  const [uber, ola] = sites(undefined);
  // Read as text only: nothing here loads them.
  assert.equal(uber?.start(TRIP), START);
  const start = new URL(ola?.start(TRIP) ?? "");
  assert.equal(start.origin + start.pathname, "https://book.olacabs.com/");
  assert.deepEqual(Object.fromEntries(start.searchParams), {
    lat: "22.01",
    lng: "80.1",
    drop_lat: "22.02",
    drop_lng: "80.1",
    pickup_name: "Lime Street, Old Quarter, Exampur",
    drop_name: "Fern Park, Old Quarter, Exampur",
  });
  const odd = { ...TRIP, drop: place("A & B = 50% #1", 22.02) };
  assert.equal(
    new URL(ola?.start(odd) ?? "").searchParams.get("drop_name"),
    "A & B = 50% #1, Old Quarter, Exampur",
  );

  const lines = (app: ReturnType<typeof phone>) =>
    app
      .all("Text")
      .filter(({ props }) => props.selectable)
      .map(({ props }) => [props.children].flat().join(""));
  const app = phone(t);
  await app.open();
  // The page belongs to the trip it was opened for.
  await app.set({ trip: OTHER });
  assert.deepEqual(lines(app), [
    "Pickup: Lime Street, Old Quarter, Exampur",
    "Drop: Fern Park, Old Quarter, Exampur",
  ]);
  assert.equal(app.all("WebView")[0]?.props.source.uri, START);
  await app.back();
  await app.wait(ARM_MS);
  await app.back();
  await app.set({ trip: TRIP });
  await app.press(/^Ola\./);
  assert.deepEqual(lines(app), [], "nothing to copy on Ola's");
  await app.confirm();
  assert.equal(app.all("WebView")[0]?.props.source.uri, start.href);
  assert.deepEqual(lines(app), []);
});

test("the warning says it all, and its buttons don't scroll away with the words", async (t) => {
  const app = phone(t);
  await app.start();
  for (const name of ["Uber", "Ola"]) {
    await app.press(new RegExp(`^${name}\\.`));
    const inside = (type: string) =>
      app
        .all("ScrollView")
        .flatMap((view) =>
          view.findAll((node) => (node.type as unknown) === type),
        );
    const words = inside("Text").map(({ props }) =>
      [props.children].flat().join(""),
    );
    assert.equal(words[0], CALLS, "in sight also at the largest text");
    assert.ok(
      words.includes(
        `${name}'s own price, fees and rules apply. To cancel, use its page.`,
      ),
    );
    assert.equal(words.includes(COUNTDOWN), name === "Uber");
    assert.equal(inside("Button").length, 0);
    assert.ok(app.button(/^Yes, open/) && app.button(/^Not now/));
    await app.back();
  }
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
  assert.ok(app.words().includes(CALLS));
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
  assert.equal(app.all("WebView")[0]?.props.source.uri, START);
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
      () => app.app("background"),
    ]) {
      app.keys.length = 0;
      await away();
      app.reachable(false);
      assert.deepEqual(app.keys, ios ? ["focus", "blur"] : []);
      await app.set({ active: true });
      await app.app("active");
      await app.wait(60_000);
      app.reachable(false);
      assert.match(app.words(), /what was started there can go on/);

      // Back on the warning closes only the warning.
      await app.press(/^Go on on Uber's page/);
      assert.ok(app.words().includes(CALLS));
      app.reachable(false);
      assert.equal(await app.press(/^Yes, open/), false, "too soon");
      await app.back();
      assert.doesNotMatch(app.words(), /can call a real driver/);
      app.reachable(false);

      await app.press(/^Go on on Uber's page/);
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
    await app.press(/^Go on on Uber's page/);
    app.reachable(false);
    assert.ok(app.words().includes(CALLS));
    await app.confirm();
    app.reachable(true);
    assert.equal(app.made.length, 1, "the same page");

    await back(app);
    assert.match(
      app.words(),
      /doesn't cancel a ride/,
      "said before it is closed",
    );
    await app.wait(ARM_MS);
    await back(app);
    assert.equal(app.pages(), 0);
    assert.equal(app.all("Rides").length, 1);
    await app.wait(60_000);
    assert.equal(app.made.length, 1);
    // Another one needs the row and the warning.
    await app.press(/^Uber\./);
    assert.ok(app.words().includes(CALLS));
    assert.equal(app.made.length, 1);
    await app.confirm();
    assert.equal(app.made.length, 2);
  });

  test(`${name} on the warning closes only the warning`, async (t) => {
    const app = phone(t);
    await app.open();
    await back(app);
    await app.press(/^Go on on Uber's page/);
    await back(app);
    assert.ok(!app.words().includes(CALLS));
    assert.equal(app.pages(), 1, "the page stays, covered");
    app.reachable(false);
    await app.wait(ARM_MS);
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
  await app.press(/^Go on on Uber's page/);
  await app.back(2);
  assert.equal(app.pages(), 1);
  app.reachable(false);
  assert.ok(!app.words().includes(CALLS));
  // The first warning: back to the fares.
  await app.wait(ARM_MS);
  await app.back();
  assert.equal(app.all("Rides").length, 1);
  await app.press(/^Uber\./);
  await app.back(2);
  assert.equal(app.all("Rides").length, 1);
  await app.wait(60_000);
  assert.equal(app.made.length, 1);
});

test("just after any cover, Back and the arrow don't take the page away", async (t) => {
  const covers: [
    string,
    (app: ReturnType<typeof phone>) => Promise<unknown>,
  ][] = [
    ["Back", (app) => app.back()],
    ["the arrow", (app) => app.press(/^Back/)],
    ["the background", (app) => app.app("background")],
    [
      "another tab",
      async (app) => {
        await app.set({ active: false });
        await app.set({ active: true });
      },
    ],
    [
      "Back on the warning",
      async (app) => {
        await app.app("background");
        await app.wait(60_000);
        await app.press(/^Go on on Uber's page/);
        await app.back();
      },
    ],
    [
      "Not now",
      async (app) => {
        await app.app("background");
        await app.press(/^Go on on Uber's page/);
        await app.wait(ARM_MS);
        await app.press(/^Not now/);
      },
    ],
    [
      "Back while it opens",
      async (app) => {
        await app.app("background");
        await app.press(/^Go on on Uber's page/);
        await app.wait(ARM_MS);
        await app.press(/^Yes, open/);
        await app.back();
      },
    ],
  ];
  for (const [name, cover] of covers)
    await t.test(name, async (t) => {
      const app = phone(t);
      await app.open();
      await cover(app);
      await app.wait(ARM_MS - 1);
      await app.back();
      await app.press(/^Back/);
      assert.equal(app.pages(), 1, "still there");
      assert.match(app.words(), /doesn't cancel a ride/);
      await app.wait(1);
      await app.press(/^Back/);
      assert.equal(app.pages(), 0);
    });
});

test("while another tab is shown, Back is that tab's", async (t) => {
  const app = phone(t);
  await app.open();
  await app.set({ active: false });
  assert.deepEqual(await app.back(), [undefined]);
  assert.equal(app.pages(), 1);
});

test("a page that stops is taken away and never loaded again by us", async (t) => {
  for (const [event, words] of [
    ["onRenderProcessGone", RUNNING],
    ["onContentProcessDidTerminate", RUNNING],
    ["onError", "If you booked, your ride may still be running."],
  ] as const)
    await t.test(event, async (t) => {
      const app = phone(t);
      await app.open();
      await app.tell(event, { nativeEvent: {} });
      assert.equal(app.pages(), 0);
      assert.ok(app.words().includes(words));
      await app.set({ active: false });
      await app.set({ active: true });
      await app.wait(60_000);
      assert.equal(app.made.length, 1);
      assert.equal(app.all("Button").length, 1, "only Back");
      await app.press(/^Back/);
      await app.press(/^Uber\./);
      assert.ok(app.words().includes(CALLS), "a new tap and the warning");
      assert.equal(app.made.length, 1);
    });
});

test("an iPhone keeps the page when only the next one doesn't load", async (t) => {
  const app = phone(t, onBuild, true);
  await app.open();
  await app.tell("onLoad");
  await app.tell("onError", { nativeEvent: {} });
  app.reachable(true);
  assert.match(app.words(), /That didn't load/);
  assert.equal(await app.tell("renderError"), null);
  await app.tell("onLoadStart");
  assert.doesNotMatch(app.words(), /That didn't load/);
});

test("on Android a next page that doesn't load takes the page away", async (t) => {
  const app = phone(t);
  await app.open();
  await app.tell("onLoad");
  await app.tell("onError", { nativeEvent: {} });
  assert.equal(app.pages(), 0, "Android shows an error page in its place");
  assert.ok(
    app.words().includes("If you booked, your ride may still be running."),
  );
});

test("on an iPhone a first page that doesn't load is taken away", async (t) => {
  const app = phone(t, onBuild, true);
  await app.open();
  await app.tell("onError", { nativeEvent: {} });
  assert.equal(app.pages(), 0);
});

test("any sealed page and frame loads, as in a browser", () => {
  for (const top of [true, false, undefined])
    for (const url of [
      START,
      "https://auth.uber.com/v2/?next_url=x",
      "https://sign-in.example/frame",
      "https://captcha.example/api2/anchor?k=1",
      "https://bank.example:8443/3ds?id=1",
    ])
      assert.equal(opens(url, top, undefined), "load", url);
  // An empty page in the page's place would lose it. In a frame it is ordinary.
  for (const url of [
    "about:blank",
    "about:srcdoc",
    "blob:https://m.uber.com/1",
    "data:text/html,x",
  ]) {
    assert.equal(opens(url, false, undefined), "load", url);
    assert.equal(opens(url, true, undefined), "stay", url);
  }
  for (const url of [
    "https://user:pass@bank.example/",
    "http://bank.example/",
    "uber://riderequest",
    "olacabs://app/launch",
    "market://details?id=com.ubercab",
    "itms-apps://itunes.example/app",
    "intent://m.uber.com/#Intent;scheme=https;package=com.ubercab;end",
    "file:///etc/hosts",
    "javascript:1",
    "",
  ])
    for (const top of [true, false, undefined])
      assert.equal(opens(url, top, undefined), "stay", url);
});

test("a payment app and the phone get their plain address", () => {
  for (const [href, pays, url = href] of [
    ["upi://pay?pa=a@b&am=1", "your UPI app"],
    ["tez://upi/pay?am=1", "Google Pay"],
    ["gpay://upi/pay?am=1", "Google Pay"],
    ["phonepe://pay?am=1", "PhonePe"],
    ["paytmmp://pay?am=1", "Paytm"],
    ["bhim://pay?am=1", "BHIM"],
    ["credpay://upi/pay?am=1", "CRED"],
    [
      "intent://pay?am=1#Intent;scheme=upi;package=com.example.any;S.browser_fallback_url=https%3A%2F%2Fexample.org;end",
      "your UPI app",
      "upi://pay?am=1",
    ],
  ] as [string, string, string?][])
    assert.deepEqual(opens(href, undefined, undefined), { pays, url });
  for (const url of ["tel:000", "sms:000?body=x", "mailto:a@example.invalid"])
    assert.deepEqual(opens(url, true, undefined), { url });
});

test("a test build opens its own server only", async (t) => {
  for (const site of sites(ORIGIN)) {
    assert.ok(site.start(TRIP).startsWith(`${ORIGIN}/own/${site.id}`));
    assert.equal(opens(site.start(TRIP), true, ORIGIN), "load");
  }
  for (const site of sites(undefined))
    for (const top of [true, false, undefined])
      assert.equal(opens(site.start(TRIP), top, ORIGIN), "stay");
  const app = phone(t, testBuild);
  await app.open(/^Ola\./);
  assert.ok(
    app
      .all("WebView")[0]
      ?.props.source.uri.startsWith(`${ORIGIN}/own/ola?lat=`),
  );
  assert.equal(await app.go(START), false);
});

test("sign-in, check and bank pages come and go without a word or a cover", async (t) => {
  const app = phone(t);
  await app.open();
  const before = app.words();
  for (const [url, top] of [
    ["https://sign-in.example/frame", false],
    ["https://captcha.example/anchor", false],
    ["about:srcdoc", false],
    ["https://bank.example/3ds", true],
    [START, true],
  ] as const) {
    assert.equal(await app.go(url, top), true, url);
    if (top) await app.tell("onLoadStart", { nativeEvent: { url } });
    app.reachable(true);
    assert.equal(app.words(), before);
  }
  assert.equal(app.made.length, 1);
});

for (const ios of [false, true])
  test(`a page's question for the place never covers it (${ios ? "iPhone: the phone asks" : "Android: no question"})`, async (t) => {
    const app = phone(t, onBuild, ios);
    await app.open();
    await app.window("https://help.example/ride");
    for (const { props } of app.all("WebView"))
      assert.equal(props.geolocationEnabled, ios);
  });

test("a payment app opens after one question, and the page stays as it is", async (t) => {
  const app = phone(t);
  await app.open();
  const link = "upi://pay?am=1";
  assert.equal(await app.go(link), false);
  assert.equal(await app.go(link), false);
  assert.deepEqual(
    app.questions.map(({ text }) => text),
    ["Open your UPI app to pay?"],
    "one question at a time",
  );
  await app.answer("Cancel");
  assert.deepEqual(app.handed, []);
  // Android's Back or a tap beside the question answers it too.
  await app.go(link);
  await act(async () => app.questions.at(-1)?.dismiss?.());
  assert.deepEqual(app.handed, []);
  await app.go(link);
  await app.answer("Open");
  assert.deepEqual(app.handed, [link]);
  assert.equal(app.made.length, 1);
  app.reachable(true);

  app.phoneHas.app = false;
  await app.go("phonepe://pay?am=1");
  await app.answer("Open");
  assert.match(app.words(), /Couldn't open PhonePe.*Uber's page is still open/);
  app.phoneHas.app = true;
  await app.go("tel:000");
  assert.deepEqual(app.handed, [link, "tel:000"], "the phone asks by itself");

  // A covered page opens nothing.
  await app.back();
  await app.go("tel:000");
  await app.go(link);
  assert.equal(app.handed.length, 2);
  assert.equal(app.questions.length, 4);
  assert.doesNotMatch(app.words(), /wanted to open/, "said once it is open");
  await app.press(/^Go on on Uber's page/);
  await app.confirm();
  assert.match(app.words(), /wanted to open another app while it was covered/);
});

test("a link to the company's app stays shut with a plain line", async (t) => {
  const app = phone(t);
  await app.open(/^Ola\./);
  for (const [url, line] of [
    [
      "olacabs://app/launch",
      "That opens Ola's app. thriftto stays on Ola's website.",
    ],
    ...[
      "market://details?id=com.olacabs.customer",
      "https://play.google.com/store/apps/details?id=com.olacabs.customer",
      "https://apps.apple.com/in/app/ola-cabs/id1",
      "https://olacabs.onelink.me/x/y",
      "intent://open#Intent;scheme=olacabs;end",
    ].map(
      (url) =>
        [
          url,
          "That opens Ola's app. thriftto stays on Ola's website.",
        ] as const,
    ),
    ["someapp://x", "That can't open here. thriftto stays on Ola's website."],
  ] as const) {
    assert.equal(await app.go(url), false);
    assert.ok(app.words().includes(line), url);
    app.reachable(true);
    assert.deepEqual([app.handed, app.questions], [[], []]);
    await app.tell("onLoadStart", { nativeEvent: { url: START } });
    assert.ok(!app.words().includes(line), "gone with the next page");
  }
});

test("a new window lies over the page, and closing it leaves the page as it was", async (t) => {
  const app = phone(t);
  await app.open();
  const help = "https://help.example/ride";
  await app.window(help);
  assert.equal(app.pages(), 2);
  assert.equal(app.all("WebView")[1]?.props.source.uri, help);
  app.reachable(false, 0);
  app.reachable(true, 1);
  // The same rules and nothing of ours in it either.
  const props = Object.keys(app.all("WebView")[1]?.props ?? {});
  const page = Object.keys(app.all("WebView")[0]?.props ?? {});
  assert.deepEqual(
    props.filter((name) => !page.includes(name)),
    [],
  );
  // One more window takes its place, also when it is the same address.
  await app.window(help, 1);
  await app.window("https://terms.example/", 1);
  assert.equal(app.pages(), 2);
  assert.equal(app.made.length, 4);
  assert.equal(
    app.all("WebView")[1]?.props.source.uri,
    "https://terms.example/",
  );
  assert.equal(app.all("Button").length, 1, "only the arrow, off the page");
  await app.press(/^Close this window/);
  assert.equal(app.pages(), 1);
  app.reachable(true);
  assert.equal(app.all("WebView")[0]?.props.source.uri, START);
  assert.equal(app.made.length, 4, "the booking page wasn't loaded again");
  // The second half of a double tap on the arrow only covers.
  await app.window(help);
  assert.ok(await app.press(/^Close this window/));
  assert.ok(await app.press(/^Back/));
  assert.equal(app.pages(), 1);
  app.reachable(false);
  // A covered window: the arrow says Back again.
  await app.press(/^Go on on Uber's page/);
  await app.confirm();
  await app.window(help);
  await app.app("background");
  assert.ok(!app.button(/^Close this window/));
  await app.press(/^Go on on Uber's page/);
  await app.press(/^Back/);
  assert.ok(!app.words().includes(CALLS), "only the warning is closed");
  assert.equal(app.pages(), 2);
  await app.press(/^Go on on Uber's page/);
  await app.confirm();
  await app.press(/^Close this window/);

  // Back: the window, then the cover, then the page.
  await app.window(help);
  await app.back();
  assert.equal(app.pages(), 1);
  app.reachable(true);
  await app.back();
  app.reachable(false);
  await app.wait(ARM_MS);
  await app.back();
  assert.equal(app.all("Rides").length, 1);
});

test("a new window is covered with the page, and ends without harm to it", async (t) => {
  const app = phone(t, onBuild, true);
  await app.open();
  const help = "https://help.example/ride";
  await app.window(help);
  app.keys.length = 0;
  await app.app("background");
  assert.deepEqual(app.keys, ["focus", "blur"]);
  app.reachable(false, 0);
  app.reachable(false, 1);
  await app.press(/^Go on on Uber's page/);
  await app.confirm();
  app.reachable(true, 1);
  assert.equal(app.made.length, 2);
  for (const event of [
    "onError",
    "onRenderProcessGone",
    "onContentProcessDidTerminate",
  ]) {
    await app.tell(event, { nativeEvent: {} }, 1);
    assert.equal(app.pages(), 1, event);
    // The second half of a double tap on the window finds no page.
    app.reachable(false);
    assert.match(app.words(), /doesn't cancel a ride/, event);
    await app.press(/^Go on on Uber's page/);
    await app.confirm();
    app.reachable(true);
    assert.match(app.words(), /That didn't load/, event);
    await app.window(help);
    await app.tell("onLoadStart", undefined, 1);
    assert.equal(app.pages(), 2);
  }
  await app.tell("onContentProcessDidTerminate", { nativeEvent: {} });
  assert.equal(app.pages(), 0, "the page is gone, so is its window");
});

test("a window asked for by a page that just stopped is never made", async (t) => {
  const app = phone(t);
  await app.open();
  // Both before the screen is drawn again.
  const page = app.all("WebView")[0]?.props;
  await act(async () => {
    page?.onRenderProcessGone();
    page?.onOpenWindow({
      nativeEvent: { targetUrl: "https://help.example/ride" },
    });
  });
  assert.equal(app.pages(), 0);
  assert.equal(app.made.length, 1);
  assert.ok(app.words().includes(RUNNING));
});

test("a new window for an app, or an empty one, gets a line or the app and no window", async (t) => {
  const app = phone(t);
  await app.open();
  for (const url of ["", undefined, "about:blank"]) {
    await app.window(url);
    assert.ok(
      app
        .words()
        .includes(
          "Uber needs a window of its own for that, which can't open here. Choose another way to pay.",
        ),
    );
    await app.tell("onLoadStart");
  }
  await app.window("https://play.google.com/store/apps/details?id=x");
  assert.match(app.words(), /That opens Uber's app\./);
  // A file the page made for itself would be an empty window here.
  for (const url of [
    "blob:https://m.uber.com/1",
    "data:text/html,x",
    "ABOUT:blank",
  ]) {
    await app.tell("onLoadStart");
    await app.window(url);
    assert.match(app.words(), /That can't open here\. thriftto stays on Uber/);
    assert.equal(app.pages(), 1, url);
  }
  await app.window("mailto:a@example.invalid");
  assert.deepEqual(app.handed, ["mailto:a@example.invalid"]);
  assert.equal(app.pages(), 1);
  app.reachable(true);
});

test("an app's name inside an ordinary or payment address changes nothing", async (t) => {
  const app = phone(t);
  await app.open();
  assert.equal(await app.go("https://sign-in.example/?app=com.ubercab"), true);
  await app.go("upi://pay?am=1&back=com.ubercab");
  assert.equal(app.questions.length, 1);
});

test("a system question on an iPhone doesn't cover the page", async (t) => {
  const app = phone(t, onBuild, true);
  await app.open();
  await app.app("inactive");
  app.reachable(true);
  await app.app("active");
  app.reachable(true);
  await app.app("background");
  app.reachable(false);
});

test("the made-up websites count a load and a request once", async (t) => {
  const server = madeUpOwn();
  t.after(() => server.close());
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const read = async (path: string) => (await fetch(origin + path)).text();
  assert.match(
    await read("/own/ola?pickup_name=Lime%3C&drop_name=Fern"),
    /"Lime\\u003c to Fern"/,
  );
  assert.match(await read("/own/uber/pay"), /href="upi:/);
  assert.match(
    await read("/own/uber"),
    /window\.open\("", "made_up_payment"\)[\s\S]*form\.submit/,
  );
  assert.match(await read("/own/uber/ride"), /setTimeout\(send, 15000/);
  await read("/own/sent?how=tap");
  assert.deepEqual(JSON.parse(await read("/own/ctl")), {
    loads: 4,
    sent: ["tap"],
  });
  assert.match(await read("/c/birch"), /Birch/, "the others are there too");
});
