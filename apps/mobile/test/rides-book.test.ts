import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  type ComponentType,
  createElement,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";
import { parse } from "../../../packages/capture/test/ride-page.ts";
import { mayUncover, UNCOVER } from "../rides/build.ts";
import { ARM_MS, address, LIFT_MS } from "../rides/cover.ts";
import { WORDS } from "../rides/fares.ts";
import { REST_MS } from "../rides/loads.ts";
import { BOOK_MS, madeUpServer, SIGN_IN_MS } from "../rides/made-up/server.mjs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const ORIGIN = "http://127.0.0.1:9456";
const FARES = `${ORIGIN}/c/alder#trip`;
const HOME = `${ORIGIN}/c/alder/home`;
const REAL = "https://m.rapido.bike/unup-home/seo/a/b?version=v3";
/** Longer than any page waits before it sends a booking. */
const LONG = 15_000;
const WARNING = /This can call a real driver\./;
const ONE_TAP = /One tap on Book now requests a real ride\./;
const RUNNING =
  /Your ride may still be running\. Check in Alder before you book again\./;
const IF_BOOKED =
  /^If you booked, your ride may still be running\. Check in Alder before you book again\.$/m;

async function bundle(dev: boolean) {
  const result = await build({
    entryPoints: [
      fileURLToPath(new URL("../rides/CompanyPage.tsx", import.meta.url)),
    ],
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

/** The made-up server for as long as `use` takes. */
async function served<T>(use: (origin: string) => Promise<T>) {
  const server = madeUpServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const { port } = server.address() as AddressInfo;
    return await use(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const PAGE = await served(async (origin) =>
  (await fetch(`${origin}/c/alder`)).text(),
);

type Props = Record<string, unknown>;

/** The made-up page, running its own script. Closed, its clock stops, as a real page's does. */
function openSite(url: string, moved: (url: string) => void) {
  const document = parse(PAGE.replace(/<script>[\s\S]*<\/script>/, ""));
  const script = PAGE.match(/<script>([\s\S]*)<\/script>/)?.[1] ?? "";
  const site = { alive: true, taps: 0, booked: 0 };
  const later = (run: () => void, ms: number) =>
    setTimeout(() => site.alive && run(), ms);
  new Function(
    "document",
    "location",
    "history",
    "navigator",
    "window",
    "addEventListener",
    "setTimeout",
    script,
  )(
    document,
    new URL(url),
    {
      pushState: (_: unknown, __: string, to: string) =>
        moved(new URL(to, url).href),
    },
    {
      sendBeacon(to: string) {
        if (to.startsWith("/booked")) site.booked += 1;
      },
    },
    {},
    () => {},
    later,
  );
  const button = document.getElementById("book");
  return Object.assign(site, {
    says: () => button?.textContent,
    tap() {
      site.taps += 1;
      button?.click();
    },
  });
}

type PageView = {
  source: { uri: string };
  onNavigationStateChange: (nav: { url: string }) => void;
};
/** The web view: its page runs from the moment it is there until it is taken away. */
function Page({
  view,
  start,
}: {
  view: PageView;
  start: (url: string, moved: (url: string) => void) => () => void;
}) {
  const latest = useRef(view);
  useLayoutEffect(() => {
    latest.current = view;
  });
  useEffect(
    () =>
      start(latest.current.source.uri, (url) =>
        latest.current.onNavigationStateChange({ url }),
      ),
    [start],
  );
  return createElement("WebView", view);
}

const trip = {
  pickup: { name: "Lime Street", area: "Old Quarter", city: "Bengaluru" },
  drop: { name: "Fern Park", area: "Old Quarter", city: "Bengaluru" },
};

/** `lag`: how late the web view says that its page moved on. */
async function phone(
  t: TestContext,
  {
    lag = 0,
    ios = false,
    code = madeUpBuild,
    prepare,
    ...given
  }: Props & {
    lag?: number;
    ios?: boolean;
    code?: string;
    prepare?: (phone: {
      kept: Map<string, string>;
      net: { count?: Promise<void> };
    }) => void;
  } = {},
) {
  t.mock.timers.enable({
    apis: ["setTimeout", "Date"],
    now: 1_800_000_000_000,
  });
  const background: ((state: string) => void)[] = [];
  const backs: (() => boolean)[] = [];
  const kept = new Map<string, string>();
  const net: { count?: Promise<void> } = {};
  prepare?.({ kept, net });
  const sites: ReturnType<typeof openSite>[] = [];
  /** Who gets the keys on an iPhone. */
  const keys = { at: "nobody" };
  let left = 0;
  /** The window Android has really put on the screen: only that one takes its Back. */
  let there: ReactTestInstance | undefined;
  const start = (url: string, moved: (url: string) => void) => {
    const site = openSite(url, (to) => {
      if (lag) setTimeout(moved, lag, to);
      else moved(to);
    });
    sites.push(site);
    return () => {
      site.alive = false;
    };
  };
  const names = ["Modal", "ScrollView", "Text", "TextInput", "View"];
  const modules: Props = {
    "react-native": {
      ...Object.fromEntries(names.map((name) => [name, name])),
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
          backs.push(listener);
          return { remove: () => backs.splice(backs.indexOf(listener), 1) };
        },
      },
      StyleSheet: { create: Object, hairlineWidth: 1 },
    },
    "react-native-webview": {
      WebView: (view: PageView) => createElement(Page, { view, start }),
    },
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
  };
  const module = { exports: {} as Props };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (id: string) => modules[id] ?? require(id),
  );
  const CompanyPage = module.exports.CompanyPage as ComponentType<Props>;
  let props: Props = {
    id: "alder",
    name: "Alder",
    url: FARES,
    trip,
    active: true,
    leave: () => {
      left += 1;
    },
    ...given,
  };
  let tree: ReactTestRenderer | undefined;
  t.after(() => act(() => tree?.unmount()));
  const all = (type: string) =>
    tree?.root.findAll((node) => (node.type as unknown) === type) ?? [];
  const wait = (ms = 0) =>
    act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
      t.mock.timers.tick(ms);
      for (let i = 0; i < 40; i++) await Promise.resolve();
    });
  const button = (label: RegExp) =>
    all("Button").find(({ props }) => label.test(props.accessibilityLabel));
  const view = () => all("WebView")[0];
  /** Our own view right around the page. */
  const around = () => {
    let at = view()?.parent;
    while (at && typeof at.type !== "string") at = at.parent;
    return at?.props;
  };
  const isOpen = () =>
    all("Modal").length === 0 && around()?.pointerEvents === "auto";
  const self = {
    all,
    around,
    button,
    isOpen,
    keys,
    kept,
    net,
    sites,
    view,
    wait,
    left: () => left,
    site: () => sites.at(-1) as (typeof sites)[number],
    words: () =>
      all("Text")
        .map(({ props }) => [props.children].flat(9).filter(Boolean).join(""))
        .join("\n"),
    async open(first = () => {}) {
      await act(async () => {
        tree = create(createElement(CompanyPage, props), {
          createNodeMock: ({ type }) =>
            type === "TextInput"
              ? {
                  focus: () => {
                    keys.at = "our field";
                  },
                  blur: () => {
                    if (keys.at === "our field") keys.at = "nobody";
                  },
                }
              : null,
        });
      });
      first();
      await self.covered();
    },
    /** Back to the fares, and the page opened anew from there. `first`: before our window is there. */
    async reopen(first?: () => void) {
      await act(async () => tree?.unmount());
      await self.open(first);
    },
    /** Our window lies over the page: Android tells it is there. */
    async covered() {
      await wait();
      const windows = all("Modal");
      assert.equal(windows.length, 1, "one window of ours");
      await act(async () => windows[0]?.props.onShow());
      there = windows[0];
      await wait();
    },
    async tab(active: boolean) {
      props = { ...props, active };
      await act(async () => tree?.update(createElement(CompanyPage, props)));
      await wait();
    },
    /** Android's Back, by key or swipe: to our window if there is one, else to the app. */
    back: () =>
      act(async () => {
        const window = all("Modal")[0];
        if (window && window === there) window.props.onRequestClose();
        else assert.equal(backs.at(-1)?.(), true, "Back is ours");
      }),
    background: (state: string) =>
      act(async () => {
        for (const listener of [...background]) listener(state);
      }),
    async press(label: RegExp) {
      const found = button(label);
      if (!found || found.props.disabled) return false;
      await act(async () => found.props.onPress());
      await wait();
      return true;
    },
    /** What the web view tells us about its page. */
    async told(event: string, value: object = {}) {
      const page = view();
      assert.ok(page, "a page to speak of");
      await act(async () => page.props[event](value));
      await wait();
    },
    async ask() {
      assert.ok(await self.press(/^(Book|Sign in) on Alder's page/));
      await wait(ARM_MS);
    },
    async lift() {
      await self.ask();
      assert.ok(await self.press(/^Yes, let my taps/));
      await wait(LIFT_MS);
      assert.ok(isOpen(), "open");
    },
    /** A finger on the page's own button: it gets there only through an open cover. */
    async tap() {
      const open = isOpen();
      if (open) await act(async () => self.site().tap());
      return open;
    },
    /** A finger that never stops, for `ms`. */
    async storm(ms: number, every = 50) {
      for (let at = 0; at < ms; at += every) {
        await self.tap();
        await wait(every);
      }
    },
    /** The person signs in on the page, which then moves on by itself. */
    async signIn() {
      await self.lift();
      await self.tap();
      await self.tap();
      await wait(SIGN_IN_MS + lag);
      await self.covered();
      assert.equal(self.site().says(), "Book");
    },
  };
  await self.open();
  return self;
}
type Phone = Awaited<ReturnType<typeof phone>>;

const WAYS: [way: string, happen: (app: Phone) => Promise<unknown>][] = [
  ["our button", (app) => app.press(/^Cover the page again/)],
  ["the background", (app) => app.background("background")],
  ["another tab", (app) => app.tab(false)],
  [
    "another address",
    (app) =>
      app.told("onNavigationStateChange", { url: `${ORIGIN}/c/alder/ride` }),
  ],
  [
    "an address nobody can read",
    (app) => app.told("onNavigationStateChange", { url: `${ORIGIN}/%zz` }),
  ],
  [
    "a refusal",
    (app) => app.told("onHttpError", { nativeEvent: { statusCode: 403 } }),
  ],
  ["no connection", (app) => app.told("onError")],
  ["a stopped page", (app) => app.told("onRenderProcessGone")],
];

test("no real company's page can be uncovered, and a made-up build ignores the list", () => {
  assert.deepEqual(UNCOVER, []);
  assert.equal(mayUncover(REAL), false);
  const listed = ["https://m.rapido.bike"];
  assert.equal(mayUncover(REAL, undefined, listed), true);
  assert.equal(mayUncover(REAL, ORIGIN, listed), false);
  for (const url of [
    "https://m.rapido.bike.example.org/",
    "https://m.rapido.bike@example.org/",
    "http://m.rapido.bike/",
  ])
    assert.equal(mayUncover(url, undefined, listed), false, url);
});

test("an address is the same however it is written, and none when it can't be read", () => {
  assert.equal(address(`${ORIGIN}/a%2Cb`), address(`${ORIGIN}/a,b`));
  assert.notEqual(address(FARES), address(HOME));
  assert.notEqual(address(`${ORIGIN}/a#/fares`), address(`${ORIGIN}/a#/home`));
  for (const url of ["", "home", `${ORIGIN}/%zz`])
    assert.equal(address(url), undefined, url);
});

test("the made-up server counts bookings, and forgets them", async () => {
  await served(async (origin) => {
    const booked = async () =>
      ((await (await fetch(`${origin}/ctl`)).json()) as Props).booked;
    await fetch(`${origin}/booked?c=alder`, { method: "POST" });
    await fetch(`${origin}/booked?c=nobody`, { method: "POST" });
    assert.deepEqual(await booked(), { alder: 1 });
    await fetch(`${origin}/reset`);
    assert.deepEqual(await booked(), {});
  });
});

test("the page signs in and moves on without a load: covered, and open again only by a second yes", async (t) => {
  const app = await phone(t);
  await app.ask();
  assert.match(app.words(), WARNING);
  // The fare page itself can't book, and nothing was open yet.
  assert.doesNotMatch(app.words(), ONE_TAP);
  assert.doesNotMatch(app.words(), RUNNING);
  await app.press(/^Keep the page covered/);
  await app.signIn();
  assert.equal(app.isOpen(), false);
  assert.match(app.words(), /Alder's page has moved on\./);
  await app.storm(LONG);
  assert.equal(app.site().booked, 0, "covered");
  await app.ask();
  assert.match(app.words(), WARNING);
  assert.match(app.words(), ONE_TAP);
  await app.press(/^Yes, let my taps/);
  assert.equal(await app.tap(), false, "still lifting");
  await app.wait(LIFT_MS);
  assert.ok(await app.tap());
  await app.wait(BOOK_MS - 1);
  assert.equal(app.site().booked, 0);
  await app.wait(LONG);
  assert.equal(app.site().booked, 1, "the person's own tap");
  assert.equal(app.sites.length, 1, "one load");
});

test("a tap storm across the move: nothing gets through once the web view has said it", async (t) => {
  const app = await phone(t);
  await app.lift();
  await app.storm(LONG);
  assert.equal(app.site().says(), "Book");
  assert.equal(app.site().booked, 0);
  assert.equal(app.isOpen(), false);
  t.mock.timers.reset();
  // The known weak point: what is tapped before a late report has reached the page.
  const late = await phone(t, { lag: 200 });
  await late.lift();
  await late.storm(SIGN_IN_MS + 200);
  assert.equal(late.site().says(), "Book");
  await late.wait(50);
  assert.equal(late.isOpen(), false);
  const { taps } = late.site();
  await late.storm(LONG);
  assert.equal(late.site().taps, taps, "none after the report");
  assert.equal(late.site().booked, 1, "one of those before it");
});

test("whatever covers the page where one tap books: no tap reaches it any more", async (t) => {
  for (const [way, happen] of WAYS) {
    const app = await phone(t);
    await app.signIn();
    await app.lift();
    const { taps } = app.site();
    await happen(app);
    assert.equal(app.isOpen(), false, way);
    await app.storm(LONG, 250);
    assert.equal(app.site().taps, taps, way);
    assert.equal(app.site().booked, 0, way);
    t.mock.timers.reset();
  }
});

test("another tab right after Book: the page stays, its ride is requested once, and it comes back covered", async (t) => {
  const app = await phone(t);
  await app.signIn();
  await app.lift();
  await app.tap();
  await app.tab(false);
  assert.equal(app.all("Modal").length, 0);
  await app.wait(LONG);
  assert.equal(app.site().booked, 1);
  await app.tab(true);
  await app.covered();
  await app.storm(LONG, 250);
  assert.equal(app.isOpen(), false);
  assert.equal(app.sites.length, 1, "never loaded again");
  assert.equal(app.site().booked, 1);
  assert.match(app.words(), /Did you book on Alder\?/);
});

test("a page whose address can't be read, or isn't the company's, can't be uncovered until it can", async (t) => {
  for (const url of [`${ORIGIN}/%zz`, REAL, "about:blank", undefined]) {
    const app = await phone(t);
    await app.told("onNavigationStateChange", { url });
    assert.match(app.words(), /can't tell which page this is/, url);
    assert.equal(!!app.button(/^Book on/), false, url);
    await app.told("onNavigationStateChange", { url: FARES });
    assert.ok(app.button(/^Book on/), url);
    t.mock.timers.reset();
  }
});

test("the address changes while the person is asked, or while the cover lifts: covered", async (t) => {
  for (const moment of ["asking", "lifting"]) {
    const app = await phone(t);
    await app.ask();
    if (moment === "lifting") await app.press(/^Yes, let my taps/);
    await app.told("onNavigationStateChange", { url: HOME });
    await app.wait(LONG);
    assert.equal(app.isOpen(), false, moment);
    assert.equal(!!app.button(/^Yes, let my taps/), false, moment);
    await app.ask();
    assert.match(app.words(), ONE_TAP);
    t.mock.timers.reset();
  }
});

test("Back on the question closes only the question, and a second Back closes the page", async (t) => {
  const ways: [string, (app: Phone) => Promise<unknown>][] = [
    // Android sends its key and its swipe to our window the same way.
    [
      "the key or the swipe",
      (app) => act(async () => app.all("Modal")[0]?.props.onRequestClose()),
    ],
    [
      "our arrow",
      async (app) => {
        // The one in our window: the page's own bar lies under it.
        const arrow = app
          .all("Modal")[0]
          ?.findAll(({ type }) => (type as unknown) === "Button")[0];
        assert.match(
          arrow?.props.accessibilityLabel,
          /^(Close the question|Back to fares)$/,
        );
        await act(async () => arrow?.props.onPress());
      },
    ],
  ];
  for (const [way, back] of ways)
    for (const moment of ["asking", "lifting"]) {
      const app = await phone(t);
      await app.ask();
      if (moment === "lifting") await app.press(/^Yes, let my taps/);
      await back(app);
      await app.wait(LONG);
      assert.equal(app.left(), 0, `${way}, ${moment}`);
      assert.doesNotMatch(app.words(), WARNING);
      assert.equal(app.isOpen(), false);
      assert.equal(app.sites.length, 1);
      assert.ok(app.site().alive, "the same page");
      await back(app);
      assert.equal(app.left(), 1, `${way}, ${moment}, again`);
      t.mock.timers.reset();
    }
});

test("the company's own price and rules stand under the driver's warning, for booking and signing in", async (t) => {
  for (const why of ["book", "sign in"]) {
    const app = await phone(t, { why });
    await app.ask();
    assert.match(
      app.words(),
      /^This can call a real driver\.\n(Book|Sign in) on Alder's page\?\nAlder's own price, fees and rules apply\. To cancel, use its page\.$/m,
      why,
    );
    // The largest text: nothing above the warning, and a title that stops growing.
    const [first, title] =
      app
        .all("ScrollView")[0]
        ?.findAll((node) => (node.type as unknown) === "Text") ?? [];
    assert.equal(first?.props.children, "This can call a real driver.", why);
    assert.equal(title?.props.maxFontSizeMultiplier, 2, why);
    t.mock.timers.reset();
  }
});

test("with the largest text the words scroll and every button stays on the screen", async (t) => {
  const app = await phone(t);
  const check = (step: string) => {
    const [window] = app.all("Modal");
    const of = (type: string) =>
      window?.findAll((node) => (node.type as unknown) === type) ?? [];
    const [words, more] = of("ScrollView");
    assert.ok(words && !more, step);
    assert.equal(words.props.style.flexShrink, 1, step);
    assert.equal(words.parent?.props.style.flexShrink, 1, step);
    const inside = (type: string) =>
      words.findAll((node) => (node.type as unknown) === type);
    assert.equal(inside("Button").length, 0, step);
    assert.ok(of("Button").length > 1, step);
    const scrolls = new Set(inside("Text"));
    for (const { props } of of("Text").filter((text) => !scrolls.has(text)))
      assert.equal(
        props.maxFontSizeMultiplier,
        2,
        `${step}: ${props.children}`,
      );
  };
  check("covered");
  await app.ask();
  check("the question");
  await app.press(/^Keep the page covered/);
  await app.lift();
  await app.back();
  await app.covered();
  check("did you book");
  await app.told("onError");
  check("no connection");
});

const BACKS: [way: string, back: (app: Phone) => Promise<unknown>][] = [
  ["the key or the swipe", (app) => app.back()],
  ["our arrow", (app) => app.press(/^(Back to|Close the question)/)],
];

test("Back on an open page loads nothing and closes nothing; the next one closes it", async (t) => {
  for (const [way, back] of BACKS) {
    const app = await phone(t);
    await app.signIn();
    await app.lift();
    await app.tap();
    await back(app);
    assert.equal(app.isOpen(), false, way);
    await app.covered();
    assert.match(app.words(), /Did you book on Alder\?/, way);
    await app.storm(LONG, 250);
    assert.equal(app.site().booked, 1, "the page still ran");
    assert.ok(app.site().alive, way);
    assert.equal(app.sites.length, 1, way);
    assert.equal(app.left(), 0, way);
    await back(app);
    assert.equal(app.left(), 1, way);
    t.mock.timers.reset();
  }
});

test("two quick Backs only cover the page, before and after our window is there", async (t) => {
  for (const [way, back] of BACKS)
    for (const windowed of [false, true]) {
      const app = await phone(t);
      await app.lift();
      await back(app);
      if (windowed) await app.covered();
      await app.wait(ARM_MS - 1);
      await back(app);
      assert.equal(app.left(), 0, `${way}, ${windowed}`);
      assert.ok(app.site().alive);
      await app.wait(1);
      await back(app);
      assert.equal(app.left(), 1, `${way}, ${windowed}`);
      t.mock.timers.reset();
    }
});

test("the question names the reason, the trip, and the fare as it was read", async (t) => {
  const row = {
    key: "alder:bike",
    company: "alder",
    fare: {
      id: "bike",
      vehicle: "Bike",
      fare: { from: 6200, to: 7100 },
      waitMin: null,
    },
    at: 1_800_000_000_000,
    check: true,
  };
  const app = await phone(t, { row });
  await app.ask();
  assert.match(app.words(), /^Book on Alder's page\?$/m);
  assert.match(app.words(), /From Lime Street, Old Quarter, Bengaluru/);
  assert.match(app.words(), /To Fern Park, Old Quarter, Bengaluru/);
  assert.match(
    app.words(),
    /^Bike · ₹62–71 · Read \d+:\d\d.* · Check the places$/m,
  );
  t.mock.timers.reset();
  const bare = await phone(t, {
    row: { ...row, check: false, fare: { ...row.fare, fare: null } },
  });
  await bare.ask();
  assert.match(bare.words(), /^Bike · Fare not read · Read [^·]*$/m);
  t.mock.timers.reset();
  const signing = await phone(t, { why: "sign in" });
  assert.equal(!!signing.button(/^Book on/), false);
  await signing.ask();
  assert.match(signing.words(), /^Sign in on Alder's page\?$/m);
  assert.match(signing.words(), WARNING);
  await signing.press(/^Keep the page covered/);
  await signing.signIn();
  assert.equal(signing.isOpen(), false, "the same cover");
  await signing.ask();
  assert.match(signing.words(), ONE_TAP);
});

test("back from an open page, the person is asked whether they booked; we never say so ourselves", async (t) => {
  const app = await phone(t);
  assert.doesNotMatch(app.words(), /Did you book/);
  await app.lift();
  await app.press(/^Cover the page again/);
  assert.match(app.words(), /Did you book on Alder\?/);
  await app.ask();
  assert.match(app.words(), RUNNING);
  await app.press(/^Keep the page covered/);
  await app.press(/^Yes, I booked/);
  assert.doesNotMatch(app.words(), /Did you book/);
  assert.match(app.words(), /thriftto can't see your ride\. Follow it/);
  await app.ask();
  assert.match(app.words(), RUNNING);
  // Also when they left the page and open it again.
  await app.reopen();
  assert.match(app.words(), /Did you book on Alder\?/);
  await app.wait(ARM_MS);
  await app.press(/^No, I didn't/);
  assert.doesNotMatch(app.words(), /Did you book|can't see your ride/);
  await app.ask();
  assert.doesNotMatch(app.words(), RUNNING);
  await app.reopen();
  assert.doesNotMatch(app.words(), /Did you book/);
});

const RIDE = { url: `${ORIGIN}/c/alder/ride` };

test("the page moves on after Book: the person is still asked, and no tap storm answers No", async (t) => {
  for (const way of ["in sight", "behind another tab", "opened anew"]) {
    const app = await phone(t);
    await app.signIn();
    await app.lift();
    await app.tap();
    if (way === "behind another tab") await app.tab(false);
    if (way === "opened anew") await app.reopen();
    await app.told("onNavigationStateChange", RIDE);
    if (way === "behind another tab") {
      await app.wait(LONG);
      await app.tab(true);
    }
    await app.wait(200);
    await app.covered();
    assert.match(app.words(), /Did you book on Alder\?/, way);
    for (let at = 0; at < LONG; at += 50) {
      await app.press(/^No, I didn't/);
      await app.wait(50);
    }
    assert.match(app.words(), /Did you book on Alder\?/, `${way}, a storm`);
    await app.ask();
    assert.match(app.words(), RUNNING, way);
    await app.press(/^Keep the page covered/);
    await app.press(/^No, I didn't/);
    assert.match(app.words(), /Did you book on Alder\?/, `${way}, too soon`);
    await app.wait(ARM_MS);
    await app.press(/^No, I didn't/);
    assert.doesNotMatch(app.words(), /Did you book/, way);
    t.mock.timers.reset();
  }
});

test("a page opened again at its first address keeps what is known about a ride", async (t) => {
  const app = await phone(t);
  await app.signIn();
  await app.lift();
  await app.tap();
  await app.reopen();
  await app.lift();
  await app.told("onNavigationStateChange", RIDE);
  await app.covered();
  assert.match(app.words(), /Did you book on Alder\?/);
  t.mock.timers.reset();
  const said = await phone(t);
  await said.lift();
  await said.press(/^Cover the page again/);
  await said.covered();
  await said.press(/^Yes, I booked/);
  await said.lift();
  await said.press(/^Cover the page again/);
  assert.match(said.words(), /thriftto can't see your ride\. Follow it/);
  assert.doesNotMatch(said.words(), /Did you book/);
});

test("where the covered page doesn't ask about a possible ride, it says one may be running", async (t) => {
  const once = (app: Phone, line: RegExp, at: string) => {
    assert.match(app.words(), line, at);
    const lines = app
      .words()
      .match(/Did you book|ride may still be running|can't see your ride/g);
    assert.equal(lines?.length, 1, at);
  };
  for (const url of [`${ORIGIN}/%zz`, REAL]) {
    const app = await phone(t);
    await app.told("onNavigationStateChange", { url });
    assert.doesNotMatch(app.words(), IF_BOOKED, "never open");
    await app.told("onNavigationStateChange", { url: FARES });
    await app.signIn();
    once(app, IF_BOOKED, "only the first address was open");
    await app.lift();
    await app.tap();
    await app.told("onNavigationStateChange", { url });
    await app.covered();
    once(app, IF_BOOKED, "booked, then an unknown address");
    await app.told("onNavigationStateChange", RIDE);
    once(app, /Did you book on Alder\?/, "known again");
    await app.ask();
    once(app, RUNNING, "the question");
    await app.press(/^Keep the page covered/);
    await app.wait(ARM_MS);
    await app.press(/^No, I didn't/);
    for (const next of [url, HOME]) {
      await app.told("onNavigationStateChange", { url: next });
      assert.doesNotMatch(app.words(), /may still be running/, "after No");
    }
    await app.lift();
    await app.told("onError");
    await app.covered();
    once(app, RUNNING, "failed");
    t.mock.timers.reset();
    const said = await phone(t);
    await said.lift();
    await said.press(/^Cover the page again/);
    await said.covered();
    await said.press(/^Yes, I booked/);
    await said.told("onNavigationStateChange", { url });
    once(said, /can't see your ride/, "the person said so");
    t.mock.timers.reset();
  }
});

test("while a load is still being counted, a possible ride is named already", async (t) => {
  const app = await phone(t);
  const counting = (rides: boolean, way: string) => () => {
    assert.equal(app.all("WebView").length, 0, `${way}: no page yet`);
    assert.equal(RUNNING.test(app.words()), rides, way);
    assert.doesNotMatch(app.words(), /Did you book|If you booked/, way);
  };
  await app.reopen(counting(false, "never open"));
  await app.lift();
  await app.reopen(counting(true, "opened again"));
  assert.match(app.words(), /Did you book on Alder\?/);
  assert.doesNotMatch(app.words(), RUNNING);
  await app.told("onError");
  // Not awaited: the count answers right after this.
  act(() => app.button(/^Try again/)?.props.onPress());
  assert.equal(!!app.button(/^Try again/), false);
  counting(true, "tried again")();
});

test("a clock set back doesn't hold Back on the covered page", async (t) => {
  for (const [way, back] of BACKS) {
    const app = await phone(t);
    await app.lift();
    await app.told("onNavigationStateChange", { url: `${ORIGIN}/%zz` });
    await app.covered();
    t.mock.timers.setTime(Date.now() - 3_600_000);
    await back(app);
    assert.equal(app.left(), 1, way);
    t.mock.timers.reset();
  }
});

test("the page's own move closes the question or the lifting: a Back just after doesn't close the page", async (t) => {
  for (const [way, back] of BACKS)
    for (const moment of ["asking", "lifting"]) {
      const app = await phone(t);
      await app.signIn();
      await app.ask();
      if (moment === "lifting") await app.press(/^Yes, let my taps/);
      await app.told("onNavigationStateChange", RIDE);
      await app.wait(ARM_MS - 1);
      await back(app);
      assert.equal(app.left(), 0, `${way}, ${moment}`);
      await app.wait(1);
      await back(app);
      assert.equal(app.left(), 1, `${way}, ${moment}`);
      t.mock.timers.reset();
    }
});

test("a cover that comes by itself just before Back: that Back doesn't close the page", async (t) => {
  for (const [way, back] of BACKS) {
    const app = await phone(t);
    await app.signIn();
    await app.lift();
    await app.tap();
    await app.told("onNavigationStateChange", RIDE);
    await app.covered();
    await app.wait(ARM_MS - 1);
    await back(app);
    assert.equal(app.left(), 0, way);
    await app.wait(1);
    await back(app);
    assert.equal(app.left(), 1, way);
    t.mock.timers.reset();
  }
});

test("the same address in a spelling that isn't on the list covers an open page, for good", async (t) => {
  const app = await phone(t);
  await app.lift();
  await app.told("onNavigationStateChange", {
    url: FARES.replace("http:", "HTTP:"),
  });
  assert.equal(app.isOpen(), false);
  await app.covered();
  assert.match(app.words(), /can't tell which page this is/);
  await app.told("onNavigationStateChange", { url: FARES });
  assert.equal(app.isOpen(), false, "only a second yes opens it");
});

test("a page that fails after it was open says a ride may be running, and so does the next question", async (t) => {
  for (const [way, happen] of WAYS.slice(-3)) {
    const app = await phone(t);
    await happen(app);
    assert.doesNotMatch(app.words(), RUNNING, `${way}, never open`);
    t.mock.timers.reset();
    const after = await phone(t);
    await after.lift();
    await happen(after);
    await after.covered();
    assert.match(after.words(), RUNNING, way);
    if (way !== "a refusal") {
      assert.ok(await after.press(/^Try again/), way);
      assert.equal(after.sites.length, 2);
      await after.ask();
      assert.match(after.words(), RUNNING, way);
    }
    t.mock.timers.reset();
  }
});

test("a page that fails while the cover lifts, or behind another tab, stays away with our words", async (t) => {
  for (const moment of ["lifting", "another tab"]) {
    const app = await phone(t);
    await app.ask();
    await app.press(/^Yes, let my taps/);
    if (moment === "another tab") await app.tab(false);
    await app.told("onError");
    assert.equal(app.all("WebView").length, 0, moment);
    await app.wait(LONG);
    assert.equal(app.all("Modal").length, moment === "lifting" ? 1 : 0);
    if (moment === "another tab") {
      await app.tab(true);
      await app.covered();
    }
    assert.match(app.words(), /Couldn't reach Alder's page/, moment);
    assert.equal(app.sites.length, 1, "nothing loads by itself");
    t.mock.timers.reset();
  }
});

test("the first error stands: a refusal isn't replaced by the errors right after it", async (t) => {
  const app = await phone(t);
  const page = app.view()?.props;
  await act(async () => {
    page?.onHttpError({ nativeEvent: { statusCode: 403 } });
    page?.onError();
    page?.onRenderProcessGone();
  });
  await app.wait();
  assert.ok(app.words().includes(WORDS.refused));
  assert.equal(!!app.button(/^Try again/), false);
});

test("the one look after a rest isn't used up by a tab change before the page was loaded", async (t) => {
  let counted = () => {};
  const app = await phone(t, {
    id: "rapido",
    url: REAL,
    code: normalBuild,
    prepare(phone) {
      const at = Date.now() - REST_MS;
      phone.kept.set(
        "thriftto-ride-loads",
        JSON.stringify({
          rapido: { times: [at], rest: { at, state: "refused" } },
        }),
      );
      phone.net.count = new Promise((resolve) => {
        counted = resolve;
      });
    },
  });
  await app.tab(false);
  counted();
  await app.wait();
  assert.equal(app.sites.length, 0, "not behind another tab");
  await app.tab(true);
  await app.covered();
  assert.equal(app.sites.length, 1, "the look");
  assert.ok(!app.words().includes(WORDS.refused));
  const { times } = JSON.parse(
    app.kept.get("thriftto-ride-loads") ?? "",
  ).rapido;
  assert.equal(times.length, 2, "counted once");
});

test("a window that is gone and says late that it is there doesn't count for the next one", async (t) => {
  const app = await phone(t);
  const late = app.all("Modal")[0]?.props.onShow;
  await app.tab(false);
  await act(async () => late());
  await app.tab(true);
  assert.ok(
    app
      .around()
      ?.style.flat(9)
      .some((style: Props | false) => style && style.display === "none"),
    "out of sight until the new window is there",
  );
  await app.covered();
  assert.ok(app.view());
});

test("on an iPhone a covered page has lost the keys, also behind another tab", async (t) => {
  for (const [way, happen] of WAYS) {
    const app = await phone(t, { ios: true });
    await app.lift();
    app.keys.at = "the page's field";
    await happen(app);
    assert.equal(app.keys.at, "nobody", way);
    t.mock.timers.reset();
  }
});
