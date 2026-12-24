import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { compileFunction } from "node:vm";
import { transformSync } from "esbuild";
import { parseHTML } from "linkedom";
import type { ReactNode } from "react";
import { FEE_CONFIG } from "../basket/fees.ts";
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
  let write: (text: string) => void;
  let finish: (cards?: (provider: Provider) => object[] | undefined) => void;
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
          TextInput(props: {
            value: string;
            onChangeText(text: string): void;
          }) {
            write = props.onChangeText;
            return createElement("textarea", {
              value: props.value,
              readOnly: true,
            });
          },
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
            finish = (cards) => {
              for (const job of props.jobs) {
                const candidates = cards?.(job.provider);
                props.report(
                  job.id,
                  candidates
                    ? {
                        type: "message",
                        url: job.url,
                        data: JSON.stringify({
                          type: "thriftto-capture",
                          candidates,
                          page: "ok",
                          ...(!candidates.length && {
                            diagnostic: {
                              cards: 0,
                              reason: "notProduct",
                              empty: true,
                            },
                          }),
                        }),
                      }
                    : { type: "error", url: job.url },
                );
              }
            };
            return null;
          },
        };
      if (id === "./SwitchPin") return load("SwitchPin");
      if (id === "./basket") return {};
      if (id === "./products")
        return { price: (paise: number) => `₹${paise / 100}` };
      return mobile(`${id}.ts`);
    });
    return mod.exports;
  }
  const { Assistant } = load("Assistant") as typeof import("../Assistant");
  function render(
    pin: string,
    connected: Provider[],
    unconfirmed: Provider[] = [],
    waking: Provider[] = [],
  ) {
    flushSync(() =>
      root.render(
        createElement(Assistant, {
          ask: undefined,
          cart: [],
          connected,
          unconfirmed,
          waking,
          rechecking: waking,
          reading: waking,
          pin,
          reduced: true,
          searching: false,
          add: () => false,
          answered: () => {},
          working: () => {},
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
    list(text: string) {
      flushSync(() => write(text));
      press("Preview list");
    },
    disabled: (label: string) => button(label).disabled,
    jobs: () => jobs,
    finish: (cards?: Parameters<typeof finish>[0]) =>
      flushSync(() => finish(cards)),
    pressStarting(start: string) {
      const element = document.querySelector<HTMLButtonElement>(
        `button[aria-label^="${start}"]`,
      );
      assert.ok(element, start);
      flushSync(() => element.click());
    },
  };
}

const found = (provider: Provider, label: string, pack: string) => {
  const n = label === "Onion" ? "2" : "1";
  const id = `0a1b2c3d-1111-2222-3333-00000000000${n}`;
  return {
    productId: provider === "blinkit" ? n : id,
    productUrl:
      provider === "blinkit"
        ? `https://blinkit.com/prn/x/prid/${n}`
        : `https://www.zepto.com/pn/x/pvid/${id}`,
    storeId: "web",
    label,
    variant: label,
    pack,
    priceInr: provider === "blinkit" ? "27" : "95",
    available: true,
  };
};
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

test("the pasted list sets a store with only some items apart, below the complete one", (t) => {
  const ui = preview(t);
  // Blinkit, connected first, is cheaper but has no onion.
  function search(query: string, label: string, pack: string, at: Provider[]) {
    ui.press(`Search stores for 1 × ${query}`);
    ui.finish((provider) =>
      at.includes(provider) ? [found(provider, label, pack)] : [],
    );
  }
  search("milk 500 ml", "Toned Milk", "500 ml", ["blinkit", "zepto"]);
  search("onion 1 kg", "Onion", "1 kg", ["zepto"]);
  ui.pressStarting("Toned Milk · 500 ml · Zepto");
  ui.pressStarting("Onion · 1 kg · Zepto");
  const text = ui.text().slice(ui.text().indexOf("Complete baskets"));
  const at = (part: string) => {
    const index = text.indexOf(part);
    assert.ok(index >= 0, `${part} in: ${text}`);
    return index;
  };
  assert.ok(at("Zepto · 2/2 available") < at("Stores missing items"));
  assert.ok(at("Stores missing items") < at("Blinkit · 1 of 2 items"));
  assert.match(text, /Missing or not checked at the same branch: 1 kg pyaaz/);
  assert.doesNotMatch(text, /Blinkit · 1 of 2 items · ₹|No store checked/);
});

test("with a store that gave no answer, the list only speaks for the stores checked so far", (t) => {
  const ui = preview(t);
  // Nothing was searched, so nothing is said about any store.
  assert.doesNotMatch(
    ui.text(),
    /Complete baskets|Stores missing items|of 2 items|No store checked/,
  );
  ui.press("Search stores for 1 × milk 500 ml");
  ui.finish((provider) =>
    provider === "blinkit"
      ? [
          {
            productId: "1",
            productUrl: "https://blinkit.com/prn/x/prid/1",
            storeId: "web",
            label: "Toned Milk",
            variant: "Toned Milk",
            pack: "500 ml",
            priceInr: "27",
            available: true,
          },
        ]
      : undefined,
  );
  assert.match(ui.text(), /Stores missing items.*Blinkit · 0 of 2 items/);
  assert.doesNotMatch(ui.text(), /No store checked/);
  ui.press("Search stores for 1 × onion 1 kg");
  ui.finish((provider) => (provider === "blinkit" ? [] : undefined));
  const said = /No store checked so far has all your items\./;
  assert.match(ui.text(), said);
  ui.pressStarting("Toned Milk · 500 ml · Blinkit");
  assert.match(ui.text(), said);
});

const milk = (provider: Provider) => [found(provider, "Toned Milk", "500 ml")];
const searchMilk = "Search stores for 1 × milk 500 ml";
const searchOnion = "Search stores for 1 × onion 1 kg";
const notCompared = (ui: ReturnType<typeof preview>) =>
  ui.text().match(/Not compared: [^.]*\./g) ?? [];

test("an unreadable store is named before a product is chosen", (t) => {
  const ui = preview(t);
  ui.list("milk 500 ml");
  ui.press(searchMilk);
  assert.deepEqual(notCompared(ui), [], "still searching");
  ui.finish((p) => (p === "blinkit" ? milk(p) : undefined));
  assert.deepEqual(notCompared(ui), ["Not compared: Zepto."]);
});

test("the list names both stores when neither could be read", (t) => {
  const ui = preview(t);
  ui.list("milk 500 ml");
  ui.press(searchMilk);
  ui.finish();
  assert.deepEqual(notCompared(ui), ["Not compared: Blinkit, Zepto."]);
});

test("an unreadable store is named when another line has no price anywhere", (t) => {
  const ui = preview(t);
  ui.list("milk 500 ml, onion 1 kg");
  ui.press(searchMilk);
  ui.finish(milk);
  // The second line isn't searched yet, so nothing is said about it.
  assert.deepEqual(notCompared(ui), []);
  ui.press(searchOnion);
  ui.finish((p) => (p === "blinkit" ? [] : undefined));
  assert.deepEqual(notCompared(ui), ["Not compared: Zepto."]);
});

test("an unreadable store is named when the plan has no total", (t) => {
  const ui = preview(t);
  ui.list("milk 500 ml");
  ui.press(searchMilk);
  ui.finish((p) => (p === "blinkit" ? milk(p) : undefined));
  ui.pressStarting("Toned Milk · 500 ml · Blinkit");
  // Blinkit's fees are not known, so there is no total and no plan card.
  assert.doesNotMatch(ui.text(), /Possible plan/);
  assert.deepEqual(notCompared(ui), ["Not compared: Zepto."]);
});

test("beside a plan card an unreadable store is named once", (t) => {
  const { jiomart: rule } = FEE_CONFIG.stores;
  const real = { ...rule };
  t.after(() => Object.assign(rule, real));
  Object.assign(rule, {
    deliveryPaise: 0,
    handlingPaise: 0,
    smallCartPaise: 0,
  });
  const ui = preview(t);
  ui.render("560001", ["blinkit", "jiomart"]);
  ui.list("milk 500 ml");
  ui.press(searchMilk);
  const jiomart = {
    ...found("jiomart", "Toned Milk", "500 ml"),
    productId: "999",
    productUrl: "https://www.jiomart.com/product/sample-milk-abc123-999",
    quickService: true,
  };
  ui.finish((p) => (p === "jiomart" ? [jiomart] : undefined));
  ui.pressStarting("Toned Milk · 500 ml · JioMart");
  assert.match(ui.text(), /Possible plan/);
  assert.equal(notCompared(ui).length, 1);
  assert.match(notCompared(ui).join(), /Blinkit/);
});

test("a store that answered, or wasn't asked, isn't called not compared", (t) => {
  const ui = preview(t);
  ui.list("milk 500 ml");
  ui.press(searchMilk);
  ui.finish(milk);
  assert.deepEqual(notCompared(ui), []);
  ui.list("milk 500 ml on Blinkit");
  ui.press(searchMilk);
  assert.deepEqual(
    ui.jobs().map((job) => job.provider),
    ["blinkit"],
  );
  ui.finish(milk);
  assert.deepEqual(notCompared(ui), []);
});

test("a list says nothing against a store before its place was read, and searches it only then", (t) => {
  const ui = preview(t);
  const both: Provider[] = ["blinkit", "zepto"];
  ui.render("560001", both, both, both);
  assert.doesNotMatch(ui.text(), /not confirmed/);
  ui.press("Search stores for 1 × milk 500 ml");
  assert.match(ui.text(), /Checking your area…/);
  assert.equal(ui.jobs().length, 0);
  ui.render("560001", both, ["blinkit"]);
  assert.doesNotMatch(ui.text(), /Checking your area…/);
  assert.equal(ui.jobs().length, 2);
});
