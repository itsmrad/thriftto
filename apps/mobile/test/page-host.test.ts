import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { type ComponentType, createElement, useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { SourceId } from "../../../packages/core/src/source.ts";
import { createLimiter } from "../engine/limiter.ts";
import type * as Host from "../engine/PageHost.tsx";
import { createEngine, type HostPage } from "../engine/runner.ts";
import { clock } from "./page-rig.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);

let made = 0;
/** A view that is made anew gets another number. */
function WebView(props: object) {
  return createElement("web", {
    ...props,
    made: useState(() => ++made)[0],
  });
}

async function host() {
  const time = clock();
  let ids = 0;
  const limiter = createLimiter({
    storage: { read: async () => null, write: async () => {} },
    ...time,
  });
  await new Promise((resolve) => setImmediate(resolve));
  const engine = createEngine({
    limiter,
    adapter: (id) => ({
      id,
      mode: "groceries",
      site: id as "blinkit",
      hosts: [`${id}.example`],
      frames: [],
    }),
    script: () => ";",
    id: () => `id${++ids}`,
    android: true,
    ...time,
  });
  const backs: (() => boolean)[] = [];
  const appState: ((state: string) => void)[] = [];
  const listen = <T>(list: T[], fn: T) => {
    list.push(fn);
    return { remove: () => void list.splice(list.indexOf(fn), 1) };
  };
  const deps: Record<string, unknown> = {
    "react-native": {
      StyleSheet: {
        create: (styles: unknown) => styles,
        absoluteFill: { position: "absolute" },
      },
      View: "View",
      useWindowDimensions: () => ({ width: 390, height: 844 }),
      AppState: {
        addEventListener: (_: string, fn: (state: string) => void) =>
          listen(appState, fn),
      },
      BackHandler: {
        addEventListener: (_: string, fn: () => boolean) => listen(backs, fn),
      },
    },
    "react-native-webview": { WebView },
  };
  const { code } = transformSync(
    readFileSync(new URL("../engine/PageHost.tsx", import.meta.url), "utf8"),
    { loader: "tsx", jsx: "automatic", format: "cjs" },
  );
  const module = { exports: {} as typeof Host };
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (id: string) =>
      id === "react" || id.startsWith("react/") ? require(id) : deps[id],
  });
  const log: string[] = [];
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      createElement(
        module.exports.PageHost as ComponentType<Record<string, unknown>>,
        {
          engine,
          inset: { top: 100, bottom: 34 },
          bar: (page: HostPage, goBack?: () => void) =>
            createElement("bar", { url: page.url, goBack }),
          back: (page: HostPage) => log.push(`back ${page.url}`),
        },
      ),
      {
        createNodeMock: () => ({
          injectJavaScript: (script: string) => log.push(script),
          goBack: () => log.push("history"),
        }),
      },
    );
  });
  const open = (source: SourceId) => {
    let page!: ReturnType<typeof engine.open>;
    act(() => {
      page = engine.open(
        {
          source,
          url: `https://${source}.example/`,
          keep: "held",
          timeoutMs: 15_000,
          answer: { safeParse: () => ({ success: false }) },
        },
        () => {},
      );
    });
    return page;
  };
  const named = (type: string) =>
    renderer.root.findAll((node) => String(node.type) === type);
  /** The box around each WebView. */
  const boxes = () =>
    named("web").map((web) => {
      let node = web.parent;
      while (node && String(node.type) !== "View") node = node.parent;
      assert.ok(node);
      return node.props;
    });
  return { engine, limiter, open, named, boxes, backs, appState, log };
}

test("showing a page keeps its WebView and place, and shuts the screens below out", async () => {
  const h = await host();
  const page = h.open("blinkit");
  h.open("zepto");
  const place = ({ style }: { style: object[] }) => {
    const { opacity, zIndex, ...rest } = Object.assign({}, ...style);
    return rest;
  };
  const before = h.boxes();
  const views = h.named("web").map((node) => node.props.made);
  assert.deepEqual(place(before[0] as never), {
    position: "absolute",
    left: 0,
    top: 100,
    width: 390,
    height: 710,
  });
  for (const box of before) {
    assert.equal(box.pointerEvents, "none");
    assert.equal(box.accessibilityElementsHidden, true);
    assert.equal(box.importantForAccessibility, "no-hide-descendants");
  }
  assert.equal(h.named("View")[0]?.props.pointerEvents, "box-none");
  assert.equal(h.named("bar").length, 0);

  act(() => page.show());
  const [shown, other] = h.boxes();
  assert.deepEqual(
    h.named("web").map((node) => node.props.made),
    views,
  );
  assert.deepEqual(place(shown as never), place(before[0] as never));
  assert.equal(shown?.pointerEvents, "auto");
  assert.equal(shown?.accessibilityViewIsModal, true);
  assert.equal(shown?.accessibilityElementsHidden, false);
  assert.equal(other?.pointerEvents, "none");
  assert.equal(h.named("View")[0]?.props.pointerEvents, "auto");
  assert.equal(h.named("bar")[0]?.props.url, "https://blinkit.example/");

  act(() => page.show(false));
  assert.equal(h.boxes()[0]?.pointerEvents, "none");
  assert.equal(h.named("bar").length, 0);
  act(() => page.close());
  assert.equal(h.named("web").length, 1);
});

test("Android's back button goes through the page's own history first", async () => {
  const h = await host();
  const page = h.open("blinkit");
  assert.equal(h.backs.length, 0);
  act(() => page.show());
  const web = h.named("web")[0]?.props;
  assert.equal(h.named("bar")[0]?.props.goBack, undefined);
  assert.equal(h.backs[0]?.(), true);
  act(() => web?.onNavigationStateChange({ canGoBack: true }));
  assert.equal(h.backs.length, 1);
  h.backs[0]?.();
  h.named("bar")[0]?.props.goBack();
  assert.deepEqual(h.log, [
    "back https://blinkit.example/",
    "history",
    "history",
  ]);
  act(() => page.show(false));
  assert.equal(h.backs.length, 0);
});

test("each WebView is wired to the engine, and a new script never reloads it", async () => {
  const h = await host();
  h.open("blinkit");
  const web = () => h.named("web")[0]?.props;
  const source = web()?.source;
  assert.equal(source.uri, "https://blinkit.example/");
  assert.equal(web()?.setSupportMultipleWindows, false);
  // "Started" makes the engine ask this very view who is there.
  web()?.onLoadStart();
  const ask = h.log[0]?.match(/"ask":"(\w+)"/)?.[1];
  assert.ok(ask);
  const token = web()?.injectedJavaScript.match(/"token":"(\w+)"/)?.[1];
  const say = (extra: object) =>
    act(() =>
      web()?.onMessage({
        nativeEvent: {
          url: "https://blinkit.example",
          data: JSON.stringify({
            type: "thriftto-page",
            token,
            doc: "one",
            ...extra,
          }),
        },
      }),
    );
  say({ hello: ask });
  assert.equal(
    web()?.onShouldStartLoadWithRequest({
      url: "store-app://open",
      isTopFrame: true,
    }),
    false,
  );
  assert.equal(web()?.source, source);
  act(() => h.appState[0]?.("background"));
  h.open("zepto");
  assert.equal(h.named("web").length, 1);
  act(() => h.appState[0]?.("active"));
  assert.equal(h.named("web").length, 2);
  // The answer doesn't fit the contract, so the page goes.
  say({ answer: { state: "ok" } });
  assert.deepEqual(
    h.named("web").map((node) => node.props.source.uri),
    ["https://zepto.example/"],
  );
  act(() =>
    h.named("web")[0]?.props.onHttpError({
      nativeEvent: { statusCode: 429, url: "https://zepto.example/" },
    }),
  );
  assert.equal(h.named("web").length, 0);
  assert.ok(h.limiter.pausedUntil("zepto"));
});
