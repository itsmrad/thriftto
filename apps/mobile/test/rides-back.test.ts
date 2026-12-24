import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { type ComponentType, createElement, useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { parse } from "../../../packages/capture/test/ride-page.ts";
import { ARM_MS, LIFT_MS } from "../rides/cover.ts";
import { WORDS } from "../rides/fares.ts";
import { HOUR_LOADS } from "../rides/loads.ts";
import {
  BOOK_MS,
  FOUND_MS,
  madeUpServer,
  SIGN_IN_MS,
} from "../rides/made-up/server.mjs";
import { createRunning, RIDE_MS } from "../rides/running.ts";
import { RIDES_ON } from "../rides/switch.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const START = 1_800_000_000_000;
const KEY = "thriftto-rides-running-made-up";
const ORIGIN = "http://127.0.0.1:9456";
/** thriftto can't know any of this. */
const FORBIDDEN = /driver|booked|found|arriv|on (?:its|the) way|is running/i;

type Props = Record<string, unknown>;

/** The row, the page and what is kept, with the Rides switch as given. */
async function bundle(on: boolean) {
  const result = await build({
    stdin: {
      contents:
        'export { Running } from "./Running.tsx"; export { CompanyPage } from "./CompanyPage.tsx"; export { running, loads } from "./memory.ts";',
      resolveDir: fileURLToPath(new URL("../rides", import.meta.url)),
      loader: "ts",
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
        setup({ onLoad, onResolve }) {
          onResolve(
            {
              filter:
                /^(react|react\/.*|react-native.*|@react-native-async-storage\/.*|\.\.\/ui)$/,
            },
            ({ path }) => ({ path, external: true }),
          );
          onLoad({ filter: /rides\/switch\.ts$/ }, () => ({
            contents: `export const RIDES_ON = ${on};`,
          }));
        },
      },
    ],
  });
  return result.outputFiles[0]?.text ?? "";
}
const [onBuild, offBuild] = [await bundle(true), await bundle(false)];

/** What the phone keeps. It outlives the app. */
function disk(entry?: string) {
  const kept = new Map<string, string>(
    entry === undefined ? [] : [[KEY, entry]],
  );
  return Object.assign(kept, { reads: 0, broken: false, stuck: false });
}
type Disk = ReturnType<typeof disk>;

const clock = (t: TestContext) =>
  t.mock.timers.enable({
    apis: ["setInterval", "setTimeout", "Date"],
    now: START,
  });

/** What the Rides screen does with the two: the row, or in its place the page it opens. */
function Tab({
  Running,
  CompanyPage,
  trip,
}: {
  Running: ComponentType<Props>;
  CompanyPage: ComponentType<Props>;
  trip: object | undefined;
}) {
  const [page, setPage] = useState(!!trip);
  return page
    ? createElement(CompanyPage, {
        id: "alder",
        name: "Alder",
        url: `${ORIGIN}/c/alder`,
        trip,
        active: true,
        leave: () => setPage(false),
      })
    : createElement(Running, {
        companies: [{ id: "alder", name: "Alder" }],
        active: true,
        open: () => setPage(true),
      });
}

/** The app, started cold: nothing in it but what the phone keeps. */
async function start(
  t: TestContext,
  kept: Disk,
  code = onBuild,
  first: Props = {},
) {
  const modules: Props = {
    "react-native": {
      ...Object.fromEntries(
        ["Modal", "ScrollView", "Text", "TextInput", "View"].map((name) => [
          name,
          name,
        ]),
      ),
      AppState: { addEventListener: () => ({ remove() {} }) },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
      StyleSheet: { create: Object, hairlineWidth: 1 },
    },
    "react-native-webview": { WebView: "WebView" },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@react-native-async-storage/async-storage": {
      getItem: async (key: string) => {
        if (key === KEY) kept.reads += 1;
        return kept.get(key) ?? null;
      },
      setItem: async (key: string, value: string) => {
        if (kept.broken) throw new Error("full");
        if (kept.stuck) await new Promise(() => {});
        kept.set(key, value);
      },
    },
    "../ui": {
      Button: "Button",
      Icon: () => null,
      design: {},
      palette: {},
    },
  };
  const module = { exports: {} as Props };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (id: string) => modules[id] ?? require(id),
  );
  const Running = module.exports.Running as ComponentType<Props>;
  const CompanyPage = module.exports.CompanyPage as ComponentType<Props>;
  const running = module.exports.running as ReturnType<typeof createRunning>;
  const loads = module.exports.loads as {
    take: (id: string) => Promise<unknown>;
  };
  const opened: string[] = [];
  const props = {
    companies: [
      { id: "uber", name: "Uber" },
      { id: "rapido", name: "Rapido" },
    ],
    active: true,
    open: (id: string) => opened.push(id),
  };
  let tree: ReactTestRenderer | undefined;
  const close = () => act(async () => tree?.unmount());
  t.after(close);
  const all = (type: string) =>
    tree?.root.findAll((node) => (node.type as unknown) === type) ?? [];
  const self = {
    running,
    loads,
    opened,
    close,
    /**
     * The Rides tab: the row, or in its place the start page the row opens. `trip`: that page with
     * a trip, from the first moment.
     */
    async rides(trip?: object) {
      await close();
      await act(async () => {
        tree = create(createElement(Tab, { Running, CompanyPage, trip }));
      });
      if (trip) await self.window();
    },
    /** Our window is on the screen now. */
    async window() {
      const [window] = all("Modal");
      assert.ok(window, "covered");
      await act(async () => window.props.onShow());
      await self.wait(0);
    },
    pages: () => all("WebView"),
    isOpen: () => all("WebView").length === 1 && !all("Modal").length,
    texts: () =>
      all("Text")
        .map(({ props }) => [props.children].flat(9).filter(Boolean).join(""))
        .join("\n"),
    async ask() {
      await self.press("Book on Alder's page");
      await self.wait(ARM_MS);
    },
    async lift() {
      await self.ask();
      await self.press("Yes, let my taps");
      await self.wait(LIFT_MS);
      assert.ok(self.isOpen(), "open");
    },
    async cover() {
      await self.press("Cover the page again");
      await self.window();
      await self.wait(ARM_MS);
    },
    /** The Rides tab with no company's page on it. */
    async show(more: Props = {}) {
      await close();
      await act(async () => {
        tree = create(createElement(Running, { ...props, ...more }));
      });
    },
    wait: (ms: number) =>
      act(async () => {
        t.mock.timers.tick(ms);
        for (let i = 0; i < 40; i++) await Promise.resolve();
      }),
    lines: () =>
      all("Text")
        .map(({ props }) => [props.children].flat().join(""))
        .filter((line) => line.startsWith("Your ride")),
    words: () =>
      [
        ...all("Text").map(({ props }) => [props.children].flat().join("")),
        ...all("Button").map(({ props }) => props.accessibilityLabel),
      ].join("\n"),
    async press(label: string) {
      const button = all("Button").find(({ props }) =>
        props.accessibilityLabel.startsWith(label),
      );
      assert.ok(button, label);
      await act(async () => button.props.onPress());
    },
  };
  await self.show(first);
  return self;
}
const line = (name: string) => `Your ride at ${name} may still be running`;

test("rides are still off", () => assert.equal(RIDES_ON, false));

test("only the company and the time are kept", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept);
  assert.deepEqual(app.lines(), []);
  await app.running.note("uber");
  assert.deepEqual([...kept], [[KEY, JSON.stringify({ uber: START })]]);
});

test("the way back is there after leaving the page, and after a cold start", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept);
  await app.running.note("uber");
  await app.show();
  assert.deepEqual(app.lines(), [line("Uber")]);
  const again = await start(t, kept);
  assert.deepEqual(again.lines(), [line("Uber")]);
  await again.press("Open Uber's page");
  assert.deepEqual(again.opened, ["uber"]);
  assert.deepEqual(again.lines(), [line("Uber")], "opening it says nothing");
});

test("two companies: a line each, the one opened last on top", async (t) => {
  clock(t);
  const app = await start(t, disk());
  await app.running.note("uber");
  await app.wait(1000);
  await app.running.note("rapido");
  await app.show();
  assert.deepEqual(app.lines(), [line("Rapido"), line("Uber")]);
  await app.wait(1000);
  await app.running.note("uber");
  await app.show();
  assert.deepEqual(app.lines(), [line("Uber"), line("Rapido")]);
});

test("Hide takes one line away for good, and a double tap no more than one", async (t) => {
  clock(t);
  const kept = disk(JSON.stringify({ uber: START, rapido: START - 1 }));
  const app = await start(t, kept);
  await app.press("Hide");
  assert.deepEqual(app.lines(), [line("Rapido")]);
  await app.press("Hide");
  assert.deepEqual(app.lines(), [line("Rapido")], "the second half of it");
  assert.deepEqual((await start(t, kept)).lines(), [line("Rapido")]);
  await app.wait(ARM_MS);
  await app.press("Hide");
  assert.deepEqual(app.lines(), []);
  assert.deepEqual((await start(t, kept)).lines(), []);
});

test("it goes by itself 6 hours after the page last took taps", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept);
  await app.running.note("uber");
  await app.wait(RIDE_MS / 2);
  await app.running.note("uber");
  await app.show();
  await app.wait(RIDE_MS - 1);
  assert.deepEqual(app.lines(), [line("Uber")], "counted from the last time");
  // Nobody touches anything: the row looks again by itself.
  await app.wait(20_000);
  assert.deepEqual(app.lines(), []);
  assert.deepEqual((await start(t, kept)).lines(), []);
});

test("a future time or an unreadable entry counts as gone, and the others stay", async (t) => {
  clock(t);
  for (const entry of ["", "{", "null", "7", '"uber"', "[]", '{"uber":null}'])
    assert.deepEqual((await start(t, disk(entry))).lines(), [], entry);
  for (const at of [
    START + 1,
    "soon",
    String(START),
    null,
    {},
    START - RIDE_MS,
  ]) {
    const app = await start(
      t,
      disk(JSON.stringify({ uber: at, rapido: START })),
    );
    assert.deepEqual(app.lines(), [line("Rapido")], String(at));
  }
});

test("a write that fails loses the line only for the next start", async (t) => {
  clock(t);
  const kept = disk();
  kept.broken = true;
  const app = await start(t, kept);
  await app.running.note("uber");
  await app.show();
  assert.deepEqual(app.lines(), [line("Uber")]);
  kept.broken = false;
  await app.running.note("rapido");
  assert.deepEqual(
    new Set((await start(t, kept)).lines()),
    new Set([line("Uber"), line("Rapido")]),
    "a later write works",
  );
});

test("what happens before the phone has answered wins over what it kept", async (t) => {
  clock(t);
  let answer = (_: string) => {};
  const written: string[] = [];
  const running = createRunning(
    {
      read: () => new Promise((done) => (answer = done)),
      write: async (value) => written.push(value),
    },
    true,
  );
  const both = [running.note("uber"), running.forget("rapido")];
  assert.deepEqual(running.list(), ["uber"], "at once");
  answer(JSON.stringify({ uber: 1, rapido: START, ola: START - 1 }));
  await Promise.all(both);
  assert.deepEqual(running.list(), ["uber", "ola"]);
  assert.equal(written.at(-1), JSON.stringify({ uber: START, ola: START - 1 }));
});

test("a read that fails is tried again", async () => {
  const answers = [null, JSON.stringify({ uber: Date.now() })];
  const running = createRunning(
    {
      read: async () => answers.shift() ?? Promise.reject(new Error("busy")),
      write: async () => {},
    },
    true,
  );
  await running.load();
  assert.deepEqual(running.list(), []);
  await running.load();
  assert.deepEqual(running.list(), ["uber"]);
});

test("a company that can't be opened gets no line", async (t) => {
  clock(t);
  const app = await start(
    t,
    disk(JSON.stringify({ uber: START, closed: START })),
  );
  assert.deepEqual(app.lines(), [line("Uber")]);
});

test("behind another tab nothing is read", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept, onBuild, { active: false });
  await app.wait(60_000);
  assert.equal(kept.reads, 0);
  await app.show();
  assert.equal(kept.reads, 1);
});

test("with the switch off nothing is read, kept or shown", async (t) => {
  clock(t);
  const kept = disk(JSON.stringify({ uber: START }));
  const app = await start(t, kept, offBuild);
  await app.running.note("rapido");
  await app.show();
  assert.deepEqual(app.lines(), []);
  assert.equal(kept.reads, 0);
  assert.equal(kept.get(KEY), JSON.stringify({ uber: START }));
});

test("it only ever says may", async (t) => {
  clock(t);
  const app = await start(
    t,
    disk(JSON.stringify({ uber: START, rapido: START })),
  );
  assert.equal(app.lines().length, 2);
  assert.doesNotMatch(app.words(), FORBIDDEN);
});

const TRIP = {
  pickup: { name: "Lime Street", area: "Old Quarter", city: "Bengaluru" },
  drop: { name: "Fern Park", area: "Old Quarter", city: "Bengaluru" },
};
const ALDER = line("Alder");

test("a page's company is kept once the warning is confirmed, before a tap can reach the page", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept);
  await app.rides(TRIP);
  await app.ask();
  assert.equal(kept.get(KEY), undefined, "not for a question");
  await app.press("Yes, let my taps");
  assert.equal(app.isOpen(), false);
  assert.deepEqual(
    [...kept],
    [[KEY, JSON.stringify({ alder: Date.now() })]],
    "no trip, no fare, no address",
  );
  await app.wait(LIFT_MS);
  assert.ok(app.isOpen());
});

test("a write that fails or never ends doesn't hold the page up", async (t) => {
  for (const way of ["broken", "stuck"] as const) {
    clock(t);
    const kept = disk();
    kept[way] = true;
    const app = await start(t, kept);
    await app.rides(TRIP);
    await app.lift();
    await app.cover();
    await app.press("Back to fares");
    assert.deepEqual(app.lines(), [ALDER], way);
    t.mock.timers.reset();
  }
});

test("a covered page is the way back itself: the same words, and the same page without a load", async (t) => {
  clock(t);
  const app = await start(t, disk());
  await app.rides(TRIP);
  assert.doesNotMatch(app.texts(), /may still be running/);
  await app.lift();
  const [page] = app.pages();
  await app.cover();
  assert.ok(app.texts().split("\n").includes(ALDER));
  assert.ok(app.texts().split("\n").includes("Open Alder's page"));
  await app.lift();
  assert.equal(app.pages()[0], page);
});

test("the button after a cold start: one covered load of the start page, with every warning", async (t) => {
  clock(t);
  const kept = disk(JSON.stringify({ alder: START }));
  const app = await start(t, kept);
  await app.rides();
  assert.deepEqual(app.lines(), [ALDER]);
  assert.equal(app.pages().length, 0, "nothing loads by itself");
  await app.press("Open Alder's page");
  await app.window();
  assert.equal(app.pages().length, 1);
  assert.equal(app.pages()[0]?.props.source.uri, `${ORIGIN}/c/alder`);
  assert.equal(app.isOpen(), false);
  assert.doesNotMatch(app.texts(), /with your trip/);
  await app.ask();
  const words = app.texts();
  const at = [
    "This can call a real driver.",
    "Alder's own price, fees and rules apply. To cancel, use its page.",
    "One tap on Book now requests a real ride.",
    "Your ride may still be running. Check in Alder before you book again.",
    "thriftto can't tell you about your driver in the background. Keep it open, or look at the page again.",
  ].map((line) => words.split("\n").indexOf(line));
  assert.ok(!at.includes(-1), words);
  assert.deepEqual(
    at,
    at.toSorted((a, b) => a - b),
  );
  assert.doesNotMatch(words, /^(From|To) /m);
  await app.press("Yes, let my taps");
  assert.equal(app.isOpen(), false, "the same guard");
  await app.wait(LIFT_MS);
  assert.ok(app.isOpen());
  assert.equal(app.pages().length, 1);
});

test("No to 'Did you book' takes the line away for good, Yes keeps it", async (t) => {
  clock(t);
  const kept = disk(JSON.stringify({ alder: START }));
  for (const [answer, lines] of [
    ["Yes, I booked", [ALDER]],
    ["No, I didn't", []],
  ] as const) {
    const app = await start(t, kept);
    await app.rides();
    await app.press("Open Alder's page");
    await app.window();
    await app.wait(ARM_MS);
    await app.press(answer);
    await app.press("Back to Rides");
    assert.deepEqual(app.lines(), lines, answer);
    const again = await start(t, kept);
    await again.rides();
    assert.deepEqual(again.lines(), lines, answer);
  }
});

test("our page limits refuse the button too: then it names the company's own app", async (t) => {
  clock(t);
  const app = await start(t, disk(JSON.stringify({ alder: START })));
  for (let i = 0; i < HOUR_LOADS; i++) await app.loads.take("alder");
  await app.rides();
  await app.press("Open Alder's page");
  await app.window();
  assert.equal(app.pages().length, 0);
  assert.ok(app.texts().includes(WORDS.limit));
  assert.match(app.texts(), /Open Alder's app to follow or cancel your ride\./);
});

test("with the switch off a page works as before and keeps nothing", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept, offBuild);
  await app.rides(TRIP);
  await app.lift();
  await app.cover();
  await app.press("Back to fares");
  assert.deepEqual(app.lines(), []);
  assert.equal(kept.size, 0);
});

test("the made-up company finds a driver, remembers the ride across a load, and cancels it once", async (t) => {
  const server = madeUpServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: START });
  /** The page, loaded anew, with its script running. */
  async function load() {
    const html = await (await fetch(`${origin}/c/alder`)).text();
    const document = parse(html.replace(/<script>[\s\S]*<\/script>/, ""));
    const sent: Promise<unknown>[] = [];
    new Function(
      "document",
      "location",
      "history",
      "navigator",
      "window",
      "addEventListener",
      html.match(/<script>([\s\S]*)<\/script>/)?.[1] ?? "",
    )(
      document,
      new URL(`${origin}/c/alder`),
      { pushState() {} },
      {
        sendBeacon: (to: string) =>
          sent.push(fetch(`${origin}${to}`, { method: "POST" })),
      },
      {},
      () => {},
    );
    return {
      sent,
      tap: (id: string) => document.getElementById(id)?.click(),
      says: () => document.getElementById("booked")?.textContent ?? "",
    };
  }
  const told = async () => {
    const { loads, booked, cancelled, running } = (await (
      await fetch(`${origin}/ctl`)
    ).json()) as Props;
    return { loads, booked, cancelled, running };
  };
  const page = await load();
  page.tap("book");
  page.tap("book");
  t.mock.timers.tick(SIGN_IN_MS);
  page.tap("book");
  t.mock.timers.tick(BOOK_MS);
  assert.match(page.says(), /Looking for a driver/);
  page.tap("book");
  t.mock.timers.tick(BOOK_MS);
  assert.match(page.says(), /^Driver found/);
  await Promise.all(page.sent);
  const running = {
    loads: { alder: 1 },
    booked: { alder: 1 },
    cancelled: {},
    running: ["alder"],
  };
  assert.deepEqual(await told(), running);
  const fresh = await load();
  assert.match(fresh.says(), /made-up ride was requested/);
  t.mock.timers.tick(FOUND_MS);
  assert.match(fresh.says(), /^Driver found/);
  fresh.tap("cancel");
  fresh.tap("cancel");
  assert.match(fresh.says(), /was cancelled/);
  await Promise.all(fresh.sent);
  assert.deepEqual(await told(), {
    loads: { alder: 2 },
    booked: { alder: 1 },
    cancelled: { alder: 1 },
    running: [],
  });
  assert.equal((await load()).says(), "");
});
