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
import type { RidePlace } from "../../../packages/capture/src/rides/answer.ts";
import { ARM_MS, LIFT_MS } from "../rides/cover.ts";
import { CHECK, WORDS } from "../rides/fares.ts";
import { REST_MS } from "../rides/loads.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const ORIGIN = "http://127.0.0.1:9456";
const REAL = "https://m.rapido.bike/unup-home/seo/a/b?version=v3";

/** The screen as one build has it: the flags are fixed here, as they are when the app is built. */
async function bundle(dev: boolean) {
  const result = await build({
    stdin: {
      contents:
        'export { Rides } from "./Rides.tsx"; export { CompanyPage } from "./CompanyPage.tsx";',
      resolveDir: fileURLToPath(new URL("../rides", import.meta.url)),
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    define: {
      __DEV__: String(dev),
      "process.env.EXPO_PUBLIC_RIDES_MADE_UP": JSON.stringify(ORIGIN),
    },
    plugins: [
      {
        name: "phone",
        setup({ onResolve }) {
          onResolve(
            {
              filter:
                /^(react|react\/.*|react-native.*|expo\/fetch|@react-native-async-storage\/.*|\.\.\/ui)$/,
            },
            ({ path }) => ({ path, external: true }),
          );
        },
      },
    ],
  });
  return result.outputFiles[0]?.text ?? "";
}
const [madeUpBuild, normalBuild] = [await bundle(true), await bundle(false)];

const PLACES: RidePlace[] = [
  ["Lime Street", 12.97],
  ["Fern Park", 12.99],
  ["Oak Gate", 13.01],
].map(([name, latitude]) => ({
  name: String(name),
  area: "Old Quarter",
  city: "Bengaluru",
  state: "Karnataka",
  latitude: Number(latitude),
  longitude: 77.6,
}));
const END = "Bengaluru, Karnataka 560001, India";
const OURS = {
  pickup: `Lime Street, Old Quarter, ${END}`,
  drop: `Fern Park, Old Quarter, ${END}`,
};

type Props = Record<string, unknown>;

function phone(t: TestContext, code = madeUpBuild, ios = false) {
  t.mock.timers.enable({
    apis: ["setTimeout", "setInterval", "Date"],
    now: 1_800_000_000_000,
  });
  const background: ((state: string) => void)[] = [];
  const back: (() => boolean)[] = [];
  const searched: string[] = [];
  /** Where the list was told to scroll. */
  const scrolled: unknown[] = [];
  const kept = new Map<string, string>();
  const net: { up: boolean; lookUp?: Promise<void>; count?: Promise<void> } = {
    up: true,
  };
  const module = { exports: {} as Props };
  /** Every drawing of these, also one that is gone before a test can look. */
  const drawn: { name: string; props: Props }[] = [];
  const drawnAs = (name: string) => (props: Props) => {
    drawn.push({ name, props });
    return createElement(name, props);
  };
  const native: Props = {
    ...Object.fromEntries(
      ["KeyboardAvoidingView", "ScrollView", "Text", "TextInput"].map(
        (name) => [name, name],
      ),
    ),
    Modal: drawnAs("Modal"),
    View: drawnAs("View"),
    AppState: {
      addEventListener(_: string, listener: (state: string) => void) {
        background.push(listener);
        return {
          remove: () => background.splice(background.indexOf(listener), 1),
        };
      },
    },
    BackHandler: {
      addEventListener(_: string, listener: () => boolean) {
        back.push(listener);
        return { remove: () => back.splice(back.indexOf(listener), 1) };
      },
    },
    Keyboard: { dismiss() {} },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    StyleSheet: { create: Object, hairlineWidth: 1 },
  };
  const modules: Props = {
    "react-native": native,
    "react-native-webview": { WebView: "WebView" },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@react-native-async-storage/async-storage": {
      getItem: async (key: string) => {
        await net.count;
        return kept.get(key) ?? null;
      },
      setItem: async (key: string, value: string) => kept.set(key, value),
    },
    "../ui": {
      Button: "Button",
      Icon: () => null,
      design: { ios },
      palette: {},
    },
    "expo/fetch": {
      async fetch(url: string) {
        searched.push(url);
        if (!net.up) throw new Error("offline");
        const words = new URL(url).searchParams.get("q") ?? "";
        // Only a look-up of a page's own words holds a comma.
        if (words.includes(",")) await net.lookUp;
        return {
          ok: true,
          json: async () => ({
            features: PLACES.filter(({ name }) => words.startsWith(name)).map(
              ({ name, area, city, state, latitude, longitude }) => ({
                geometry: {
                  type: "Point",
                  coordinates: [longitude, latitude],
                },
                properties: {
                  countrycode: "IN",
                  name,
                  district: area,
                  city,
                  state,
                },
              }),
            ),
          }),
        };
      },
    },
  };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (id: string) => modules[id] ?? require(id),
  );
  const parts = module.exports as Record<
    "Rides" | "CompanyPage",
    ComponentType<Props>
  >;
  let tree: ReactTestRenderer | undefined;
  t.after(() => act(() => tree?.unmount()));
  const root = () => tree?.root as ReactTestInstance;
  const all = (type: string) =>
    root().findAll((node) => (node.type as unknown) === type);
  const wait = (ms = 0) =>
    act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
      t.mock.timers.tick(ms);
      for (let i = 0; i < 60; i++) await Promise.resolve();
    });
  const button = (label: RegExp) =>
    all("Button").find(({ props }) => label.test(props.accessibilityLabel));
  const words = () =>
    all("Text")
      .map(({ props }) => [props.children].flat(9).filter(Boolean).join(""))
      .join("\n");
  const self = {
    all,
    /** Android's Back when no window of ours is open. */
    async back() {
      let ours: boolean | undefined;
      await act(async () => {
        ours = back.at(-1)?.();
      });
      return ours;
    },
    background: (state: string) =>
      act(async () => {
        for (const listener of background) listener(state);
      }),
    button,
    kept,
    net,
    scrolled,
    searched,
    wait,
    words,
    async show(name: keyof typeof parts, props: Props = {}) {
      await act(async () => {
        tree = create(createElement(parts[name], props), {
          createNodeMock: ({ type }) =>
            (type as string) === "ScrollView"
              ? { scrollTo: (to: unknown) => scrolled.push(to) }
              : null,
        });
      });
      await wait();
    },
    /** Another tab is chosen, or this one again. The app keeps ours mounted. */
    async tab(name: keyof typeof parts, props: Props) {
      const before = drawn.length;
      await act(async () => tree?.update(createElement(parts[name], props)));
      await wait();
      if (props.active) return;
      for (const { name, props } of drawn.slice(before)) {
        assert.notEqual(name, "Modal", "a window over another tab");
        if (props.pointerEvents) assertAway(props, ios, "at once");
      }
    },
    /** A press as a finger does it: nothing happens on a button that is off or not there. */
    async press(label: RegExp) {
      const found = button(label);
      if (!found || found.props.disabled) return false;
      await act(async () => found.props.onPress());
      await wait();
      return true;
    },
    async choose(field: string, name: string) {
      const input = all("TextInput").find(
        ({ props }) => props.accessibilityLabel === `${field} place`,
      );
      await act(async () => input?.props.onChangeText(name));
      await wait(400);
      assert.ok(await self.press(new RegExp(`^Choose ${name}`)), name);
    },
    async compare() {
      await self.show("Rides", { active: true });
      await self.choose("Pickup", "Lime Street");
      await self.choose("Drop", "Fern Park");
      await self.ask();
    },
    /** Asks for the fares. No page is made before our window lies over the app. */
    async ask() {
      assert.ok(
        await self.press(/^(Compare fares|See fares|Check again|Try again)/),
      );
      assert.equal(all("WebView").length, 0, "no page before our window");
      await self.covered();
    },
    page: (company: string) =>
      all("WebView").find(({ props }) =>
        props.source.uri.includes(`/${company}`),
      ),
    /** A company's page says something. */
    async say(company: string, answer: object, from?: string) {
      const page = self.page(company);
      assert.ok(page, `${company}'s page is there`);
      await act(async () =>
        page.props.onMessage({
          nativeEvent: {
            url: from ?? page.props.source.uri,
            data: JSON.stringify({ type: "thriftto-page", answer }),
          },
        }),
      );
      await wait();
    },
    /** Our window lies over the page: Android tells it is there. */
    async covered() {
      const windows = all("Modal").filter(({ props }) => props.onShow);
      assert.equal(windows.length, 1, "one window of ours over the page");
      await act(async () => windows[0]?.props.onShow());
      await wait();
    },
  };
  return self;
}

const ride = (vehicle: string, from?: number, to = from) => ({
  id: vehicle.replace(" ", "-"),
  vehicle,
  fare: from && to ? { from: from * 100, to: to * 100 } : null,
  waitMin: null,
});
const fares = (list: object[], places = OURS) => ({
  state: "ok",
  data: { ...places, fares: list },
});
const OWN = {
  pickup: `Lime Road, Hill Side, ${END}`,
  drop: `Fern Gate, ${END}`,
};

/** The rows with a fare or "Fare not read", from top to bottom. */
const rows = (app: ReturnType<typeof phone>) =>
  app
    .all("Button")
    .map(({ props }) => String(props.accessibilityLabel))
    .filter((label) => label.includes("Seen "))
    .map((label) => label.replace(/, Seen .*/, ""));

test("each company answers alone; a slow or broken one holds up nobody", async (t) => {
  const app = phone(t);
  await app.compare();
  assert.equal(app.all("WebView").length, 3);
  assert.equal(app.words().split(WORDS.loading).length - 1, 3);
  await app.say("birch", fares([ride("Auto", 95, 110), ride("Cab")]));
  assert.deepEqual(rows(app), [
    "Birch, Auto, ₹95–110",
    "Birch, Cab, Fare not read",
  ]);
  assert.equal(app.all("WebView").length, 2, "read, then closed");
  // Nothing is the lowest while another may still come.
  assert.doesNotMatch(app.words(), /Lowest/);
  await act(async () => app.page("cedar")?.props.onError({}));
  await app.wait();
  assert.ok(app.words().includes(WORDS.offline));
  await app.wait(25_000);
  assert.ok(app.words().includes(WORDS.slow));
  assert.equal(app.all("WebView").length, 0);
  assert.equal(rows(app).length, 2);
  // Nothing loads again by itself.
  await app.wait(600_000);
  assert.equal(app.all("WebView").length, 0);
  await app.ask();
  assert.equal(app.all("WebView").length, 3);
});

test("rows of all companies go by fare; the lowest only when no range overlaps it", async (t) => {
  const app = phone(t);
  await app.compare();
  await app.say("alder", fares([ride("Cab", 180, 204), ride("Bike", 62, 71)]));
  await app.say("birch", fares([ride("Auto", 95, 110), ride("Van")]));
  await app.say("cedar", fares([ride("Auto", 105, 125)]));
  assert.deepEqual(rows(app), [
    "Alder, Bike · Lowest shown, ₹62–71",
    "Birch, Auto, ₹95–110",
    "Cedar, Auto, ₹105–125",
    "Alder, Cab, ₹180–204",
    "Birch, Van, Fare not read",
  ]);
  await app.ask();
  await app.say("alder", fares([ride("Bike", 62, 71)]));
  await app.say("birch", fares([ride("Bike", 71, 80)]));
  await app.say("cedar", { state: "empty" });
  assert.doesNotMatch(app.words(), /Lowest/);
  assert.match(app.words(), /lowest fares overlap/);
});

test("a page being read lies under a window of ours, never in it, where a key could reach it", async (t) => {
  const app = phone(t);
  await app.compare();
  // An iPhone would take the pages away under a full-screen window, and none would answer.
  const { presentationStyle } = app.all("Modal")[0]?.props ?? {};
  assert.equal(presentationStyle, "overFullScreen");
  const pages = app.all("WebView");
  assert.equal(pages.length, 3);
  for (const page of pages) {
    for (let at = page.parent; at; at = at.parent)
      assert.equal((at.type as unknown) === "Modal", false);
    // Home's scroll view takes a page away that lies outside it, and it never answers.
    const { left, top, opacity } = holder(page)?.style ?? {};
    assert.deepEqual([left, top, opacity], [0, 0, 0]);
    // A screen reader reaches nothing on it: Android first, then iPhone.
    assert.equal(
      holder(page)?.importantForAccessibility,
      "no-hide-descendants",
    );
    assert.equal(holder(page)?.accessibilityElementsHidden, true);
  }
});

test("two companies' fares have no lowest while a third still loads", async (t) => {
  const app = phone(t);
  await app.compare();
  await app.say("alder", fares([ride("Bike", 62, 71)]));
  await app.say("birch", fares([ride("Bike", 90, 99)]));
  assert.equal(rows(app).length, 2);
  assert.ok(!!app.page("cedar"), "still being read");
  assert.doesNotMatch(app.words(), /lowest/i);
  await app.say("cedar", { state: "empty" });
  assert.match(app.words(), /Lowest shown/);
});

test("one company's fares alone have no lowest, and nothing is said to overlap", async (t) => {
  const app = phone(t);
  await app.compare();
  await app.say("alder", fares([ride("Bike", 62, 71), ride("Auto", 95)]));
  await app.say("birch", { state: "changed", code: "noFares" });
  await app.say("cedar", { state: "empty" });
  assert.equal(rows(app).length, 2);
  assert.doesNotMatch(app.words(), /lowest/i);
  await app.ask();
  await app.say("alder", fares([ride("Bike", 62, 71), ride("Auto", 95)]));
  await app.say("birch", fares([ride("Bike", 80, 85)]));
  await app.say("cedar", { state: "empty" });
  assert.match(app.words(), /Bike · Lowest shown/);
});

test("the fares come first, and each company's addresses right under its own", async (t) => {
  const app = phone(t);
  await app.compare();
  await app.say("alder", fares([ride("Bike", 62, 71), ride("Auto", 95)]));
  await app.say("birch", fares([ride("Bike", 80, 85)], OWN));
  await app.say("cedar", { state: "empty" });
  const lines = app.words().split("\n");
  const from = lines.indexOf("₹62–71");
  assert.deepEqual(
    lines
      .slice(from)
      .filter((line) => /₹|pickup:|drop:|Check|own|No fares/.test(line)),
    [
      "₹62–71",
      `Alder's pickup: ${OURS.pickup}`,
      `Alder's drop: ${OURS.drop}`,
      CHECK,
      "₹80–85",
      `Birch's pickup: ${OWN.pickup}`,
      `Birch's drop: ${OWN.drop}`,
      "₹95",
      `Alder's pickup: ${OURS.pickup}`,
      `Alder's drop: ${OURS.drop}`,
      WORDS.empty,
    ],
  );
  assert.doesNotMatch(lines.slice(0, from).join(), /pickup:|drop:/);
});

test("the page's own addresses stand by its fares, with the note when they differ", async (t) => {
  const app = phone(t);
  await app.compare();
  await app.say("alder", fares([ride("Bike", 62, 71), ride("Van")], OWN));
  await app.say("birch", fares([ride("Bike", 90, 99)]));
  await app.say("cedar", { state: "blocked" });
  for (const address of [OWN.pickup, OWN.drop, OURS.pickup, OURS.drop])
    assert.ok(app.words().includes(address), address);
  assert.deepEqual(rows(app), [
    "Alder, Bike · Lowest shown, ₹62–71, Check the places",
    "Birch, Bike, ₹90–99",
    "Alder, Van, Fare not read",
  ]);
});

test("fares for another place are never shown", async (t) => {
  const app = phone(t);
  await app.compare();
  const bike = [ride("Bike", 62, 71)];
  await app.say(
    "alder",
    fares(bike, { ...OURS, drop: "Fern Park, Mysuru, Karnataka, India" }),
  );
  // Our city, but known to lie over two kilometres off.
  await app.say("birch", fares(bike, { ...OURS, drop: `Oak Gate, ${END}` }));
  await app.say("cedar", { state: "changed", code: "otherPlace" });
  assert.deepEqual(rows(app), []);
  assert.equal(app.words().split(WORDS["other-place"]).length - 1, 3);
  assert.doesNotMatch(app.words(), /₹/);
});

test("fares still being checked when the trip changes belong to nobody", async (t) => {
  const app = phone(t);
  let found = () => {};
  app.net.lookUp = new Promise((resolve) => {
    found = resolve;
  });
  await app.compare();
  await app.say("alder", fares([ride("Bike", 62, 71)]));
  assert.equal(!!app.page("alder"), false);
  await app.press(/^Stop reading/);
  await app.press(/^Change drop/);
  assert.equal(app.all("WebView").length, 0);
  await app.choose("Drop", "Oak Gate");
  await app.ask();
  found();
  await app.wait();
  assert.doesNotMatch(app.words(), /₹/);
  assert.equal(app.words().split(WORDS.loading).length - 1, 3);
});

test("a message from another address, or not as agreed, gives no fare", async (t) => {
  const app = phone(t);
  await app.compare();
  await app.say("alder", fares([ride("Bike", 62)]), "https://example.org/");
  assert.ok(!!app.page("alder"), "still being read");
  await app.say("alder", { state: "ok", data: { fares: [ride("Bike", 62)] } });
  assert.ok(app.words().includes(WORDS.changed));
  assert.doesNotMatch(app.words(), /₹/);
});

test("each failure says its own sentence", async (t) => {
  const app = phone(t);
  await app.show("Rides", { active: true });
  const says: [state: keyof typeof WORDS, answer: object | number][] = [
    ["no-service", { state: "changed", code: "noService" }],
    ["changed", { state: "changed", code: "noFares" }],
    ["sign-in", { state: "needs-user", why: "sign-in" }],
    ["check", { state: "needs-user", why: "check" }],
    ["refused", 403],
    ["too-many", 429],
    ["down", 503],
    ["slow", { state: "changed", code: "notDrawn" }],
    ["empty", { state: "empty" }],
  ];
  await app.choose("Pickup", "Lime Street");
  await app.choose("Drop", "Fern Park");
  await app.ask();
  const names = ["birch", "cedar", "alder"];
  for (const [i, [state, answer]] of says.entries()) {
    const company = names[i % 3] as string;
    if (i && i % 3 === 0) {
      // Past any rest after a refusal, also a second one's.
      await app.wait(24 * 3_600_000);
      await app.ask();
    }
    if (typeof answer === "number") {
      const page = app.page(company);
      await act(async () =>
        page?.props.onHttpError({ nativeEvent: { statusCode: answer } }),
      );
      await app.wait();
    } else await app.say(company, answer);
    assert.ok(app.words().includes(WORDS[state]), state);
  }
});

test("after a refusal a refresh loads that page no more, and its row opens nothing", async (t) => {
  const app = phone(t);
  await app.compare();
  await app.say("alder", { state: "blocked" });
  await app.say("birch", { state: "empty" });
  await app.say("cedar", { state: "empty" });
  await app.ask();
  assert.equal(!!app.page("alder"), false);
  assert.ok(!!app.page("birch"));
  assert.ok(app.words().includes(WORDS.refused));
  assert.equal(!!app.button(/^Alder/), false);
});

test("the 26th load in an hour isn't made, and the screen says so", async (t) => {
  const app = phone(t);
  await app.compare();
  for (let load = 1; load <= 25; load++) {
    assert.ok(!!app.page("alder"), `${load}`);
    for (const company of ["alder", "birch", "cedar"])
      await app.say(company, { state: "empty" });
    await app.ask();
  }
  assert.equal(app.all("WebView").length, 0);
  assert.equal(app.words().split(WORDS.limit).length - 1, 3);
});

test("no network: the search says so, and so does the row", async (t) => {
  const app = phone(t);
  app.net.up = false;
  await app.show("Rides", { active: true });
  const input = app.all("TextInput")[0];
  await act(async () => input?.props.onChangeText("Lime Street"));
  await app.wait(400);
  assert.match(app.words(), /Couldn't search\. Check your connection/);
});

test("a place look-up that fails leaves the note on every fare", async (t) => {
  const app = phone(t);
  await app.compare();
  app.net.up = false;
  await app.say("alder", fares([ride("Bike", 62, 71)]));
  assert.deepEqual(rows(app), ["Alder, Bike, ₹62–71, Check the places"]);
});

test("only a build that reads two companies says compare; Rapido alone is named", async (t) => {
  const app = phone(t, normalBuild);
  await app.compare();
  assert.match(app.words(), /^Rapido's fares for one trip$/m);
  assert.match(app.words(), /^Check again$/m);
  const said = () =>
    [
      app.words(),
      ...app.all("Button").map(({ props }) => props.accessibilityLabel),
    ].join("\n");
  assert.doesNotMatch(said(), /compar/i);
  await app.press(/^Change drop/);
  await app.choose("Drop", "Oak Gate");
  assert.match(app.words(), /^See fares$/m);
  assert.doesNotMatch(said(), /compar/i);
  t.mock.timers.reset();
  const three = phone(t);
  await three.compare();
  assert.match(three.words(), /^Compare fares for one trip$/m);
});

test("the normal build: one hidden Rapido load, one honest line each for Ola and Uber", async (t) => {
  const app = phone(t, normalBuild);
  await app.compare();
  const [page, more] = app.all("WebView");
  assert.equal(!!more, false);
  assert.equal(
    page?.props.source.uri,
    "https://m.rapido.bike/unup-home/seo/Lime%20Street%2CBengaluru/Fern%20Park%2CBengaluru?version=v3",
  );
  assert.ok(String(page?.props.injectedJavaScript).includes("thriftto-page"));
  assert.equal(holder(page)?.pointerEvents, "none");
  assert.doesNotMatch(app.words(), /Alder|Birch|Cedar|Test build/);
  for (const name of ["Ola", "Uber"]) {
    assert.ok(
      app.words().includes(`${name} fares aren't available in thriftto yet.`),
    );
    assert.equal(!!app.button(new RegExp(`^${name}`)), false);
  }
  assert.ok(app.searched.every((url) => !url.startsWith(ORIGIN)));
  // The count is kept on the phone, without the trip.
  assert.match(
    [...app.kept.values()].join(),
    /^\{"rapido":\{"times":\[\d+\]\}\}$/,
  );
  // The row opens its page covered, for good in this build.
  await app.say("unup-home", fares([ride("Small Bike", 46, 58)], OWN));
  assert.deepEqual(rows(app), ["Rapido, Small Bike, ₹46–58, Check the places"]);
  await app.press(/^Rapido, Small Bike/);
  await app.covered();
  assert.ok(!!app.page("unup-home"));
  assert.equal(!!app.button(/^Book on/), false);
  assert.match(app.words(), /switched off in this version/);
});

/** Our own view right around a page. */
function holder(page: ReactTestInstance | undefined) {
  let at = page?.parent;
  while (at && typeof at.type !== "string") at = at.parent;
  return at?.props;
}

/** Both native layers of the cover: a window of ours over the page, and a page deaf to touches. */
function assertCovered(app: ReturnType<typeof phone>, what: string) {
  assert.equal(
    app.all("Modal").filter(({ props }) => props.onShow).length,
    1,
    `our window: ${what}`,
  );
  for (const page of app.all("WebView")) {
    const around = holder(page);
    assert.equal(around?.pointerEvents, "none", `deaf: ${what}`);
    assert.equal(
      around?.importantForAccessibility,
      "no-hide-descendants",
      `a screen reader can't press either: ${what}`,
    );
  }
}
const isOpen = (app: ReturnType<typeof phone>) =>
  holder(app.all("WebView")[0])?.pointerEvents === "auto" &&
  app.all("Modal").every(({ props }) => !props.onShow);

const TRIP = { pickup: PLACES[0], drop: PLACES[1] };
async function companyPage(t: TestContext, url = `${ORIGIN}/c/alder`) {
  const app = phone(t);
  await app.show("CompanyPage", {
    id: "alder",
    name: "Alder",
    url,
    trip: TRIP,
    active: true,
    leave() {},
  });
  // The page isn't even made before our window is there.
  assert.equal(app.all("WebView").length, 0);
  await app.covered();
  assert.equal(app.all("WebView").length, 1);
  assertCovered(app, "at first");
  return app;
}
async function lift(app: ReturnType<typeof phone>) {
  assert.ok(await app.press(/^Book on Alder's page/));
  await app.wait(ARM_MS);
  assert.ok(await app.press(/^Yes, let my taps/));
  await app.wait(LIFT_MS);
  assert.ok(isOpen(app));
}

test("the page opens by our button and the confirmation alone, never by one tap or a double tap", async (t) => {
  const app = await companyPage(t);
  await app.wait(60_000);
  assertCovered(app, "left alone");
  assert.ok(await app.press(/^Book on Alder's page/));
  assertCovered(app, "asked");
  assert.match(app.words(), /This can call a real driver\./);
  assert.match(app.words(), /From Lime Street, Old Quarter, Bengaluru/);
  assert.match(app.words(), /To Fern Park, Old Quarter, Bengaluru/);
  // The second half of a double tap finds both buttons off.
  assert.equal(await app.press(/^Yes, let my taps/), false);
  assert.equal(await app.press(/^Keep the page covered/), false);
  await app.wait(ARM_MS - 1);
  assert.equal(await app.press(/^Yes, let my taps/), false);
  await app.wait(1);
  assert.ok(await app.press(/^Yes, let my taps/));
  // A double tap on Yes: the cover is still there for its second half.
  assertCovered(app, "lifting");
  assert.equal(await app.press(/^Yes, let my taps/), false);
  await app.wait(LIFT_MS - 1);
  assertCovered(app, "still lifting");
  await app.wait(1);
  assert.ok(isOpen(app));
});

test("the cover comes back by our button and in the background, and asks everything again", async (t) => {
  const app = await companyPage(t);
  await lift(app);
  await app.press(/^Cover the page again/);
  assertCovered(app, "our button");
  await lift(app);
  await app.background("background");
  assertCovered(app, "background");
  await app.background("active");
  await app.wait(60_000);
  assertCovered(app, "back from the background");
  // In the middle of asking or lifting too.
  await app.press(/^Book on Alder's page/);
  await app.background("background");
  assert.equal(!!app.button(/^Yes, let my taps/), false);
  await app.press(/^Book on Alder's page/);
  await app.wait(ARM_MS);
  await app.press(/^Yes, let my taps/);
  await app.background("inactive");
  await app.wait(60_000);
  assertCovered(app, "background while lifting");
  await lift(app);
  const page = app.all("WebView")[0];
  await act(async () => page?.props.onNavigationStateChange({ url: REAL }));
  assertCovered(app, "the page went elsewhere");
});

test("leaving the page or changing the trip covers it again", async (t) => {
  const app = phone(t);
  await app.compare();
  for (const company of ["alder", "birch", "cedar"])
    await app.say(company, fares([ride("Bike", 62, 71)]));
  await app.press(/^Alder, Bike/);
  await app.covered();
  await lift(app);
  // From an open page Back covers it, and the next one leaves it.
  await app.press(/^Back to the covered page/);
  assert.equal(app.all("WebView").length, 1);
  await app.covered();
  assertCovered(app, "Back");
  await app.wait(ARM_MS);
  await app.press(/^Back to fares/);
  assert.equal(app.all("WebView").length, 0);
  await app.press(/^Alder, Bike/);
  await app.covered();
  assertCovered(app, "opened again");
  await app.press(/^Back to fares/);
  await app.press(/^Change drop/);
  await app.choose("Drop", "Oak Gate");
  await app.ask();
  await app.say("alder", { state: "empty" });
  await app.press(/^Stop reading/);
  await app.press(/^Alder/);
  await app.covered();
  assertCovered(app, "another trip");
});

test("the question shows the tapped fare, and none for a company without one", async (t) => {
  const app = phone(t);
  await app.compare();
  await app.say("alder", fares([ride("Bike", 62, 71), ride("Cab", 190)]));
  await app.say("birch", fares([ride("Auto"), ride("Cab", 210)]));
  await app.say("cedar", { state: "empty" });
  const question = async (tapped: RegExp) => {
    assert.ok(await app.press(tapped));
    await app.covered();
    await app.press(/^Book on/);
    const words = app.words();
    await app.wait(ARM_MS);
    await app.press(/^Close the question/);
    await app.wait(ARM_MS);
    assert.ok(await app.press(/^Back to fares/));
    assert.match(words, /This can call a real driver\./);
    return words.split("\n").filter((line) => /₹|Read |not read/.test(line));
  };
  const [bike, ...more] = await question(/^Alder, Bike/);
  assert.match(bike ?? "", /^Bike · ₹62–71 · Read \d+:\d\d/);
  assert.equal(more.length, 0);
  assert.deepEqual(await question(/^Cedar\. .* Open its page/), []);
  const [cab] = await question(/^Alder, Cab/);
  assert.match(cab ?? "", /^Cab · ₹190 · Read \d+:\d\d/);
  const [auto] = await question(/^Birch, Auto/);
  assert.match(auto ?? "", /^Auto · Fare not read · Read \d+:\d\d/);
  assert.deepEqual(await question(/^Cedar\. .* Open its page/), []);
});

test("a refusal on the covered page is remembered: no load from its row or by a refresh", async (t) => {
  for (const [code, state] of [
    [401, "sign-in"],
    [403, "refused"],
    [429, "too-many"],
  ] as const) {
    const app = phone(t);
    await app.compare();
    for (const company of ["alder", "birch", "cedar"])
      await app.say(company, fares([ride("Bike", 62, 71)]));
    await app.press(/^Alder, Bike/);
    await app.covered();
    await lift(app);
    await act(async () =>
      app
        .page("alder")
        ?.props.onHttpError({ nativeEvent: { statusCode: code } }),
    );
    await app.wait();
    assert.equal(app.all("WebView").length, 0, "closed");
    assertCovered(app, state);
    assert.ok(app.words().includes(WORDS[state]));
    // The cover came by itself, so Back counts only a moment later.
    await app.wait(ARM_MS);
    await app.press(/^Back to fares/);
    await app.press(/^Alder, Bike/);
    await app.covered();
    assert.equal(app.all("WebView").length, 0, "from its row");
    await app.press(/^Back to fares/);
    await app.ask();
    assert.equal(!!app.page("alder"), false, "by a refresh");
    assert.ok(!!app.page("birch"));
    t.mock.timers.reset();
  }
});

test("a slow look after a rest isn't followed by another, and asking again adds nothing", async (t) => {
  const app = phone(t);
  await app.compare();
  for (const company of ["birch", "cedar"])
    await app.say(company, { state: "empty" });
  await app.say("alder", { state: "blocked" });
  await app.wait(REST_MS);
  await app.ask();
  assert.ok(!!app.page("alder"), "one look");
  await app.wait(25_000);
  assert.ok(app.words().includes(WORDS.slow));
  for (let i = 0; i < 3; i++) {
    await app.ask();
    assert.equal(!!app.page("alder"), false);
    await app.wait(25_000);
  }
  // Those taps were no second refusal: two hours after the look comes the next.
  await app.wait(REST_MS);
  await app.ask();
  assert.ok(!!app.page("alder"), "the next look");
});

test("a sign-in, or no fares twice, ends the asking on the screen too", async (t) => {
  const app = phone(t);
  await app.compare();
  const none = { state: "changed", code: "noService" };
  await app.say("alder", { state: "needs-user", why: "sign-in" });
  await app.say("birch", none);
  await app.say("cedar", none);
  assert.ok(app.words().includes(WORDS["no-service"]));
  await app.ask();
  assert.equal(!!app.page("alder"), false);
  assert.ok(app.words().includes(WORDS["sign-in"]));
  await app.say("birch", none);
  await app.say("cedar", fares([ride("Bike", 62, 71)]));
  await app.ask();
  assert.equal(!!app.page("birch"), false);
  assert.ok(app.words().includes(WORDS["no-fares"]));
  assert.ok(!!app.page("cedar"));
});

test("a count the phone can't keep: nothing is loaded, and the screen says so", async (t) => {
  const app = phone(t, normalBuild);
  app.kept.set = () => {
    throw new Error("full");
  };
  await app.compare();
  assert.equal(app.all("WebView").length, 0);
  assert.ok(app.words().includes(WORDS.uncounted));
});

test("a test build refuses to open over a real company's page", async (t) => {
  const app = await companyPage(t, REAL);
  assert.equal(!!app.button(/^Book on/), false);
  assert.match(app.words(), /switched off in this version/);
  await app.wait(60_000);
  assertCovered(app, "a real company");
});

test("a page without a host becomes an empty one, as an iPhone closes the app over it", async (t) => {
  const app = await companyPage(t, "about:blank");
  assert.deepEqual(app.all("WebView")[0]?.props.source, { html: "" });
});

test("at the limit a company's page isn't opened either", async (t) => {
  const app = phone(t);
  await app.compare();
  for (let load = 1; load <= 25; load++) {
    for (const company of ["alder", "birch", "cedar"])
      await app.say(company, fares([ride("Bike", 62, 71)]));
    if (load < 25) await app.ask();
  }
  await app.press(/^Alder, Bike/);
  await app.covered();
  assert.equal(app.all("WebView").length, 0);
  assert.equal(!!app.button(/^Book on/), false);
  assert.ok(app.words().includes(WORDS.limit));
});

/** Neither a page nor a window of ours. */
function nothingOpen(app: ReturnType<typeof phone>, what = "") {
  const count = (type: string) => app.all(type).length;
  assert.deepEqual([count("WebView"), count("Modal")], [0, 0], what);
}
const idle = { active: false };
const shown = { active: true };

test("Stop, or Android's Back, closes the page and our window at once, and a late answer is nobody's", async (t) => {
  for (const way of ["Stop", "Back"]) {
    const app = phone(t);
    await app.compare();
    assert.match(app.words(), /Reading fares from Alder, Birch, Cedar…/);
    await app.say("birch", fares([ride("Auto", 95, 110)]));
    const late = app.page("alder")?.props;
    if (way === "Stop") await app.press(/^Stop reading/);
    else await act(async () => app.all("Modal")[0]?.props.onRequestClose());
    nothingOpen(app);
    await act(async () =>
      late?.onMessage({
        nativeEvent: {
          url: late.source.uri,
          data: JSON.stringify({
            type: "thriftto-page",
            answer: fares([ride("Bike", 62, 71)]),
          }),
        },
      }),
    );
    await app.wait(60_000);
    assert.deepEqual(rows(app), ["Birch, Auto, ₹95–110"]);
    assert.equal(app.words().split(WORDS.stopped).length - 1, 2);
    t.mock.timers.reset();
  }
});

test("our window goes after 25 seconds, whatever still hangs", async (t) => {
  for (const hangs of ["the count", "the look-up", "our window"]) {
    const app = phone(t, normalBuild);
    if (hangs === "the count") app.net.count = new Promise(() => {});
    if (hangs === "the look-up") app.net.lookUp = new Promise(() => {});
    if (hangs === "our window") {
      await app.show("Rides", shown);
      await app.choose("Pickup", "Lime Street");
      await app.choose("Drop", "Fern Park");
      await app.press(/^See fares/);
    } else await app.compare();
    if (hangs === "the look-up")
      await app.say("unup-home", fares([ride("Bike", 62, 71)]));
    await app.wait(24_999);
    assert.equal(app.all("Modal").length, 1, hangs);
    await app.wait(1);
    nothingOpen(app, hangs);
    assert.ok(app.words().includes(WORDS.slow), hangs);
    t.mock.timers.reset();
  }
});

test("another tab during a reading ends it: no window over that tab, no page, nothing later", async (t) => {
  let found = () => {};
  for (const moment of ["asked", "reading", "looking up"]) {
    const app = phone(t);
    app.net.lookUp = new Promise((resolve) => {
      found = resolve;
    });
    await app.show("Rides", shown);
    await app.choose("Pickup", "Lime Street");
    await app.choose("Drop", "Fern Park");
    await app.press(/^Compare fares/);
    if (moment !== "asked") await app.covered();
    if (moment === "looking up")
      await app.say("alder", fares([ride("Bike", 62, 71)]));
    await app.tab("Rides", idle);
    nothingOpen(app, moment);
    found();
    await app.wait(60_000);
    await app.tab("Rides", shown);
    await app.wait(60_000);
    nothingOpen(app, moment);
    assert.equal(app.words().split(WORDS.stopped).length - 1, 3, moment);
    await app.ask();
    assert.equal(app.all("WebView").length, 3, moment);
    t.mock.timers.reset();
  }
});

test("trip and fares are still there after another tab", async (t) => {
  const app = phone(t);
  await app.compare();
  for (const company of ["alder", "birch", "cedar"])
    await app.say(company, fares([ride("Bike", 62, 71)]));
  const before = app.words();
  assert.equal(rows(app).length, 3);
  await app.tab("Rides", idle);
  await app.wait(600_000);
  await app.tab("Rides", shown);
  assert.equal(
    app.words(),
    before.replaceAll("Seen just now", "Seen 10 min ago"),
  );
});

test("a place typed just before another tab is chosen is searched only when Rides is back", async (t) => {
  const app = phone(t);
  await app.show("Rides", shown);
  await act(async () =>
    app.all("TextInput")[0]?.props.onChangeText("Lime Street"),
  );
  await app.tab("Rides", idle);
  await app.wait(60_000);
  assert.deepEqual(app.searched, []);
  await app.tab("Rides", shown);
  await app.wait(400);
  assert.equal(app.searched.length, 1);
  assert.ok(app.button(/^Choose Lime Street/));
});

/** Nothing of ours lies over the page, so our view around it must keep it out of reach. */
function assertAway(around: Props | undefined, ios: boolean, what: string) {
  assert.equal(around?.pointerEvents, "none", what);
  assert.equal(around?.importantForAccessibility, "no-hide-descendants", what);
  assert.equal(around?.accessibilityElementsHidden, true, what);
  // Android gives keys to every view on display. An iPhone throws away a page that isn't.
  const { display, opacity } = Object.assign(
    {},
    ...[around?.style].flat().filter((style) => !!style),
  );
  assert.deepEqual(
    [display, opacity],
    ios ? [undefined, 0] : ["none", undefined],
    what,
  );
}

test("another tab at any moment: the page stays, out of reach, with no window of ours; back, it is covered", async (t) => {
  for (const ios of [false, true])
    for (const moment of ["covered", "asking", "lifting", "open"]) {
      const app = phone(t, madeUpBuild, ios);
      const props = {
        id: "alder",
        name: "Alder",
        url: `${ORIGIN}/c/alder`,
        trip: TRIP,
        leave() {},
      };
      await app.show("CompanyPage", { ...props, ...shown });
      await app.covered();
      if (moment === "open") await lift(app);
      else if (moment !== "covered") {
        await app.press(/^Book on Alder's page/);
        await app.wait(ARM_MS);
        if (moment === "lifting") await app.press(/^Yes, let my taps/);
      }
      const page = app.all("WebView")[0];
      await app.tab("CompanyPage", { ...props, ...idle });
      assert.equal(app.all("Modal").length, 0, moment);
      assertAway(holder(app.all("WebView")[0]), ios, moment);
      await app.wait(60_000);
      assert.equal(app.all("Modal").length, 0, moment);
      await app.tab("CompanyPage", { ...props, ...shown });
      assertAway(
        holder(app.all("WebView")[0]),
        ios,
        `${moment}, before our window is back`,
      );
      await app.covered();
      assertCovered(app, moment);
      assert.equal(holder(app.all("WebView")[0])?.style.flat(9).at(-1), false);
      assert.ok(app.button(/^Book on Alder's page/), "asks everything again");
      assert.ok(
        app.all("WebView")[0] === page,
        "the same page, not loaded again",
      );
      t.mock.timers.reset();
    }
});

test("a company's page not yet loaded when another tab is chosen isn't loaded there", async (t) => {
  let counted = () => {};
  const app = phone(t, normalBuild);
  await app.compare();
  await app.say("unup-home", fares([ride("Bike", 62, 71)]));
  await app.press(/^Rapido, Bike/);
  await app.tab("Rides", idle);
  await app.wait(60_000);
  nothingOpen(app);
  await app.tab("Rides", shown);
  await app.covered();
  assert.ok(app.page("unup-home"));
  t.mock.timers.reset();
  // The count is asked, and answers only when Groceries is on the screen.
  const slow = phone(t, normalBuild);
  slow.net.count = new Promise((resolve) => {
    counted = resolve;
  });
  const props = { id: "rapido", name: "Rapido", url: REAL, trip: TRIP };
  await slow.show("CompanyPage", { ...props, ...shown });
  await slow.covered();
  await slow.tab("CompanyPage", { ...props, ...idle });
  counted();
  await slow.wait(60_000);
  nothingOpen(slow);
  await slow.tab("CompanyPage", { ...props, ...shown });
  await slow.covered();
  assert.ok(slow.page("unup-home"));
});

test("Android's Back covers an open page, then leaves it for the fares, and is not ours on another tab", async (t) => {
  const app = phone(t);
  await app.compare();
  for (const company of ["alder", "birch", "cedar"])
    await app.say(company, fares([ride("Bike", 62, 71)]));
  assert.equal(await app.back(), undefined, "the app's own");
  await app.press(/^Alder, Bike/);
  await app.covered();
  await lift(app);
  await app.tab("Rides", idle);
  assert.equal(await app.back(), undefined, "another tab");
  assert.equal(app.all("WebView").length, 1);
  await app.tab("Rides", shown);
  await app.covered();
  await lift(app);
  await app.back();
  // The second half of a double Back, before our window is there to take it.
  await app.back();
  assert.equal(app.all("WebView").length, 1);
  await app.covered();
  assertCovered(app, "Back");
  await app.wait(ARM_MS);
  await act(async () => app.all("Modal")[0]?.props.onRequestClose());
  assert.equal(app.all("WebView").length, 0);
  assert.equal(rows(app).length, 3);
});

const MINUTE = 60_000;
/** Away for a while: on another tab, or with the whole app in the background. */
async function away(
  t: TestContext,
  app: ReturnType<typeof phone>,
  way: string,
  ms: number,
) {
  if (way === "the tab") {
    await app.tab("Rides", idle);
    await app.wait(ms);
    await app.tab("Rides", shown);
  } else {
    // A phone stops our timers there. No wait after it either: that would run the late ones.
    await app.background("background");
    t.mock.timers.setTime(Date.now() + ms);
    await app.background("active");
  }
}

test("fares read over half an hour ago are gone on coming back, and nothing loads for it", async (t) => {
  for (const way of ["the tab", "the app"]) {
    const app = phone(t);
    await app.compare();
    await app.say("alder", fares([ride("Bike", 62, 71)]));
    await app.say("birch", fares([ride("Bike", 90, 99)]));
    await app.say("cedar", { state: "empty" });
    await away(t, app, way, 29 * MINUTE);
    assert.equal(rows(app).length, 2, way);
    assert.equal(app.words().split("Seen 29 min ago").length - 1, 2, way);
    assert.match(app.words(), /Lowest shown/);
    // 31 minutes after the reading, two after the last visit.
    await away(t, app, way, 2 * MINUTE);
    assert.deepEqual(rows(app), [], way);
    assert.doesNotMatch(app.words(), /₹|Lowest|No fares|pickup:/);
    assert.match(app.words(), /Lime Street[\s\S]*Fern Park/);
    assert.match(app.words(), /^Compare fares$/m);
    await app.wait(MINUTE);
    nothingOpen(app, way);
    // By the person's own tap.
    await app.ask();
    assert.equal(app.all("WebView").length, 3);
    t.mock.timers.reset();
  }
});

test("the question drops a fare that grew old, and keeps the trip", async (t) => {
  for (const way of ["the app", "the tab", "left open"]) {
    const app = await fared(t);
    await app.press(/^Alder, Bike/);
    await app.covered();
    await app.press(/^Book on/);
    assert.match(app.words(), /^Bike · ₹62–71 · Read /m, way);
    if (way === "left open") await app.wait(31 * MINUTE);
    else {
      await away(t, app, way, 31 * MINUTE);
      if (way === "the tab") await app.covered();
      assert.ok(await app.press(/^Book on/), way);
    }
    assert.match(app.words(), /This can call a real driver\./, way);
    assert.doesNotMatch(app.words(), /₹|Read /, way);
    assert.match(app.words(), /From Lime Street[\s\S]*To Fern Park/, way);
    t.mock.timers.reset();
  }
});

test("a line says that old fares were removed, until the next search or trip", async (t) => {
  const removed = /^Fares older than 30 minutes were removed\.$/m;
  const app = await fared(t);
  assert.doesNotMatch(app.words(), removed);
  await app.wait(31 * MINUTE);
  assert.match(app.words(), removed);
  await app.ask();
  assert.doesNotMatch(app.words(), removed, "a new search");
  for (const company of ALL)
    await app.say(company, fares([ride("Bike", 62, 71)]));
  assert.doesNotMatch(app.words(), removed, "its fares");
  await app.wait(31 * MINUTE);
  assert.match(app.words(), removed);
  await app.press(/^Change drop/);
  await app.choose("Drop", "Oak Gate");
  assert.doesNotMatch(app.words(), removed, "a new trip");
});

/** How often the phone's own count says Rapido's page was loaded. */
const counted = (app: ReturnType<typeof phone>): number =>
  JSON.parse(app.kept.get("thriftto-ride-loads") ?? "{}").rapido?.times
    .length ?? 0;

test("an open page is counted as one load, however often its window comes back", async (t) => {
  const app = phone(t, normalBuild);
  await app.compare();
  await app.say("unup-home", fares([ride("Bike", 62, 71)]));
  assert.equal(counted(app), 1, "the reading");
  await app.press(/^Rapido, Bike/);
  await app.covered();
  assert.equal(counted(app), 2);
  await app.tab("Rides", idle);
  await app.tab("Rides", shown);
  await app.covered();
  assert.ok(!!app.page("unup-home"));
  assert.equal(counted(app), 2);
});

test("a company's page stays as it is while the fares behind it go", async (t) => {
  for (const way of ["the tab", "the app"]) {
    const app = phone(t, normalBuild);
    await app.compare();
    await app.say("unup-home", fares([ride("Bike", 62, 71)]));
    await app.press(/^Rapido, Bike/);
    await app.covered();
    assert.equal(counted(app), 2);
    await away(t, app, way, 31 * MINUTE);
    // A new window over the same page, after another tab.
    if (way === "the tab") await app.covered();
    assert.ok(!!app.page("unup-home"), way);
    assert.equal(counted(app), 2, way);
    await app.press(/^Back to fares/);
    assert.deepEqual(rows(app), [], way);
    assert.match(app.words(), /^See fares$/m);
    nothingOpen(app, way);
    t.mock.timers.reset();
  }
});

/** The ways a company's page can fail to be there, as the web view reports them. */
const FAILURES: [
  way: string,
  words: RegExp,
  happen: (page: ReactTestInstance["props"]) => void,
][] = [
  [
    "offline",
    /Couldn't reach Alder's page\. Check your connection\./,
    (page) => page.onError?.({ nativeEvent: { url: page.source.uri } }),
  ],
  ...[500, 404].map((statusCode): (typeof FAILURES)[number] => [
    `HTTP ${statusCode}`,
    /Alder's page isn't working right now\./,
    (page) => page.onHttpError?.({ nativeEvent: { statusCode } }),
  ]),
  [
    "a stopped page process on Android",
    /Alder's page isn't working right now\./,
    (page) => page.onRenderProcessGone?.({ nativeEvent: {} }),
  ],
  [
    "a stopped page process on iPhone",
    /Alder's page isn't working right now\./,
    (page) => page.onContentProcessDidTerminate?.({ nativeEvent: {} }),
  ],
];
async function fail(
  app: ReturnType<typeof phone>,
  happen: (page: ReactTestInstance["props"]) => void,
) {
  const page = app.all("WebView")[0];
  assert.ok(page, "a page to fail");
  await act(async () => happen(page.props));
  await app.wait();
}
const offline = FAILURES[0]?.[2] as (page: ReactTestInstance["props"]) => void;

for (const [way, words, happen] of FAILURES)
  test(`a company's page, ${way}: it goes, our words stand, and only a tap asks again`, async (t) => {
    const app = await companyPage(t);
    assert.ok(!!app.button(/^Book on/));
    await fail(app, happen);
    // No web view, so none of the library's own words.
    assert.equal(app.all("WebView").length, 0);
    assert.match(app.words(), words);
    assert.doesNotMatch(app.words(), /Fare|switched off|Covered:/);
    assert.equal(!!app.button(/^(Book on|Yes,)/), false);
    await app.wait(3_600_000);
    assert.equal(app.all("WebView").length, 0, "never by itself");
    assert.ok(await app.press(/^Try again/));
    assert.equal(app.all("WebView").length, 1);
    assertCovered(app, "tried again");
    assert.ok(!!app.button(/^Book on/));
    assert.equal(!!app.button(/^Try again/), false);
  });

test("a page that fails while it is open, or asked about, is covered", async (t) => {
  const app = await companyPage(t);
  await lift(app);
  await fail(app, offline);
  assert.equal(app.all("WebView").length, 0);
  assert.equal(isOpen(app), false);
  // Our window is back, with our words.
  await app.covered();
  assert.match(app.words(), /Couldn't reach Alder's page/);
  assert.ok(await app.press(/^Try again/));
  assertCovered(app, "after an open page");
  await app.press(/^Book on Alder's page/);
  await fail(app, offline);
  assert.equal(!!app.button(/^Yes,/), false);
  assert.doesNotMatch(app.words(), /real driver/);
});

test("Try again is one counted load for one tap, and the limit still holds", async (t) => {
  const app = phone(t, normalBuild);
  await app.compare();
  await app.say("unup-home", fares([ride("Bike", 62, 71)]));
  await app.press(/^Rapido, Bike/);
  await app.covered();
  await fail(app, offline);
  assert.equal(counted(app), 2);
  assert.ok(await app.press(/^Try again/));
  assert.equal(counted(app), 3);
  assert.ok(!!app.page("unup-home"));
  while (counted(app) < 25) {
    await fail(app, offline);
    assert.ok(await app.press(/^Try again/));
  }
  await fail(app, offline);
  assert.ok(await app.press(/^Try again/));
  assert.equal(counted(app), 25);
  assert.equal(app.all("WebView").length, 0);
  assert.ok(app.words().includes(WORDS.limit));
  assert.equal(!!app.button(/^Try again/), false);
});

test("a refusal where booking is allowed: no Try again, and nothing says it is switched off", async (t) => {
  for (const [statusCode, state] of [
    [401, "sign-in"],
    [403, "refused"],
    [429, "too-many"],
  ] as const) {
    const app = await companyPage(t);
    await fail(app, (page) =>
      page.onHttpError({ nativeEvent: { statusCode } }),
    );
    assert.equal(app.all("WebView").length, 0);
    assert.ok(app.words().includes(WORDS[state]), state);
    assert.equal(!!app.button(/^(Try again|Book on)/), false);
    assert.doesNotMatch(app.words(), /switched off/);
    t.mock.timers.reset();
  }
});

test("a page whose process stops while it is read says so, on both phones", async (t) => {
  for (const event of ["onRenderProcessGone", "onContentProcessDidTerminate"]) {
    const app = phone(t);
    await app.compare();
    await act(async () => app.page("alder")?.props[event]?.({}));
    await app.wait();
    assert.equal(!!app.page("alder"), false, event);
    assert.ok(app.words().includes(WORDS.changed), event);
    t.mock.timers.reset();
  }
});

const ALL = ["alder", "birch", "cedar"];
/** Three companies, a fare each. */
async function fared(t: TestContext) {
  const app = phone(t);
  await app.compare();
  for (const company of ALL)
    await app.say(company, fares([ride("Bike", 62, 71)]));
  return app;
}

test('"Seen" moves on by itself, loads nothing, and ends with the half hour', async (t) => {
  const app = await fared(t);
  assert.match(app.words(), /^Seen just now$/m);
  await app.wait(2 * MINUTE);
  assert.match(app.words(), /^Seen 2 min ago$/m);
  assert.doesNotMatch(app.words(), /just now/);
  nothingOpen(app);
  await app.wait(28 * MINUTE);
  assert.equal(rows(app).length, 3);
  await app.wait(MINUTE);
  assert.deepEqual(rows(app), []);
  assert.doesNotMatch(app.words(), /₹|Seen |pickup:/);
  assert.match(app.words(), /^Compare fares$/m);
  nothingOpen(app);
});

test("half an hour on a company's page: its Back shows no old fares", async (t) => {
  for (const way of ["our arrow", "Android's Back"]) {
    const app = await fared(t);
    await app.press(/^Alder, Bike/);
    await app.covered();
    // Between two ticks of our timer: Back itself looks at the age.
    t.mock.timers.setTime(Date.now() + 31 * MINUTE);
    if (way === "our arrow")
      await act(async () => app.button(/^Back to fares/)?.props.onPress());
    else await app.back();
    assert.deepEqual(rows(app), [], way);
    assert.doesNotMatch(app.words(), /₹|Lowest|pickup:/, way);
    t.mock.timers.reset();
  }
});

test("an answer that waited out the half hour with a frozen app is no fare", async (t) => {
  const app = phone(t);
  let found = () => {};
  app.net.lookUp = new Promise((resolve) => {
    found = resolve;
  });
  await app.compare();
  await app.say("alder", fares([ride("Bike", 62, 71)]));
  // The clock moves, and no timer of ours has run.
  t.mock.timers.setTime(Date.now() + 31 * MINUTE);
  found();
  await app.wait();
  assert.deepEqual(rows(app), []);
  assert.doesNotMatch(app.words(), /₹/);
});

test("back from a company's page the list stands where it was left; a new search or trip starts at the top", async (t) => {
  const app = await fared(t);
  const list = () => app.all("ScrollView")[0]?.props;
  const scroll = (y: number) =>
    act(async () =>
      list()?.onScroll?.({ nativeEvent: { contentOffset: { x: 0, y } } }),
    );
  const visit = async (way: string) => {
    await app.press(/^Alder/);
    await app.covered();
    if (way === "our arrow") await app.press(/^Back to fares/);
    else await app.back();
  };
  for (const [way, y] of [
    ["our arrow", 420],
    ["Android's Back", 180],
  ] as const) {
    await scroll(y);
    await visit(way);
    assert.deepEqual(list()?.contentOffset, { x: 0, y }, way);
  }
  await scroll(420);
  await app.press(/^Alder/);
  await app.covered();
  await app.wait(31 * MINUTE);
  await app.press(/^Back to fares/);
  assert.deepEqual(rows(app), []);
  assert.deepEqual(list()?.contentOffset, { x: 0, y: 0 }, "its fares are gone");
  app.scrolled.length = 0;
  await app.ask();
  assert.deepEqual(app.scrolled, [{ y: 0, animated: false }], "a new search");
  for (const company of ALL)
    await app.say(company, fares([ride("Bike", 62, 71)]));
  await visit("our arrow");
  assert.deepEqual(list()?.contentOffset, { x: 0, y: 0 }, "a new search");
  await scroll(300);
  await app.press(/^Change drop/);
  await app.choose("Drop", "Oak Gate");
  await app.ask();
  await app.press(/^Stop reading/);
  await visit("our arrow");
  assert.deepEqual(list()?.contentOffset, { x: 0, y: 0 }, "a new trip");
});

test("one company's name and the note stand once; a screen reader hears both on every row", async (t) => {
  const app = phone(t);
  await app.compare();
  const list = [ride("Bike", 62, 71), ride("Auto", 95), ride("Van")];
  await app.say("alder", fares(list, OWN));
  await app.say("birch", { state: "empty" });
  await app.say("cedar", { state: "empty" });
  const lines = () => app.words().split("\n");
  const times = (line: string) => lines().filter((it) => it === line).length;
  assert.equal(times("Alder"), 1);
  assert.equal(times(CHECK), 1);
  // Beside the two addresses, with the name over the fares.
  assert.ok(lines().indexOf("Alder") < lines().indexOf("₹62–71"));
  assert.equal(
    lines()[lines().indexOf(CHECK) + 1],
    `Alder's pickup: ${OWN.pickup}`,
  );
  assert.deepEqual(rows(app), [
    "Alder, Bike, ₹62–71, Check the places",
    "Alder, Auto, ₹95, Check the places",
    "Alder, Van, Fare not read",
  ]);
  // With a second company each row names its own again.
  await app.ask();
  await app.say("alder", fares(list, OWN));
  await app.say("birch", fares([ride("Cab", 80, 85)], OWN));
  await app.say("cedar", { state: "empty" });
  assert.equal(times("Alder"), 3);
  assert.equal(times(CHECK), 3);
});

test("nothing chosen, the same place, and nothing read: the screen names the next step", async (t) => {
  const app = phone(t);
  await app.show("Rides", shown);
  assert.match(app.words(), /^Choose a pickup and a drop to see fares\.$/m);
  await app.choose("Pickup", "Lime Street");
  await app.choose("Drop", "Lime Street");
  assert.match(app.words(), /same place\. Change one of them\./);
  assert.equal(!!app.button(/^(Compare|Check|Try)/), false);
  await app.press(/^Change drop/);
  await app.choose("Drop", "Fern Park");
  await app.ask();
  await app.say("alder", { state: "empty" });
  await app.say("birch", { state: "blocked" });
  await app.say("cedar", { state: "empty" });
  // Nothing was read: it is tried again. With fares on the screen they are checked.
  assert.ok(!!app.button(/^Try again/));
  assert.equal(!!app.button(/^Check again/), false);
  await app.ask();
  await app.say("alder", fares([ride("Bike", 62, 71)]));
  await app.say("cedar", { state: "empty" });
  assert.ok(!!app.button(/^Check again/));
  assert.equal(!!app.button(/^Try again/), false);
});
