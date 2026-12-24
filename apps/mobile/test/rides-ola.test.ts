import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { type ComponentType, createElement } from "react";
import { act, create } from "react-test-renderer";
import type { RideTrip } from "../../../packages/capture/src/rides/answer.ts";
import {
  GREY,
  olaPage,
  parse,
  row,
  slot,
} from "../../../packages/capture/test/ola-page.ts";
import { companies, screenWords } from "../rides/companies.ts";
import { pageMessage, statusOf } from "../rides/fares.ts";
import { OLA_ON, OLA_RULE, olaUrl } from "../rides/ola.ts";
import { pageScripts } from "../scripts/page-scripts.mjs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const place = (name: string, latitude: number) => ({
  name,
  area: "Old Quarter",
  city: "Bengaluru",
  state: "Karnataka",
  latitude,
  longitude: 77.6,
});
const trip: RideTrip = {
  pickup: place("Lime Street", 12.97),
  drop: place("Fern & Oak Park", 12.99),
};

test("Ola is off; switched on, it is read from its page with both points and names", () => {
  assert.equal(OLA_ON, false);
  const off = companies(undefined).find(({ id }) => id === "ola");
  assert.deepEqual([off?.reads, off?.url], [false, undefined]);
  const all = companies(undefined, true);
  const on = all.find(({ id }) => id === "ola");
  assert.equal(on?.reads, true);
  assert.equal(on?.signIn, "Sign in to Ola to see its fares.");
  assert.equal(screenWords(all).button, "Compare fares");
  const url = new URL(on?.url?.(trip) ?? "");
  assert.equal(url.origin + url.pathname, "https://book.olacabs.com/");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    lat: "12.97",
    lng: "77.6",
    drop_lat: "12.99",
    drop_lng: "77.6",
    pickup_name: "Lime Street, Old Quarter, Bengaluru",
    drop_name: "Fern & Oak Park, Old Quarter, Bengaluru",
  });
  // A made-up build never has the real one.
  assert.equal(
    companies("http://127.0.0.1:9456", true).find(({ id }) => id === "ola")
      ?.url,
    undefined,
  );
});

const script =
  (
    pageScripts(fileURLToPath(new URL("..", import.meta.url))) as Record<
      string,
      string
    >
  ).ola ?? "";

/** The built script on a page that changes at the given milliseconds: when it spoke, and what. */
function run(steps: [at: number, html: string][], refused?: number) {
  const posts: [number, string][] = [];
  let now = 0;
  let next: { at: number; fn: () => void } | undefined;
  const pages = steps.map(
    ([at, html]) =>
      [at, Object.assign(parse(html), { thrifttoRefused: refused })] as const,
  );
  const scope = {
    window: {
      ReactNativeWebView: {
        postMessage(raw: string) {
          const answer = pageMessage(raw);
          assert.ok(answer, raw);
          posts.push([
            now,
            answer.state === "changed"
              ? answer.code
              : answer.state === "needs-user"
                ? answer.why
                : answer.state,
          ]);
        },
      },
    },
    get document() {
      return pages.findLast(([at]) => at <= now)?.[1];
    },
    Date: { now: () => now },
    setTimeout(fn: () => void, ms: number) {
      next = { at: now + ms, fn };
    },
  };
  runInNewContext(script, scope);
  // The web view may hand the script in again; it must not run twice.
  runInNewContext(script, scope);
  while (next) {
    const due: { at: number; fn: () => void } = next;
    next = undefined;
    now = due.at;
    due.fn();
  }
  return posts;
}

test("one answer, once the list stands still; a late sign-in line isn't believed", () => {
  const waiting = olaPage({ rows: GREY });
  assert.deepEqual(
    run(
      [
        [0, waiting],
        [2000, olaPage()],
      ],
      0,
    ),
    [[3500, "ok"]],
  );
  const bare = row("Auto") + row("Bike");
  assert.deepEqual(run([[0, olaPage({ who: "out", rows: bare })]], 0), [
    [1500, "sign-in"],
  ]);
  assert.deepEqual(
    run(
      [
        [0, olaPage({ who: "asking", rows: bare })],
        [4000, olaPage({ rows: row("Auto", slot("", true)) })],
        [6000, olaPage()],
      ],
      0,
    ),
    [[7500, "ok"]],
  );
  // Fares that came too late to stand still.
  assert.deepEqual(
    run(
      [
        [0, waiting],
        [14_500, olaPage()],
      ],
      0,
    ),
    [[15_000, "notDrawn"]],
  );
});

test("why a list wasn't read comes as a code of counts, through the app's own check", () => {
  const rows = row("Auto", slot("Lime 7")) + row("Bike");
  const code = "noFares-rows2-slots2-filled1-words";
  assert.deepEqual(run([[0, olaPage({ rows })]], 0), [[15_000, code]]);
  assert.deepEqual(run([[0, olaPage({ rows })]], 2), [
    [15_000, `${code}-refused2`],
  ]);
  assert.deepEqual(statusOf({ state: "changed", code }, 0), {
    state: "changed",
    code,
  });
  assert.deepEqual(run([[0, olaPage({ rows: GREY })]], 3), [
    [15_000, "notDrawn-refused3"],
  ]);
  // No other answer changes its name with that.
  assert.deepEqual(
    run([[0, "<html><body>Too many requests</body></html>"]], 3),
    [[1500, "tooMany"]],
  );
});

test("without the rule nothing is read; the script presses nothing and asks nobody", () => {
  assert.deepEqual(run([[0, olaPage()]]), [[0, "noRule"]]);
  assert.doesNotMatch(
    script,
    /\.click\(|\.focus\(|\.submit\(|dispatchEvent|fetch\(|XMLHttp|sendBeacon|cookie|[lL]ocalStorage|location\./,
  );
});

test("no address that asks for a ride is on the rule's list, and every form, frame and worker is refused", () => {
  const paths: string[] = OLA_RULE.match(/"\/[^"]*"/g) ?? [];
  assert.ok(paths.includes('"/data-api/category-fare/p2p"'));
  // A path that ends in a slash would let in all that lies under it.
  for (const path of paths) assert.doesNotMatch(path, /book|cancel|\/"$/);
  for (const part of ["form-action", "frame-src", "worker-src", "object-src"])
    assert.ok(OLA_RULE.includes(`${part} 'none'`), part);
});

const require = createRequire(import.meta.url);
const bundle = build({
  stdin: {
    contents:
      'export { CompanyRead } from "./CompanyRead.tsx"; export { loads } from "./memory.ts";',
    resolveDir: fileURLToPath(new URL("../rides", import.meta.url)),
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  jsx: "automatic",
  define: { __DEV__: "false" },
  plugins: [
    {
      name: "phone",
      setup({ onResolve }) {
        onResolve(
          {
            filter:
              /^(react|react\/.*|react-native.*|expo\/fetch|@react-native-async-storage\/.*)$/,
          },
          ({ path }) => ({ path, external: true }),
        );
      },
    },
  ],
});

/** One reading of one company as the app makes it. */
async function reading(t: TestContext) {
  const kept = new Map<string, string>();
  const modules: Record<string, unknown> = {
    "react-native": { StyleSheet: { create: Object }, View: "View" },
    "react-native-webview": { WebView: "WebView" },
    "expo/fetch": { fetch: async () => ({ ok: false }) },
    "@react-native-async-storage/async-storage": {
      getItem: async (key: string) => kept.get(key) ?? null,
      setItem: async (key: string, value: string) => kept.set(key, value),
    },
  };
  const module = { exports: {} as Record<string, unknown> };
  new Function(
    "require",
    "module",
    "exports",
    (await bundle).outputFiles[0]?.text ?? "",
  )((name: string) => modules[name] ?? require(name), module, module.exports);
  const { CompanyRead, loads } = module.exports as {
    CompanyRead: ComponentType<Record<string, unknown>>;
    loads: { take: (id: string) => Promise<unknown> };
  };
  return {
    loads,
    async open(id: string, url: string) {
      const done: unknown[] = [];
      let tree: ReturnType<typeof create> | undefined;
      await act(async () => {
        tree = create(
          createElement(CompanyRead, {
            id,
            url,
            trip,
            script: "read",
            done: (status: unknown) => done.push(status),
          }),
        );
      });
      t.after(() => act(async () => tree?.unmount()));
      const web = () => tree?.root.findAll((n) => String(n.type) === "WebView");
      return {
        done,
        web: () => web()?.[0]?.props ?? {},
        views: () =>
          tree?.root
            .findAll((n) => String(n.type) === "View")
            .map((n) => n.props.pointerEvents),
        say: (answer: unknown) =>
          act(async () =>
            web()?.[0]?.props.onMessage({
              nativeEvent: {
                url,
                data: JSON.stringify({ type: "thriftto-page", answer }),
              },
            }),
          ),
      };
    },
  };
}
const OUT = { state: "needs-user", why: "sign-in" };

test("our reading takes no touch, has the rule before the page's scripts and stays on its page", async (t) => {
  const app = await reading(t);
  const url = olaUrl(trip);
  const ola = await app.open("ola", url);
  assert.equal(ola.web().injectedJavaScriptBeforeContentLoaded, OLA_RULE);
  assert.deepEqual(ola.views(), ["none"]);
  const may = (to: string) =>
    ola.web().onShouldStartLoadWithRequest({ url: to });
  assert.equal(may(url), true);
  for (const to of [
    "https://book.olacabs.com/web-api/book",
    "https://book.olacabs.com/web-api/book/retry?bookingId=1",
    "https://book.olacabs.com//web-api/book",
    "https://book.olacabs.com/confirm-ride-p2p",
    "https://accounts.olacabs.com/",
    "https://book.olacabs.com.example.com/",
    "olacabs://app/launch",
  ])
    assert.equal(may(to), false, to);
  const other = await app.open("rapido", "https://m.rapido.bike/a?b");
  assert.equal(other.web().injectedJavaScriptBeforeContentLoaded, undefined);
});

test("signed out is no refusal for Ola: the next tap reads again; a refusal still rests", async (t) => {
  const app = await reading(t);
  const url = olaUrl(trip);
  for (let i = 0; i < 2; i++) {
    const ola = await app.open("ola", url);
    await ola.say(OUT);
    assert.deepEqual(ola.done, [{ state: "sign-in" }]);
  }
  const refused = await app.open("ola", url);
  await refused.say({ state: "blocked" });
  assert.deepEqual(refused.done, [{ state: "refused" }]);
  assert.deepEqual(await app.loads.take("ola"), { state: "refused" });
  // For a company whose page needs no sign-in it stays a reason to stop.
  const rapido = await app.open("rapido", "https://m.rapido.bike/a?b");
  await rapido.say(OUT);
  assert.deepEqual(await app.loads.take("rapido"), { state: "sign-in" });
});
