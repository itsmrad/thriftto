import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { type ComponentType, createElement } from "react";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";
import ts from "typescript";
import * as tokens from "../tokens.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);

/** Files that take every size and colour from tokens.ts. Each new screen of the look joins the list. */
const LOOK = ["Home.tsx", "kit/parts.tsx"];

const sized =
  /^(padding|margin|gap$|rowGap$|columnGap$|fontSize$|lineHeight$|radius$)|Radius$/;
const colour = /#[0-9a-f]{3,8}\b|\b(rgb|hsl)a?\(/i;

/** Sizes and colours written as values. Doesn't follow a number that comes in through a name. */
function rawValues(source: string) {
  const file = ts.createSourceFile(
    "look.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: string[] = [];
  const visit = (node: ts.Node, inSize: boolean) => {
    if (
      ts.isStringLiteralLike(node)
        ? colour.test(node.text) || (inSize && /\d/.test(node.text))
        : inSize && ts.isNumericLiteral(node) && Number(node.text) !== 0
    )
      found.push(node.parent.getText(file));
    const named = ts.isPropertyAssignment(node) || ts.isJsxAttribute(node);
    const within =
      inSize ||
      (named && sized.test(node.name.getText(file).replace(/["']/g, "")));
    ts.forEachChild(node, (child) => visit(child, within));
  };
  visit(file, false);
  return found;
}

test("files on the list take sizes and colours from tokens.ts", () => {
  for (const name of LOOK)
    assert.deepEqual(
      rawValues(readFileSync(new URL(`../${name}`, import.meta.url), "utf8")),
      [],
      name,
    );
});

test("the check refuses a raw value and lets the allowed ones through", () => {
  for (const raw of [
    "const s = { padding: 14 }",
    "const s = { paddingVertical: ios ? 14 : space.m }",
    "const s = { marginTop: -4 }",
    "const s = { gap: space.s + 2 }",
    "const s = { 'padding': '5%' }",
    "const s = { borderRadius: Math.min(size, 9) }",
    "const s = { borderTopLeftRadius: 9 }",
    "const s = { fontSize: 13 }",
    "const s = { lineHeight: 18 }",
    "const s = <View style={{ rowGap: 6 }} />",
    "const s = <Material radius={22} />",
    'const s = <Icon color="#949C9B" />',
    'const s = { boxShadow: "0px 1px 2px #0003" }',
    'const s = { color: "rgba(0, 0, 0, 0.5)" }',
  ])
    assert.equal(rawValues(raw).length, 1, raw);
  assert.deepEqual(
    rawValues(
      "const s = { padding: 0, gap: space.m, borderRadius: radius.l, minHeight: 52, borderWidth: StyleSheet.hairlineWidth, ...type.label }",
    ),
    [],
  );
});

type Style = Record<string, unknown>;
const flatten = (style: unknown): Style =>
  Object.assign({}, ...[style].flat(Number.POSITIVE_INFINITY));

/** Reaches its end at once; `at` is where a style stands now. */
class Value {
  now: number;
  constructor(now: number) {
    this.now = now;
  }
  setValue(now: number) {
    this.now = now;
  }
  interpolate({ outputRange: [from, to] }: { outputRange: number[] }) {
    return { at: () => Number(from) + (Number(to) - Number(from)) * this.now };
  }
}
const timings: { duration: number }[] = [];
const Animated = {
  Value,
  View: "Animated.View",
  createAnimatedComponent: (component: unknown) => component,
  timing: (value: Value, to: { toValue: number; duration: number }) => ({
    start(done?: (end: { finished: boolean }) => void) {
      timings.push(to);
      value.now = to.toValue;
      done?.({ finished: true });
    },
    stop() {},
  }),
};

function loadParts(
  os: string,
  scheme: string,
  fontScale: number,
  still = false,
  insets = { page: 34, window: 34 },
) {
  const native = {
    Animated,
    // Answers at once, so a part is drawn with the phone's own choice.
    AccessibilityInfo: {
      isReduceMotionEnabled: () => new Promise(() => {}),
      addEventListener: (_: string, told: (on: boolean) => void) => {
        told(still);
        return { remove() {} };
      },
    },
    Modal: "Modal",
    ScrollView: "ScrollView",
    KeyboardAvoidingView: "KeyboardAvoidingView",
    Platform: { OS: os, Version: 30 },
    Appearance: { getColorScheme: () => scheme },
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten,
      hairlineWidth: 0.5,
    },
    Easing: { out: () => undefined, bezier: () => undefined },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale }),
    Pressable: "Pressable",
    View: "View",
    Text: "Text",
    ActivityIndicator: "Spinner",
  };
  const load = (path: string): Record<string, unknown> => {
    const { code } = transformSync(
      readFileSync(new URL(path, import.meta.url), "utf8"),
      { loader: "tsx", jsx: "automatic", format: "cjs" },
    );
    const module = { exports: {} };
    runInNewContext(code, {
      module,
      exports: module.exports,
      console,
      require: (id: string) => modules[id] ?? require(id),
    });
    return module.exports;
  };
  const modules: Record<string, unknown> = {
    "react-native": native,
    "react-native-safe-area-context": {
      SafeAreaView: "SafeArea",
      initialWindowMetrics: { insets: { bottom: insets.window } },
      useSafeAreaInsets: () => ({
        top: 47,
        bottom: insets.page,
        left: 0,
        right: 0,
      }),
    },
    "react-native-svg": { __esModule: true, default: "Svg", Path: "Path" },
    "expo-glass-effect": {},
    "expo-haptics": { selectionAsync: async () => {} },
    "expo-system-ui": { setBackgroundColorAsync: async () => {} },
    "./store-icons": { useStoreIcon: () => undefined },
    "./tokens": tokens,
    "../tokens": tokens,
  };
  const ui = load("../ui.tsx");
  modules["../ui"] = ui;
  return { ...load("../kit/parts.tsx"), Sheet: ui.Sheet } as Record<
    "Action" | "Chip" | "Tag" | "Tile" | "Row" | "Sheet",
    ComponentType<Record<string, unknown>>
  >;
}

function show(
  name: keyof ReturnType<typeof loadParts>,
  props: Record<string, unknown>,
  {
    os = "ios",
    scheme = "light",
    fontScale = 1,
    still = false,
    insets = { page: 34, window: 34 },
  } = {},
) {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      createElement(
        loadParts(os, scheme, fontScale, still, insets)[name],
        props,
      ),
    );
  });
  return tree.root;
}
const all = (root: ReactTestInstance, type: string) =>
  root.findAll((node) => (node.type as unknown) === type);
const only = (root: ReactTestInstance, type: string) => {
  const [node, ...more] = all(root, type);
  assert.ok(node && !more.length, `one ${type}`);
  return node;
};
const styleOf = (node: ReactTestInstance) => flatten(node.props.style);
const textOf = (root: ReactTestInstance) =>
  all(root, "Text").map((node) => node.props.children);
const nothing = () => {};
const palettes = Object.entries(tokens.themes);

const samples: [Parameters<typeof show>[0], Record<string, unknown>][] = [
  ["Action", { label: "Connect stores", kind: "main", onPress: nothing }],
  ["Chip", { label: "Lowest price", chosen: false, onPress: nothing }],
  ["Tag", { label: "Lowest of the 6 stores checked", kind: "low" }],
  ["Tag", { label: "Price from yesterday", kind: "warn" }],
  [
    "Tile",
    { label: "Vegetables", width: 80, children: "icon", onPress: nothing },
  ],
  ["Row", { title: "Sector 29", detail: "Gurugram", onPress: nothing }],
];

test("words are never cut or shrunk, at text scale 1 and 3", () => {
  for (const os of ["ios", "android"])
    for (const fontScale of [1, 3])
      for (const [name, props] of samples) {
        const at = `${name} ${os} ${fontScale}`;
        const root = show(name, props, { os, fontScale });
        assert.ok(all(root, "Text").length, at);
        for (const text of all(root, "Text")) {
          for (const limit of [
            "numberOfLines",
            "adjustsFontSizeToFit",
            "allowFontScaling",
            "maxFontSizeMultiplier",
          ])
            assert.equal(text.props[limit], undefined, `${at} ${limit}`);
          for (
            let box: ReactTestInstance | null = text;
            box;
            box = box.parent
          ) {
            if (typeof box.type !== "string") continue;
            assert.equal(styleOf(box).height, undefined, at);
            assert.equal(styleOf(box).maxHeight, undefined, at);
          }
        }
        for (const button of all(root, "Pressable")) {
          const { minHeight, minWidth } = styleOf(button);
          const target = os === "ios" ? 44 : 48;
          assert.ok(Number(minHeight) >= target, `${at} height`);
          assert.ok(Number(minWidth) >= target, `${at} width`);
        }
      }
});

test("a busy action can't be pressed again and keeps its name", () => {
  let presses = 0;
  const props = { label: "Confirm", kind: "main", onPress: () => presses++ };
  const ready = only(show("Action", props), "Pressable");
  act(() => ready.props.onPress());
  assert.equal(presses, 1);
  assert.equal(ready.props.disabled, false);

  const root = show("Action", { ...props, icon: "pin", busy: true });
  const busy = only(root, "Pressable");
  assert.equal(busy.props.disabled, true);
  assert.equal(busy.props.accessibilityLabel, "Confirm");
  assert.deepEqual(
    { ...busy.props.accessibilityState },
    { busy: true, disabled: true },
  );
  assert.deepEqual(textOf(root), ["Confirm"]);
  only(root, "Spinner");
});

test("a disabled action is grey, at full strength, and does nothing", () => {
  const root = show("Action", {
    label: "Confirm",
    kind: "main",
    disabled: true,
    onPress: nothing,
  });
  const button = only(root, "Pressable");
  assert.equal(button.props.disabled, true);
  assert.equal(button.props.accessibilityState.disabled, true);
  assert.equal(styleOf(button).backgroundColor, tokens.themes.light.tile);
  assert.equal(styleOf(button).opacity, 1);
  assert.equal(styleOf(only(root, "Text")).color, tokens.themes.light.muted);
});

test("a chip says and shows that it is chosen", () => {
  for (const [scheme, c] of palettes)
    for (const chosen of [true, false]) {
      const props = { label: "Milk", chosen, onPress: nothing };
      const root = show("Chip", props, { scheme });
      const button = only(root, "Pressable");
      assert.equal(button.props.accessibilityRole, "button");
      assert.deepEqual(
        { ...button.props.accessibilityState },
        { selected: chosen },
      );
      assert.equal(
        styleOf(button).backgroundColor,
        chosen ? c.ivory : undefined,
      );
      assert.equal(styleOf(only(root, "Text")).color, chosen ? c.ink : c.ivory);
      const radio = only(
        show("Chip", { ...props, role: "radio" }),
        "Pressable",
      );
      assert.equal(radio.props.accessibilityRole, "radio");
      assert.deepEqual(
        { ...radio.props.accessibilityState },
        { checked: chosen },
      );
    }
});

test("a warning tag always has its sign and its words, and no tag is a button", () => {
  for (const [scheme, c] of palettes)
    for (const kind of ["warn", "low", "plain"]) {
      const root = show("Tag", { label: "Price is old", kind }, { scheme });
      assert.deepEqual(textOf(root), ["Price is old"]);
      assert.equal(all(root, "Pressable").length, 0);
      const signs = all(root, "Path");
      assert.deepEqual(
        signs.map((sign) => sign.props.fill),
        kind === "warn" ? [c.amber] : [],
      );
    }
  const sign = (fontScale: number) =>
    only(show("Tag", { label: "Old", kind: "warn" }, { fontScale }), "Svg")
      .props.width;
  assert.equal(sign(3), 3 * sign(1));
});

test("words and signs stand out from the ground of their part", () => {
  for (const [scheme, c] of palettes) {
    for (const kind of ["main", "quiet", "danger"])
      for (const disabled of [false, true]) {
        const root = show(
          "Action",
          { label: "Go", kind, disabled, onPress: nothing },
          { scheme },
        );
        const ground = styleOf(only(root, "Pressable")).backgroundColor;
        const ink = styleOf(only(root, "Text")).color;
        assert.ok(
          tokens.contrast(String(ink), String(ground)) >= 4.5,
          `${scheme} ${kind} ${disabled}`,
        );
      }
    assert.ok(tokens.contrast(c.ivory, c.band) >= 4.5, `${scheme} tag`);
    assert.ok(tokens.contrast(c.amber, c.band) >= 3, `${scheme} sign`);
    assert.ok(tokens.contrast(c.outline, c.ink) >= 3, `${scheme} chip edge`);
  }
});

test("large text puts a tile's words beside the square and a row's end under its title", () => {
  const tile = { label: "Vegetables", width: 80, onPress: nothing };
  const small = styleOf(only(show("Tile", tile), "Pressable"));
  assert.equal(small.flexDirection, "column");
  assert.equal(small.width, 80);
  const large = styleOf(
    only(show("Tile", tile, { fontScale: 1.4 }), "Pressable"),
  );
  assert.equal(large.flexDirection, "row");
  assert.equal(large.width, undefined);

  const row = { title: "Milk", end: createElement("Price") };
  const beside = (fontScale: number) => {
    const root = show("Row", row, { fontScale });
    return only(root, "Price").parent === all(root, "View")[0];
  };
  assert.equal(beside(1), true);
  assert.equal(beside(1.4), false);
});

test("a long tag at a row's end wraps and leaves the title its width", () => {
  const { Row, Tag } = loadParts("ios", "light", 1);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      createElement(Row, {
        title: "Milk",
        end: createElement(Tag, {
          label: "Lowest of the 6 stores checked",
          kind: "low",
        }),
      }),
    );
  });
  const [, words, tag] = all(tree.root, "View").map(styleOf);
  assert.equal(words?.minWidth, "40%");
  assert.equal(tag?.flexShrink, 1);
});

test("a row to press is one button that leaves its words to the screen reader; the last row has no line", () => {
  const button = only(
    show("Row", { title: "Milk", onPress: nothing }),
    "Pressable",
  );
  assert.equal(button.props.accessibilityLabel, undefined);
  assert.equal(styleOf(button).borderBottomWidth, 0.5);
  const last = show("Row", { title: "Milk", last: true });
  assert.equal(all(last, "Pressable").length, 0);
  const [box] = all(last, "View");
  assert.ok(box);
  assert.equal(styleOf(box).borderBottomWidth, undefined);
});

test("a row to press has an arrow unless something else stands there; a spoken name wins over the words", () => {
  const arrows = (props: object) =>
    all(show("Row", { title: "Milk", ...props }), "Path").length;
  assert.equal(arrows({ onPress: nothing }), 1);
  assert.equal(arrows({}), 0);
  assert.equal(arrows({ onPress: nothing, end: "₹29" }), 0);
  for (const [name, props] of [
    ["Row", { title: "Milk" }],
    ["Chip", { label: "Milk" }],
  ] as const) {
    const spoken = "Search for Milk";
    const part = show(name, { ...props, spoken, onPress: nothing });
    assert.equal(only(part, "Pressable").props.accessibilityLabel, spoken);
  }
});

test("a pressed part changes its ground, a chosen chip stays filled", () => {
  const c = tokens.themes.light;
  const pressed = (name: Parameters<typeof show>[0], props: object) => {
    const root = show(name, { onPress: nothing, ...props });
    act(() => only(root, "Pressable").props.onPressIn());
    return root;
  };
  const ground = (root: ReactTestInstance, type = "Pressable") =>
    styleOf(all(root, type)[0] as ReactTestInstance).backgroundColor;
  const row = pressed("Row", { title: "Milk" });
  assert.equal(ground(row), c.press);
  act(() => only(row, "Pressable").props.onPressOut());
  assert.equal(ground(row), undefined);
  assert.equal(
    ground(pressed("Tile", { label: "Milk", width: 80 }), "View"),
    c.press,
  );
  assert.equal(
    ground(pressed("Chip", { label: "Milk", chosen: false })),
    c.press,
  );
  assert.equal(
    ground(pressed("Chip", { label: "Milk", chosen: true })),
    c.ivory,
  );
});

test("a press shrinks a filled button, dims a bare one and only changes a row's ground", () => {
  const press = (
    name: Parameters<typeof show>[0],
    props: object,
    still = false,
    os = "ios",
  ) => {
    const button = only(
      show(name, { onPress: nothing, ...props }, { still, os }),
      "Pressable",
    );
    const read = () => {
      const { opacity, transform } = styleOf(button) as {
        opacity?: ReturnType<Value["interpolate"]>;
        transform?: { scale: ReturnType<Value["interpolate"]> }[];
      };
      return [transform?.[0]?.scale.at(), opacity?.at?.()];
    };
    timings.length = 0;
    act(() => button.props.onPressIn());
    const down = read();
    act(() => button.props.onPressOut());
    assert.ok(timings.every(({ duration }) => duration <= 150));
    return { down, up: read() };
  };
  const main = { label: "Go", kind: "main" };
  assert.deepEqual(press("Action", main), {
    down: [0.97, undefined],
    up: [1, undefined],
  });
  // Reduced motion: nothing changes its size.
  assert.deepEqual(press("Action", main, true).down, [undefined, 0.6]);
  // Android has its ripple.
  assert.deepEqual(press("Action", main, false, "android").down, [
    undefined,
    undefined,
  ]);
  for (const [name, props] of [
    ["Row", { title: "Milk" }],
    ["Chip", { label: "Milk", chosen: false }],
    ["Tile", { label: "Milk", width: 80 }],
  ] as const)
    assert.deepEqual(press(name, props).down, [undefined, undefined], name);
});

test("a sheet stands on the page's own ground, comes up from below, and only fades with reduced motion", () => {
  const sheet = (reduced: boolean, scheme = "light") => {
    timings.length = 0;
    const root = show(
      "Sheet",
      { title: "Brand", closeLabel: "Close", close: nothing, reduced },
      { scheme },
    );
    const node = root.find(({ props }) => props.accessibilityViewIsModal);
    return { root, node, style: styleOf(node) };
  };
  for (const [scheme, c] of palettes) {
    const { node, style } = sheet(false, scheme);
    assert.equal(style.backgroundColor, c.surface);
    // No shadow shows on black, so the edge is a line.
    assert.equal(style.outlineColor, c.edge);
    // Without a footer the content itself keeps clear of the home indicator.
    assert.equal(style.paddingBottom, undefined);
    assert.equal(
      flatten(only(node, "ScrollView").props.contentContainerStyle)
        .paddingBottom,
      34,
    );
  }
  assert.equal(tokens.themes.light.surface, tokens.themes.light.ink);
  sheet(false);
  assert.equal(timings.length, 1);
  assert.ok(Number(timings[0]?.duration) < 300);
  const still = sheet(true).root;
  assert.equal(timings.length, 0);
  assert.equal(only(still, "Modal").props.animationType, "fade");
});

test("a sheet's end clears the home bar, also in a tab whose page ends above the tab bar", () => {
  for (const [page, window, room] of [
    [0, 34, 34],
    [34, 0, 34],
    [0, 0, tokens.space.l],
  ] as const)
    for (const foot of [false, true]) {
      const footer = foot && createElement("Footer");
      const root = show(
        "Sheet",
        { title: "Brand", closeLabel: "Close", close: nothing, footer },
        { insets: { page, window } },
      );
      const sheet = root.find(({ props }) => props.accessibilityViewIsModal);
      const content = only(sheet, "ScrollView").props.contentContainerStyle;
      const at = `${page} ${window} ${foot ? "footer" : "no footer"}`;
      assert.equal(
        (foot ? styleOf(sheet) : flatten(content)).paddingBottom,
        room,
        at,
      );
    }
});
