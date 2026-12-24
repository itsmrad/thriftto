import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { createElement as h } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const code = buildSync({
  stdin: {
    contents:
      'export { StoreMark } from "./ui"; export { storeIcons } from "./store-icons";',
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "cjs",
  jsx: "automatic",
  packages: "external",
}).outputFiles[0]?.text as string;

/** A tiny made-up picture: the first bytes of a PNG and nothing that could be anyone's icon. */
const PNG = "\x89PNG\r\n\x1a\nmade up";
const URL_ = "https://is1-ssl.mzstatic.com/made-up.png";
const DAY = 86_400_000;

type Options = { credentials?: string; redirect?: string; signal: AbortSignal };
type Answer = (options: Options) => Promise<unknown>;
const body = (text: string, status = 200): Answer => {
  return async () => ({
    status,
    body: new Response(Buffer.from(text, "latin1")).body,
  });
};
/** A 302 as expo/fetch treats it: handed back, rejected, or followed to the other picture. */
const redirected: Answer = async (options) => {
  if (options.redirect === "manual") return body("", 302)(options);
  if (options.redirect === "error") throw new Error("redirect");
  return body(PNG)(options);
};
const phone = () => new Map<string, string>();
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 5; turn++)
      await new Promise((done) => setImmediate(done));
  });

/** One start of the app over what the phone has saved. */
function app(saved: Map<string, string>, answer: Answer, address = URL_) {
  const asked: { url: string; options: Options }[] = [];
  const deps: Record<string, unknown> = {
    "react-native": {
      View: "View",
      Text: "Text",
      Image: "Image",
      Platform: { OS: "ios" },
      PlatformColor: () => "accent",
      Appearance: { getColorScheme: () => "light" },
      StyleSheet: {
        create: (styles: unknown) => styles,
        absoluteFill: "fill",
        hairlineWidth: 0.5,
      },
      Easing: { out: () => undefined, bezier: () => undefined },
      // `ui.tsx` asks for both as it loads, for its Button.
      Animated: { createAnimatedComponent: (component: unknown) => component },
      AccessibilityInfo: {
        isReduceMotionEnabled: async () => true,
        addEventListener: () => ({ remove() {} }),
      },
    },
    "expo-system-ui": { setBackgroundColorAsync: async () => {} },
    "expo-glass-effect": {},
    "expo-haptics": {},
    "react-native-safe-area-context": {},
    "react-native-svg": {},
    "@react-native-async-storage/async-storage": {
      getItem: async (key: string) => saved.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        saved.set(key, value);
      },
    },
    "expo/fetch": {
      fetch: (url: string, options: Options) => {
        asked.push({ url, options });
        return answer(options);
      },
    },
  };
  const module = { exports: {} as Record<string, never> };
  new Function("module", "require", code)(
    module,
    (id: string) => deps[id] ?? require(id),
  );
  const { StoreMark, storeIcons } = module.exports as unknown as {
    StoreMark: (props: { provider: string; small?: boolean }) => null;
    storeIcons: Record<string, string>;
  };
  const list = { ...storeIcons };
  for (const provider of Object.keys(storeIcons)) delete storeIcons[provider];
  storeIcons.jiomart = address;
  async function show(t: TestContext, marks = 1) {
    let root = undefined as unknown as ReactTestRenderer;
    await act(async () => {
      root = create(
        h(
          "Screen",
          null,
          Array.from({ length: marks }, (_, key) =>
            h(StoreMark, { key, provider: "jiomart" }),
          ),
        ),
      );
    });
    await settle();
    t.after(() => act(async () => root.unmount()));
    const all = (type: string) =>
      root.root.findAll((node) => String(node.type) === type);
    const style = () =>
      Object.assign(
        {},
        ...[all("View")[0]?.props.style]
          .flat(Number.POSITIVE_INFINITY)
          .filter(Boolean),
      );
    const letter = () => all("Text").length > 0;
    return { all, style, letter };
  }
  return { asked, list, show };
}

test("the list is one plain picture-server address for each of the seven stores", () => {
  const { list } = app(phone(), body(""));
  assert.deepEqual(Object.keys(list).sort(), [
    "amazon-now",
    "bigbasket",
    "blinkit",
    "flipkart-minutes",
    "instamart",
    "jiomart",
    "zepto",
  ]);
  for (const address of Object.values(list)) {
    const url = new URL(address);
    assert.equal(url.origin, "https://is1-ssl.mzstatic.com", address);
    assert.equal(url.search + url.hash + url.username + url.password, "");
  }
  assert.equal(new Set(Object.values(list)).size, 7, "no two share an icon");
});

test("an address on any other host is never asked", async (t) => {
  const { asked, show } = app(
    phone(),
    body(PNG),
    "https://is1-ssl.mzstatic.com.example/made-up.png",
  );
  assert.ok((await show(t)).letter());
  assert.equal(asked.length, 0);
});

test("the icon is asked for without cookies, headers or redirects", async (t) => {
  const { asked, show } = app(phone(), body(PNG));
  await show(t);
  assert.equal(asked.length, 1);
  const { signal, ...options } = { ...asked[0]?.options };
  // Without "omit" the store gets its sign-in cookies; without "manual" a redirect is
  // followed to another host, or rejects and leaves no note to rest the address.
  assert.deepEqual(options, { credentials: "omit", redirect: "manual" });
});

test("the letter stands until the icon has drawn, in the same outer size", async (t) => {
  const { show } = app(phone(), body(PNG));
  const mark = await show(t);
  const image = mark.all("Image")[0];
  assert.ok(mark.letter());
  assert.match(image?.props.source.uri, /^data:image\/png;base64,iVBORw0K/);
  assert.equal(image?.props.accessibilityIgnoresInvertColors, true);
  const before = mark.style();
  await act(async () => image?.props.onLoad());
  assert.ok(!mark.letter());
  const after = mark.style();
  assert.deepEqual(
    [after.width, after.height, after.borderRadius],
    [before.width, before.height, before.borderRadius],
  );
  assert.equal(after.backgroundColor, "#FFFFFF");
});

test("a picture that won't draw leaves the letter", async (t) => {
  const { show } = app(phone(), body(PNG));
  const mark = await show(t);
  await act(async () => mark.all("Image")[0]?.props.onError());
  assert.ok(mark.letter());
  assert.equal(mark.all("Image").length, 0);
});

for (const [name, answer] of [
  ["a refusal", body(PNG, 403)],
  ["a rate limit", body(PNG, 429)],
  ["a redirect", redirected],
  ["a page instead of a picture", body("<!doctype html>")],
  ["a picture that is too large", body(PNG + "x".repeat(200_000))],
] as const)
  test(`${name}: the letter stays and the address rests for a day`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 0 });
    const saved = phone();
    const first = app(saved, answer);
    const mark = await first.show(t);
    await first.show(t);
    assert.ok(mark.letter());
    assert.equal(mark.all("Image").length, 0);
    assert.equal(first.asked.length, 1);

    t.mock.timers.setTime(DAY - 1);
    const sameDay = app(saved, answer);
    await sameDay.show(t);
    assert.equal(sameDay.asked.length, 0);

    t.mock.timers.setTime(DAY);
    const nextDay = app(saved, answer);
    await nextDay.show(t);
    assert.equal(nextDay.asked.length, 1);
  });

for (const [name, answer] of [
  [
    "no network",
    async () => {
      throw new Error("offline");
    },
  ],
  [
    "no answer in time",
    ({ signal }: Options) =>
      new Promise((_, fail) =>
        signal.addEventListener("abort", () => fail(signal.reason)),
      ),
  ],
] as [string, Answer][])
  test(`${name}: the letter stays, asked again only at the next start`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
    const saved = phone();
    const first = app(saved, answer);
    const mark = await first.show(t);
    await act(async () => t.mock.timers.tick(8_000));
    await settle();
    await first.show(t);
    assert.ok(mark.letter());
    assert.equal(first.asked.length, 1);
    assert.equal(saved.size, 0);
    const next = app(saved, body(PNG));
    await next.show(t);
    assert.equal(next.asked.length, 1);
  });

test("two marks of one store ask once", async (t) => {
  const { asked, show } = app(phone(), body(PNG));
  const marks = await show(t, 2);
  assert.equal(asked.length, 1);
  assert.equal(marks.all("Image").length, 2);
});

test("a kept icon is used for 30 days, and outlives a failed renewal", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const saved = phone();
  await app(saved, body(PNG)).show(t);

  t.mock.timers.setTime(30 * DAY - 1);
  const later = app(saved, body(PNG));
  assert.equal((await later.show(t)).all("Image").length, 1);
  assert.equal(later.asked.length, 0);

  t.mock.timers.setTime(30 * DAY);
  const refused = app(saved, body(PNG, 403));
  assert.equal((await refused.show(t)).all("Image").length, 1);
  assert.equal(refused.asked.length, 1);
  const rested = app(saved, body(PNG));
  assert.equal((await rested.show(t)).all("Image").length, 1);
  assert.equal(rested.asked.length, 0);
});
