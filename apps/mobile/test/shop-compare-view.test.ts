import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import type { Offer } from "@thriftto/core/shop";
import { transformSync } from "esbuild";
import { type ComponentType, createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Said } from "../shop/compare.ts";
import { empty, NOW, offer, ok, shops } from "./shop-offers.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);

/** The block as the app builds it, around stand-ins for the phone's own parts. */
function screen(props: object, fontScale = 1) {
  const stubs: Record<string, unknown> = {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      View: "View",
      Text: "Text",
      useWindowDimensions: () => ({ fontScale }),
    },
    "../ui": { palette: {}, Button: "button", useQuoteTime: () => NOW },
    "../ProductImage": { ProductImage: "image" },
    "./Ad": { Ad: () => createElement("Text", null, "Ad") },
  };
  const { code } = transformSync(
    readFileSync(new URL("../shop/Compare.tsx", import.meta.url), "utf8"),
    { loader: "tsx", jsx: "automatic", format: "cjs" },
  );
  const module = { exports: {} as Record<string, unknown> };
  new Function("require", "module", "exports", code)(
    (id: string) => {
      if (id in stubs) return stubs[id];
      if (!id.startsWith(".")) return require(id);
      const path = id.replace(/^\.\//, "../shop/");
      return require(path.endsWith(".ts") ? path : `${path}.ts`);
    },
    module,
    module.exports,
  );
  const opened: Offer[] = [];
  let made!: ReactTestRenderer;
  act(() => {
    made = create(
      createElement(
        module.exports.Compare as ComponentType,
        {
          shops,
          waiting: false,
          open: (one: Offer) => opened.push(one),
          ...props,
        } as never,
      ),
    );
  });
  const nodes = (type: string) =>
    made.root.findAll((node) => String(node.type) === type);
  const words = (node: unknown): string =>
    typeof node === "string"
      ? node
      : ((node as { children?: unknown[] } | null)?.children ?? [])
          .map(words)
          .join(
            (node as { type?: string } | null)?.type === "Text" ? "" : "\n",
          );
  const tree = made.toJSON();
  return {
    opened,
    buttons: nodes("button").map(({ props }) => props),
    /** What a screen reader says of the rows and a sighted user sees. */
    labels: nodes("button")
      .concat(nodes("View"))
      .map(({ props }) => props.accessibilityLabel)
      .filter(Boolean),
    text: (Array.isArray(tree) ? tree : [tree]).map(words).join("\n"),
  };
}

const retryAt = new Date(NOW.getTime() + 60_000).toISOString();
const mine = offer("amazon", "1", { pricePaise: 12_000 });
const theirs = offer("flipkart", "1", { pricePaise: 11_000 });
const other = offer("myntra", "1", { pricePaise: 9_000 });
const all = { opened: mine, offers: [mine, theirs, other] };
const said: Said = {
  amazon: ok(mine),
  flipkart: ok(theirs),
  meesho: empty,
  myntra: ok(other),
};

test("switched off: the others are similar, and nothing is said to be more", () => {
  const { text, labels } = screen({ ...all, said });
  assert.match(text, /^Similar at other shops\. Compare them yourself\./);
  assert.match(text, /₹110\nFlipkart/);
  assert.match(text, /₹90\nMyntra/);
  assert.doesNotMatch(text, /₹120|Amazon/);
  for (const words of [text, ...labels])
    assert.doesNotMatch(words, /same product|lowest/i);
});

test("switched on: one block, lowest first, with the claim on the first price", () => {
  const { text, labels } = screen({ ...all, said, folded: true });
  assert.match(
    text,
    /^Same product\s+₹90\nMyntra[\s\S]*Lowest of 3 of the 4[\s\S]*₹110\nFlipkart[\s\S]*₹120\nAmazon/,
  );
  assert.equal(text.match(/Lowest/g)?.length, 1);
  assert.ok(labels.some((label) => /^₹90 at Myntra\..*Lowest of/.test(label)));
  assert.match(text, /Similar at other shops\nMeesho found nothing/);
  const waits = { ...said, meesho: undefined };
  const early = screen({ ...all, said: waits, folded: true });
  assert.match(early.text, /Same product/);
  assert.doesNotMatch(early.text, /Lowest/);
});

test("every shop has its row, whatever it said", () => {
  for (const [read, words] of [
    [undefined, /Checking Flipkart/],
    [empty, /Flipkart found nothing/],
    [ok(), /Nothing similar at Flipkart/],
    [{ state: "blocked", retryAt }, /Flipkart refused this request/],
    [{ state: "no-search" }, /Flipkart can’t be searched for this/],
    [{ state: "unreached", why: "offline" }, /You’re offline/],
    [{ state: "unreached", why: "timeout" }, /Flipkart didn’t answer in time/],
    [{ state: "needs-user", why: "sign-in" }, /Flipkart asks you to sign in/],
    [{ state: "changed", code: "x" }, /can’t read Flipkart’s page/],
  ] as const) {
    const props = { opened: mine, offers: [mine, other] };
    const { text } = screen({ ...props, said: { ...said, flipkart: read } });
    assert.match(text, words);
    assert.match(text, /₹90\nMyntra/);
  }
  const props = { ...all, said: { ...said, meesho: undefined }, waiting: true };
  assert.match(screen(props).text, /Meesho is read when your grocery search/);
});

test("a price that stands says when it was seen, also after the shop failed", () => {
  const at = new Date(NOW.getTime() - 40 * 60_000).toISOString();
  const old = { ...theirs, seen: { ...theirs.seen, at } };
  const { text, labels } = screen({
    opened: mine,
    offers: [mine, old, other],
    said: { ...said, flipkart: { state: "blocked", retryAt } },
  });
  assert.match(text, /₹110\nFlipkart[\s\S]*Seen 40 min ago · Stale/);
  assert.match(text, /Flipkart refused this request/);
  const prices = labels.filter((label) => /₹/.test(label));
  assert.equal(prices.length, 2);
  for (const label of prices) assert.match(label, /Seen /);
});

test("a row says what differs, that it is an ad, who gets the price and what delivery costs", () => {
  const { labels } = screen({
    opened: mine,
    offers: [
      offer("flipkart", "1", {
        title: "Zentra Nova 5 5G (Blue, 256 GB) (8 GB RAM)",
        attributes: { storageGb: 256 },
        audience: "member",
        sponsored: true,
      }),
      offer("myntra", "1", {
        delivery: {
          pin: null,
          chargePaise: 4_000,
          dateText: "Tomorrow",
          etaMinutes: null,
        },
      }),
    ],
    said,
  });
  const label = (shop: string) => labels.find((one) => one.includes(shop));
  assert.match(
    label("Flipkart"),
    /^Ad\. ₹100 at Flipkart\. .*Different: storage\. Only for members\. Delivery cost not known/,
  );
  assert.match(label("Myntra"), /₹40 delivery/);
});

test("a row opens its product; the one that is open is no button", () => {
  const { buttons, opened } = screen({ ...all, said, folded: true });
  assert.deepEqual(
    buttons.map(({ accessibilityLabel }) => accessibilityLabel.slice(0, 13)),
    ["₹90 at Myntra", "₹110 at Flipk"],
  );
  buttons[0]?.onPress();
  assert.deepEqual(opened, [other]);
});

test("large text gets the whole width", () => {
  const way = (fontScale: number) =>
    screen({ ...all, said }, fontScale).buttons[0]?.style.at(-1).flexDirection;
  assert.equal(way(1), "row");
  assert.equal(way(2), "column");
});
