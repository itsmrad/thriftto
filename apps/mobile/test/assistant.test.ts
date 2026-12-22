import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { compileFunction } from "node:vm";
import { transformSync } from "esbuild";
import { parseHTML } from "linkedom";
import type { ReactNode } from "react";
import type { Provider } from "../capture.ts";
import type { Job, JobEvent } from "../search.ts";
import { NONE_CONFIRMED } from "../shopping.ts";

const web = createRequire(new URL("../../web/package.json", import.meta.url));
const { createElement } = web("react") as typeof import("react");
const {
  createRoot,
}: {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
} = web("react-dom/client");
const { flushSync }: { flushSync(update: () => void): void } = web("react-dom");
const mobile = createRequire(new URL("../package.json", import.meta.url));

function preview(t: TestContext) {
  const { window, document } = parseHTML("<html><body></body></html>");
  Object.assign(globalThis, { window, document });
  const root = createRoot(document.body);
  t.after(() => root.unmount());
  let jobs: readonly Job[] = [];
  let finish: () => void;
  function load(name: string) {
    const source = readFileSync(
      new URL(`../${name}.tsx`, import.meta.url),
      "utf8",
    );
    const { code } = transformSync(source, {
      loader: "tsx",
      jsx: "automatic",
      format: "cjs",
    });
    const mod = { exports: {} };
    compileFunction(code, ["module", "require"])(mod, (id: string) => {
      if (id.startsWith("react/") || id === "react") return web(id);
      if (id === "react-native")
        return {
          Keyboard: { dismiss() {} },
          StyleSheet: { create: Object },
          Text: ({ children }: { children: ReactNode }) =>
            createElement("span", null, children),
          TextInput: ({ value }: { value: string }) =>
            createElement("textarea", { value, readOnly: true }),
          View: "div",
        };
      if (id === "./ui")
        return {
          palette: {},
          design: {},
          useQuoteTime: () => new Date(),
          Icon: () => null,
          Sheet: (props: {
            children: ReactNode;
            background: ReactNode;
            close: () => void;
          }) =>
            createElement(
              "section",
              null,
              createElement("button", {
                "aria-label": "Close",
                onClick: props.close,
              }),
              props.children,
              props.background,
            ),
          Button(props: {
            accessibilityLabel: string;
            disabled?: boolean;
            onPress(): void;
          }) {
            return createElement("button", {
              "aria-label": props.accessibilityLabel,
              disabled: props.disabled,
              onClick: props.onPress,
            });
          },
        };
      if (id === "./Stores")
        return {
          HiddenPages(props: {
            jobs: readonly Job[];
            report(id: string, event: JobEvent): void;
          }) {
            jobs = props.jobs;
            finish = () => {
              for (const job of props.jobs)
                props.report(job.id, { type: "error", url: job.url });
            };
            return null;
          },
        };
      if (id === "./SwitchPin") return load("SwitchPin");
      if (id === "./basket" || id === "./products") return {};
      return mobile(`${id}.ts`);
    });
    return mod.exports;
  }
  const { Assistant } = load("Assistant") as typeof import("../Assistant");
  function render(
    pin: string,
    connected: Provider[],
    unconfirmed: Provider[] = [],
  ) {
    flushSync(() =>
      root.render(
        createElement(Assistant, {
          ask: undefined,
          cart: [],
          connected,
          unconfirmed,
          pin,
          reduced: true,
          searching: false,
          add: () => false,
          answered: () => {},
        }),
      ),
    );
  }
  function button(label: string) {
    const element = document.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`,
    );
    assert.ok(element, label);
    return element;
  }
  function press(label: string) {
    const element = button(label);
    assert.ok(!element.disabled, label);
    flushSync(() => element.click());
  }
  render("560001", ["blinkit", "zepto"]);
  press("Paste a list");
  press("Try 500 ml doodh, 1 kg pyaaz");
  press("Preview list");
  return {
    text: () => document.body.textContent ?? "",
    value: () => document.querySelector("textarea")?.value,
    render,
    press,
    disabled: (label: string) => button(label).disabled,
    jobs: () => jobs,
    finish: () => flushSync(finish),
  };
}

test("reopening the list starts with an empty input", (t) => {
  const ui = preview(t);
  assert.ok(ui.value());
  ui.press("Close");
  ui.press("Paste a list");
  assert.equal(ui.value(), "");
});

test("H5: Preview and each list line require all stores before mounting search pages", (t) => {
  const ui = preview(t);
  for (const query of ["milk 500 ml", "onion 1 kg"]) {
    assert.equal(ui.jobs().length, 0);
    ui.press(`Search stores for 1 × ${query}`);
    assert.equal(ui.jobs().length, 2);
    assert.deepEqual(
      ui.jobs().map((job) => job.provider),
      ["blinkit", "zepto"],
    );
    assert.equal(ui.disabled(`Search stores for 1 × ${query}`), true);
    ui.finish();
  }
});

test("H5: changing the PIN or connected stores invalidates list confirmation", (t) => {
  const ui = preview(t);
  const action = "Search stores for 1 × milk 500 ml";
  ui.press(action);
  assert.equal(ui.jobs().length, 2);
  ui.render("110001", ["blinkit", "zepto"]);
  assert.equal(ui.jobs().length, 0);
  ui.press(action);
  assert.equal(ui.jobs().length, 2);
  ui.render("110001", ["blinkit"]);
  assert.equal(ui.jobs().length, 0);
  ui.press(action);
  assert.deepEqual(
    ui.jobs().map((job) => job.provider),
    ["blinkit"],
  );
  ui.render("110001", ["blinkit"], ["blinkit"]);
  assert.equal(ui.jobs().length, 0, "read before the area was confirmed");
  ui.render("110001", []);
  assert.equal(ui.disabled(action), true);
  assert.equal(ui.jobs().length, 0);
});

test("a list nobody has searched since an area change doesn't say that nothing was found", (t) => {
  const ui = preview(t);
  ui.press("Search stores for 1 × milk 500 ml");
  ui.finish();
  assert.match(ui.text(), /No available offers found/);
  ui.render("560001", ["blinkit", "zepto"], ["blinkit"]);
  assert.doesNotMatch(ui.text(), /No available offers found/);
});

test("the list says that no store is confirmed before its choices", (t) => {
  const ui = preview(t);
  ui.render("560001", ["blinkit"], ["blinkit"]);
  const note = ui.text().indexOf(NONE_CONFIRMED);
  assert.ok(note > 0 && note < ui.text().indexOf("1 × milk"));
});
