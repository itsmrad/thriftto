import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { type ComponentType, createElement } from "react";
import { act, create, type ReactTestInstance } from "react-test-renderer";
import { loginSite } from "../capture.bundle.ts";
import { isBookingAddress } from "../login-address.ts";
import * as check from "../login-check.ts";

const BOOK = "https://book.olacabs.com/";
const SIGN_IN = "https://accounts.olacabs.com/?test=1";
const form = { x: 0, y: 100, w: 390, h: 500, id: 1 };
const top = (over: object = {}) =>
  JSON.stringify({ t: "top", form, why: "", signedIn: "no", page: 1, ...over });
const frame = (shows = true, unknown = "") =>
  JSON.stringify({ t: "frame", form: shows, unknown });

function open(at = 1000) {
  let state = check.freshCover();
  state = check.coverMessage(state, top(), BOOK, at);
  state = check.coverMessage(state, frame(), SIGN_IN, at);
  return check.coverMessage(state, top(), BOOK, at);
}

test("covered until the page and the form have both answered", () => {
  let state = check.freshCover();
  assert.equal(check.coverView(state, 0).hole, undefined);
  state = check.coverMessage(state, top(), BOOK, 1000);
  state = check.coverMessage(state, top(), BOOK, 1000);
  assert.equal(check.coverView(state, 1000).hole, undefined);
  state = check.coverMessage(state, frame(), SIGN_IN, 1000);
  assert.deepEqual(check.coverView(state, 1000).hole, {
    x: 0,
    y: 100,
    w: 390,
    h: 500,
  });
});

test("covered again for every doubt", () => {
  const state = open();
  assert.ok(check.coverView(state, 1500).hole);
  const covered = [
    check.coverView(state, 2500),
    check.coverView(
      check.coverMessage(state, top({ form: null }), BOOK, 1200),
      1200,
    ),
    check.coverView(
      check.coverMessage(state, frame(false), SIGN_IN, 1200),
      1200,
    ),
    check.coverView(
      check.coverMessage(state, frame(true, "Continue (a)"), SIGN_IN, 1200),
      1200,
    ),
    check.coverView(
      check.coverMessage(state, top({ page: 2 }), BOOK, 1200),
      1200,
    ),
    check.coverView(
      check.coverMessage(state, top({ form: { ...form, id: 2 } }), BOOK, 1200),
      1200,
    ),
    check.coverView(check.coverMessage(state, "nonsense", BOOK, 1200), 1200),
    check.coverView(check.coverChanged(state), 1000),
    check.coverView(check.coverFailed(state), 1000),
    check.coverView(check.coverActive(state, false), 1000),
    check.coverView(
      check.coverActive(check.coverActive(state, false), true),
      1000,
    ),
  ];
  for (const view of covered) {
    assert.equal(view.hole, undefined);
    assert.ok(view.reason);
  }
});

test("after sign-in it stays covered, whatever the page says next", () => {
  let state = check.coverMessage(open(), top({ signedIn: "yes" }), BOOK, 1200);
  state = check.coverChanged(state);
  for (const data of [top(), top(), frame(), top()])
    state = check.coverMessage(
      state,
      data,
      data.includes('"frame"') ? SIGN_IN : BOOK,
      1300,
    );
  assert.equal(check.coverView(state, 1300).hole, undefined);
  assert.equal(check.coverView(state, 1300).signedIn, "yes");
});

test("an answer counts only from the address it claims to be", () => {
  for (const [data, url] of [
    [frame(), BOOK],
    [frame(), "https://accounts.olacabs.com.example.test/"],
    [top(), SIGN_IN],
    [top(), "https://example.test/"],
    [top(), ""],
  ] as const) {
    let state = check.coverChanged(open());
    state = check.coverMessage(state, data, url, 1000);
    state = check.coverMessage(state, data, url, 1000);
    assert.equal(check.coverView(state, 1000).hole, undefined, url);
  }
  for (const data of [
    top({ form: { ...form, w: -1 } }),
    top({ form: { ...form, x: "0" } }),
    top({ extra: "typed text" }),
    JSON.stringify({ t: "frame", form: true, unknown: "", extra: 1 }),
    JSON.stringify({ t: "frame", form: true }),
  ]) {
    const state = check.coverMessage(open(), data, BOOK, 1000);
    assert.equal(check.coverView(state, 1000).hole, undefined, data);
  }
});

test("a booking address is refused and the cancel address is not", () => {
  for (const url of [
    "/web-api/book",
    "/web-api/book?x=1",
    "/web-api/book/retry?again=1",
    "/web-api/%62ook",
    "/WEB-API/BOOK/",
    "/data-api/prebook?again=1",
    "https://book.olacabs.com/web-api/book",
    "/web-api/%zz",
  ])
    assert.equal(isBookingAddress(url, BOOK), true, url);
  for (const url of [
    "/web-api/book/abort",
    "/pwa-api/book/abort",
    "/pwa-api/profile",
    "/data-api/category-fare/p2p",
    "/getAuthToken",
    BOOK,
  ])
    assert.equal(isBookingAddress(url, BOOK), false, url);
});

test("only Ola's two addresses load as the page", () => {
  for (const url of [BOOK, SIGN_IN, check.START_URL])
    assert.equal(check.allowInWebView(url, true), true, url);
  for (const url of [
    "https://m.uber.com/go/home",
    "https://m.rapido.bike/",
    "https://olacabs.com/",
    "https://book.olacabs.com/app/launch",
    "https://book.olacabs.com/web-api/book",
    "https://book.olacabs.com.example.test/",
    "https://user@book.olacabs.com/",
    "http://book.olacabs.com/",
    "olacabs://book",
    "about:blank",
    "not a url",
  ])
    assert.equal(check.allowInWebView(url, true), false, url);
  assert.equal(check.allowInWebView("about:blank", false), true);
  assert.equal(check.allowInWebView("olacabs://book", false), false);
  assert.equal(
    check.allowInWebView("https://book.olacabs.com/web-api/book", false),
    false,
  );
});

test("a normal build speaks to Ola's two addresses and no made-up one", () => {
  assert.deepEqual(loginSite, {
    book: "https://book.olacabs.com",
    signIn: "https://accounts.olacabs.com",
    label: "",
  });
  assert.doesNotMatch(check.PAGE_SCRIPT, /127\.0\.0\.1|localhost|8799|example/);
});

test("nothing names Uber or Rapido, and nothing reads or keeps input", () => {
  for (const name of [
    "LoginCheck.tsx",
    "login-check.ts",
    "login-address.ts",
    "login-dom.ts",
    "login-form.ts",
    "login-windows.ts",
    "login-look-inject.ts",
    "login-rule-inject.ts",
    "login-taps-inject.ts",
    "login-calls-inject.ts",
  ]) {
    const source = readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /uber|rapido/i, name);
    assert.doesNotMatch(
      source,
      /\.value\b|\.key\b|keyCode|clipboardData/,
      name,
    );
    assert.doesNotMatch(
      source,
      /cookie\b(?!sEnabled)|localStorage|sessionStorage|indexedDB|console\.|SecureStore|AsyncStorage/i,
      name,
    );
  }
});

// The screen itself, with React Native stood in for.
function screen() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const require = createRequire(import.meta.url);
  const source = readFileSync(
    new URL("../LoginCheck.tsx", import.meta.url),
    "utf8",
  );
  const { code } = transformSync(source, {
    loader: "tsx",
    jsx: "automatic",
    format: "cjs",
  });
  const seen = { injected: [] as string[], focus: 0, blur: 0, dismiss: 0 };
  let appState: (state: string) => void = () => {};
  let tick: () => void = () => {};
  let clock = 1000;
  const module = { exports: {} as { default?: ComponentType } };
  runInNewContext(code, {
    module,
    exports: module.exports,
    Date: { now: () => clock },
    setInterval: (run: () => void) => {
      tick = run;
      return 1;
    },
    clearInterval: () => {},
    require: (id: string) => {
      if (id === "react" || id.startsWith("react/")) return require(id);
      if (id === "./login-check") return check;
      if (id === "./ui")
        return { palette: {}, scheme: "dark", Button: "button", Bar: "bar" };
      if (id === "react-native-webview") return { WebView: "web" };
      if (id === "react-native-safe-area-context")
        return { SafeAreaProvider: "provider", SafeAreaView: "safe" };
      return {
        StyleSheet: { create: (styles: unknown) => styles },
        View: "view",
        Text: "text",
        TextInput: "input",
        StatusBar: "statusbar",
        Platform: { OS: "ios" },
        Keyboard: { dismiss: () => seen.dismiss++ },
        AppState: {
          currentState: "active",
          addEventListener: (_: string, run: (state: string) => void) => {
            appState = run;
            return { remove: () => {} };
          },
        },
      };
    },
  });
  assert.ok(module.exports.default);
  const Component = module.exports.default;
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(createElement(Component), {
      createNodeMock: (node) => {
        if (node.type === "web")
          return {
            injectJavaScript: (script: string) => seen.injected.push(script),
          };
        if (node.type === "input")
          return { focus: () => seen.focus++, blur: () => seen.blur++ };
        return null;
      },
    });
  });
  const all = (type: string) =>
    renderer.root.findAll((node) => String(node.type) === type);
  const button = (label: string) =>
    all("button").find((node) => node.props.accessibilityLabel === label);
  const web = () => all("web")[0] as ReactTestInstance;
  const by = (id: string) =>
    renderer.root.findAll(
      (node) => typeof node.type === "string" && node.props.testID === id,
    );
  return {
    seen,
    all,
    button,
    web,
    by,
    press: (label: string) => act(() => button(label)?.props.onPress()),
    send: (data: string, url: string) =>
      act(() => web().props.onMessage({ nativeEvent: { data, url } })),
    run: (fn: () => void) => act(fn),
    appState: (state: string) => act(() => appState(state)),
    wait: (ms: number) =>
      act(() => {
        clock += ms;
        tick();
      }),
    text: () =>
      all("text")
        .flatMap((node) => node.children)
        .join(" "),
  };
}

function uncover(s: ReturnType<typeof screen>) {
  s.send(top(), BOOK);
  s.send(frame(), SIGN_IN);
  s.send(top(), BOOK);
}

test("the screen is covered at once and opens a hole only over the form", () => {
  const s = screen();
  s.press("Open Ola");
  assert.equal(s.by("cover").length, 1);
  assert.equal(s.by("page")[0]?.props.accessibilityElementsHidden, true);
  // Covered, no touch and no hovering mouse can get to the web view.
  assert.equal(s.by("page")[0]?.props.pointerEvents, "none");
  uncover(s);
  assert.equal(s.by("page")[0]?.props.pointerEvents, "auto");
  const covers = s.by("cover").map((node) => node.props.style.at(-1));
  assert.equal(covers.length, 4);
  // No cover reaches into the form; together they are everything around it.
  assert.deepEqual(JSON.parse(JSON.stringify(covers)), [
    { left: 0, right: 0, top: 0, height: 100 },
    { left: 0, right: 0, top: 600, bottom: 0 },
    { left: 0, width: 0, top: 100, height: 500 },
    { left: 390, right: 0, top: 100, height: 500 },
  ]);
  assert.equal(s.by("page")[0]?.props.accessibilityElementsHidden, false);
});

test("a form at the very top still gets four cover pieces, each its own", () => {
  const s = screen();
  s.press("Open Ola");
  const atTop = top({ form: { ...form, y: 0 } });
  for (const data of [atTop, frame(), atTop])
    s.send(data, data === atTop ? BOOK : SIGN_IN);
  const errors: unknown[] = [];
  const keys = s.by("cover").map((node) => {
    const { _fiber } = node as unknown as { _fiber: { key: string | null } };
    if (!_fiber.key) errors.push(node);
    return _fiber.key;
  });
  assert.deepEqual(errors, []);
  assert.equal(new Set(keys).size, 4);
});

test("the line says which control on the sign-in page is not known", () => {
  const s = screen();
  s.press("Open Ola");
  s.send(top(), BOOK);
  s.send(frame(false, "Continue (button)"), SIGN_IN);
  s.send(top(), BOOK);
  assert.equal(s.by("cover").length, 1);
  assert.match(s.text(), /Not known on the sign-in page: Continue \(button\)/);
  s.send(top({ form: null, why: "lies on the sign-in frame: div" }), BOOK);
  assert.equal(s.by("cover").length, 1);
  assert.match(s.text(), /On Ola's page: lies on the sign-in frame: div/);
});

test("cover returns, and takes the keyboard with it, on each change", () => {
  const changes: ((s: ReturnType<typeof screen>) => void)[] = [
    (s) => s.send(top({ form: null }), BOOK),
    (s) => s.send(frame(false), SIGN_IN),
    (s) => s.wait(1500),
    (s) => s.run(() => s.web().props.onLoadStart()),
    (s) => s.run(() => s.by("page")[0]?.parent?.props.onLayout()),
    (s) => s.run(() => s.web().props.onNavigationStateChange()),
    (s) => s.run(() => s.web().props.onContentProcessDidTerminate()),
    (s) => s.run(() => s.web().props.onError()),
    (s) => s.appState("background"),
    (s) => s.appState("inactive"),
  ];
  for (const change of changes) {
    const s = screen();
    s.press("Open Ola");
    uncover(s);
    assert.equal(s.by("cover").length, 4);
    const before = s.seen.blur;
    change(s);
    assert.equal(s.by("cover").length, 1);
    assert.equal(s.seen.blur, before + 1);
    assert.equal(s.seen.focus, s.seen.blur);
  }
});

test("back from another app stays covered until the form answers again", () => {
  const s = screen();
  s.press("Open Ola");
  uncover(s);
  s.appState("background");
  s.appState("active");
  assert.equal(s.by("cover").length, 1);
  uncover(s);
  assert.equal(s.by("cover").length, 4);
});

test("the page is guarded in every frame and never opens a window", () => {
  const s = screen();
  s.press("Open Ola");
  const props = s.web().props;
  assert.equal(props.injectedJavaScriptBeforeContentLoaded, check.PAGE_SCRIPT);
  assert.equal(
    props.injectedJavaScriptBeforeContentLoadedForMainFrameOnly,
    false,
  );
  assert.equal(props.setSupportMultipleWindows, false);
  assert.equal(props.javaScriptCanOpenWindowsAutomatically, false);
  assert.equal(props.allowsBackForwardNavigationGestures, false);
  assert.equal(props.allowsLinkPreview, false);
  assert.equal(props.webviewDebuggingEnabled, false);
  s.run(() =>
    props.onOpenWindow({ nativeEvent: { targetUrl: `${BOOK}ride` } }),
  );
  assert.deepEqual({ ...s.web().props.source }, { uri: check.START_URL });
  let allowed: boolean | undefined;
  s.run(() => {
    allowed = props.onShouldStartLoadWithRequest({
      url: "https://book.olacabs.com/web-api/book",
      isTopFrame: true,
    });
  });
  assert.equal(allowed, false);
});

test("one company, one sign-in button, no reload, and Back closes the page", () => {
  const s = screen();
  assert.deepEqual(
    s.all("button").map((node) => node.props.accessibilityLabel),
    ["Open Ola"],
  );
  s.press("Open Ola");
  assert.deepEqual(
    s.all("button").map((node) => node.props.accessibilityLabel),
    ["Back", "Sign in to Ola"],
  );
  s.press("Sign in to Ola");
  assert.deepEqual(s.seen.injected, [check.PRESS_LOGIN_SCRIPT]);
  s.send(top({ form: null }), BOOK);
  s.send(JSON.stringify({ t: "press", pressed: false }), BOOK);
  assert.match(s.text(), /LOG IN/);
  s.send(top({ signedIn: "yes" }), BOOK);
  assert.match(s.text(), /signed in:\s+yes/);
  assert.equal(s.by("cover").length, 1);
  s.press("Back");
  assert.equal(s.all("web").length, 0);
  s.press("Open Ola");
  assert.match(s.text(), /signed in:\s+unknown/);
});
