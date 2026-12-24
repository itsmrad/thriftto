import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ListingKey, Offer } from "@thriftto/core/shop";
import { build } from "esbuild";
import { type ComponentType, type Context, createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import {
  priceHistory,
  type ReadProduct,
  type Storage,
  type Tracker,
} from "../history/tracker.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Noon where the tests run, so that hours don't change the day. */
const T0 = new Date(2026, 0, 3, 12).getTime();

const code = (
  await build({
    stdin: {
      contents: `export { PriceHistorySlot } from "./PriceHistorySlot.tsx";
        export { WatchList } from "./WatchList.tsx";
        export { PriceTracker } from "./price-tracker.ts";`,
      resolveDir: fileURLToPath(new URL("../shop", import.meta.url)),
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    external: ["react", "react/*", "react-native*", "../ui", "../ProductImage"],
  })
).outputFiles[0]?.text;

type Props = Record<string, unknown>;
const clock = { now: T0 };
const back: (() => boolean)[] = [];
const modules: Props = {
  "react-native": {
    StyleSheet: { create: Object, hairlineWidth: 1, absoluteFill: {} },
    View: "View",
    Text: "Text",
    ScrollView: "ScrollView",
    BackHandler: {
      addEventListener(_: string, listener: () => boolean) {
        back.push(listener);
        return { remove: () => back.splice(back.indexOf(listener), 1) };
      },
    },
  },
  // The bundler takes the whole module for its default export.
  "react-native-svg": Object.assign(
    (props: Props) => createElement("svg", props),
    { Circle: "circle", Line: "line", Path: "path", Rect: "rect" },
  ),
  "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
  "../ui": {
    palette: { mint: "mint", muted: "muted" },
    Button: "Button",
    Icon: () => null,
    Skeleton: "Skeleton",
    useQuoteTime: () => new Date(clock.now),
  },
  "../ProductImage": { ProductImage: () => null },
};
const built = { exports: {} };
new Function("module", "exports", "require", code ?? "")(
  built,
  built.exports,
  (id: string) => modules[id] ?? require(id),
);
const { PriceHistorySlot, WatchList, PriceTracker } =
  built.exports as unknown as {
    PriceHistorySlot: ComponentType<{ offer: Offer }>;
    WatchList: ComponentType<Props>;
    PriceTracker: Context<Tracker | null>;
  };

const key = (id = "KETTLE"): ListingKey => ({
  store: "amazon",
  storeProductId: id,
  variantKey: "",
});

/** Made up, like every price here. */
const offer = (at: number, changes: Partial<Offer> = {}): Offer => ({
  key: key(),
  url: "https://www.amazon.in/dp/KETTLE",
  title: "Steel kettle",
  variantText: null,
  variants: null,
  imageUrl: null,
  attributes: {} as Offer["attributes"],
  packText: null,
  pricePaise: 100_000,
  audience: "everyone",
  mrpPaise: null,
  inStock: true,
  seller: null,
  rating: null,
  delivery: null,
  extras: null,
  sponsored: null,
  withOffers: null,
  place: null,
  seen: {
    at: new Date(at).toISOString(),
    by: "this-phone",
    page: "product",
    method: "dom",
  },
  ...changes,
});
const soldOut = { pricePaise: null, inStock: false, audience: null };

const watchKettle = "Watch this price: Steel kettle";

function phone() {
  clock.now = T0;
  const map = new Map<string, string>();
  const state = { broken: false };
  const disk = () => {
    if (state.broken) throw new Error("disk");
    return map;
  };
  const storage: Storage = {
    getItem: async (k) => disk().get(k) ?? null,
    setItem: async (k, v) => void disk().set(k, v),
    multiGet: async (ks) => ks.map((k) => [k, disk().get(k) ?? null] as const),
    multiSet: async (pairs) => {
      for (const [k, v] of pairs) disk().set(k, v);
    },
    multiRemove: async (ks) => {
      for (const k of ks) disk().delete(k);
    },
    getAllKeys: async () => [...disk().keys()],
  };
  const tracker = priceHistory(storage, () => clock.now);
  let tree!: ReactTestRenderer;
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 100; i++) await Promise.resolve();
    });
  const all = (type: string) =>
    tree.root.findAll((node) => (node.type as unknown) === type);
  const words = () =>
    all("Text")
      .map(({ props }) => [props.children].flat(9).filter(Boolean).join(""))
      .join("\n");
  const button = (label: string | RegExp) =>
    all("Button").find(({ props }) =>
      typeof label === "string"
        ? props.accessibilityLabel === label
        : label.test(props.accessibilityLabel),
    );
  async function show(what: ComponentType<never>, props: Props, same = false) {
    const screen = createElement(
      PriceTracker,
      { value: tracker } as never,
      createElement(what as ComponentType<Props>, props),
    );
    act(() => {
      if (same) tree.update(screen);
      else tree = create(screen);
    });
    const atOnce = words();
    await settle();
    // The phone lays the chart out.
    const plot = all("View").find(({ props: p }) => p.onLayout);
    if (plot)
      await act(async () =>
        plot.props.onLayout({ nativeEvent: { layout: { width: 318 } } }),
      );
    return atOnce;
  }
  return {
    tracker,
    state,
    all,
    words,
    button,
    settle,
    tree: () => tree,
    async see(time: number, changes?: Partial<Offer>) {
      clock.now = time;
      await tracker.save([offer(time, changes)]);
    },
    watch(time: number, changes?: Partial<Offer>, target?: number) {
      clock.now = time;
      return tracker.watch(offer(time, changes), target);
    },
    async press(label: string | RegExp) {
      const found = button(label);
      assert.ok(found, `no button ${label}`);
      await act(async () => found.props.onPress());
      await settle();
    },
    /** With an id: the page on the screen turns to that product. Gives the
     *  words there before anything was read. */
    slot: (id?: string) =>
      show(
        PriceHistorySlot as ComponentType<never>,
        { offer: offer(clock.now, id ? { key: key(id) } : {}) },
        !!id,
      ),
    list: (props: Props = {}) =>
      show(WatchList as ComponentType<never>, {
        active: true,
        check() {},
        open() {},
        close() {},
        ...props,
      }),
  };
}

test("without a tracker the product page shows nothing of it", async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(PriceHistorySlot, { offer: offer(T0) }));
  });
  assert.equal(tree.toJSON(), null);
});

test("no price, a first price, and a history that can't be read", async () => {
  const p = phone();
  await p.slot();
  assert.match(p.words(), /No price kept yet/);
  assert.equal(p.all("svg").length, 0);
  // Saved while the page is open: it shows by itself.
  await act(() => p.see(T0));
  await p.settle();
  assert.match(p.words(), /Lowest seen: ₹1,000 on 3 Jan/);
  assert.match(p.words(), /Tracking since 3 Jan\. Only 1 day of prices so far/);
  assert.match(p.words(), /second day to compare/);
  assert.equal(p.all("svg").length, 0);
  p.state.broken = true;
  await p.slot();
  assert.match(p.words(), /can’t be read right now/);
  assert.equal(p.button(watchKettle), undefined);
});

test("one product's prices never stand under another, not for a moment", async () => {
  const p = phone();
  await p.see(T0);
  await p.see(T0, { key: key("MUG"), pricePaise: 20_000 });
  await p.slot();
  assert.match(p.words(), /₹1,000/);
  assert.doesNotMatch(await p.slot("MUG"), /₹/);
  assert.match(p.words(), /₹200/);
});

test("the line breaks where nobody saw the price, until today too", async () => {
  const p = phone();
  await p.see(T0);
  await p.see(T0 + DAY, { pricePaise: 90_000 });
  await p.see(T0 + 6 * DAY, { pricePaise: 95_000 });
  await p.slot();
  const paths = () => p.all("path").map(({ props }) => String(props.d));
  assert.equal(paths().length, 2);
  assert.equal(p.all("rect").length, 1);
  assert.match(p.words(), /not seen for more than 48 hours/);
  // Price for everyone, enough of nothing: no verdict.
  assert.match(p.words(), /Only 3 days of prices so far/);
  clock.now = T0 + 20 * DAY;
  await p.slot();
  assert.equal(p.all("rect").length, 2);
  // The line ends where the price was last seen, not today.
  const ends = Number(paths()[1]?.match(/^M([\d.]+)/)?.[1]);
  assert.ok(ends > 90 && ends < 110, String(ends));
});

test("finger and screen reader both reach each price", async () => {
  const p = phone();
  await p.see(T0);
  await p.see(T0 + DAY, { pricePaise: 90_000 });
  await p.see(T0 + 2 * DAY, { pricePaise: 95_050 });
  await p.slot();
  const chart = () =>
    p.all("View").find((v) => v.props.accessibilityRole === "adjustable")
      ?.props;
  assert.equal(chart()?.accessibilityLabel, "Prices seen since 3 Jan");
  assert.equal(chart()?.accessibilityValue.text, "₹950.50, seen on 5 Jan");
  const swipe = (actionName: string) =>
    act(async () =>
      chart()?.onAccessibilityAction({ nativeEvent: { actionName } }),
    );
  await swipe("decrement");
  assert.equal(chart()?.accessibilityValue.text, "₹900, seen on 4 Jan");
  for (let i = 0; i < 3; i++) await swipe("decrement");
  assert.equal(chart()?.accessibilityValue.text, "₹1,000, seen on 3 Jan");
  const plot = p.all("View").find((v) => v.props.onResponderMove)?.props;
  await act(async () =>
    plot?.onResponderMove({ nativeEvent: { locationX: 150 } }),
  );
  assert.match(p.words(), /₹900, seen on 4 Jan/);
});

test("sold out comes from price and mark together, and is never the lowest", async () => {
  const p = phone();
  await p.see(T0);
  await p.see(T0 + DAY, { pricePaise: 50_000, inStock: false });
  await p.slot();
  assert.match(p.words(), /Sold out, seen at 12:00/);
  assert.match(p.words(), /Lowest seen: ₹1,000 on 3 Jan/);
  assert.match(p.words(), /Dashed: sold out at that price/);
  await p.see(T0 + 2 * DAY, soldOut);
  clock.now = T0 + 3 * DAY;
  await p.slot();
  assert.match(p.words(), /Sold out, seen on 5 Jan/);
  // A later page with a price that doesn't say: the mark is there, no claim.
  await p.see(T0 + 3 * DAY, { inStock: null });
  assert.notEqual((await p.tracker.read(key()))?.soldOutAt, null);
  await p.slot();
  assert.doesNotMatch(p.words(), /Sold out/);
});

test("watching from the product page: on, off, and the limit of 10", async () => {
  const p = phone();
  await p.slot();
  await p.press(watchKettle);
  assert.ok(p.button("Stop watching Steel kettle"));
  assert.equal((await p.tracker.watched())?.length, 1);
  await p.press("Stop watching Steel kettle");
  assert.ok(p.button(watchKettle));
  for (let i = 0; i < 10; i++) await p.watch(T0 + i, { key: key(`B${i}`) });
  await p.press(watchKettle);
  assert.match(p.words(), /already watch 10 products, and that is the limit/);
  assert.equal((await p.tracker.watched())?.length, 10);
  // Another product doesn't inherit the message.
  await p.slot("B3");
  assert.doesNotMatch(p.words(), /limit/);
  assert.ok(p.button("Stop watching Steel kettle"));
});

test("the list says how each look went, and only when it has ended", async () => {
  const answers = {
    blocked: [{ state: "blocked" }, /Couldn’t check at 12:00\. Amazon refused/],
    user: [{ state: "needs-user" }, /quick check or a sign-in on its page/],
    changed: [{ state: "changed" }, /We can’t read Amazon’s page/],
    empty: [{ state: "empty" }, /showed no price for it/],
    late: [{ state: "unreached", why: "timeout" }, /Amazon didn’t answer/],
    offline: [
      { state: "unreached", why: "offline" },
      /You were offline[\s\S]*Not checked yet/,
    ],
  } as const;
  for (const [name, [answer, words]] of Object.entries(answers)) {
    const p = phone();
    await p.watch(T0);
    clock.now = T0 + DAY;
    await p.list();
    assert.match(p.words(), /Not checked yet/);
    assert.ok(p.button("Check now"));
    const reply = Promise.withResolvers<Awaited<ReturnType<ReadProduct>>>();
    let round: Promise<unknown> | undefined;
    await act(async () => {
      round = p.tracker.checkWatched(() => reply.promise);
    });
    await p.settle();
    assert.match(p.words(), /Checking your watched prices[\s\S]*\nChecking\n/);
    assert.doesNotMatch(p.words(), /Couldn’t/, name);
    assert.equal(p.button("Check now"), undefined);
    await act(async () => {
      reply.resolve(answer);
      await round;
    });
    await p.settle();
    assert.match(p.words(), words, name);
    // The old price stays, with the day it was seen.
    assert.match(p.words(), /₹1,000[\s\S]*Seen on 3 Jan/);
    // A second look within 6 hours would load nothing, so none is offered.
    assert.equal(!!p.button("Check now"), name === "offline");
  }
});

test("a shop that refused is left alone, and each row of it says why", async () => {
  const p = phone();
  const mug = { key: key("MUG"), title: "Mug" };
  const myntra = {
    key: { ...key("SHOE"), store: "myntra" as const },
    title: "Shoe",
  };
  await p.watch(T0, mug);
  await p.watch(T0 + 1);
  clock.now = T0 + DAY;
  await p.tracker.checkWatched(async () => ({ state: "blocked" }));
  await p.list();
  assert.match(p.words(), /Couldn’t check at 12:00\. Amazon refused\.\n/);
  assert.match(
    p.words(),
    /Not checked yet\. No check for now: Amazon refused\./,
  );
  assert.ok(p.button(/^Mug\. Amazon\. .*No check for now: Amazon refused\.$/));
  assert.ok(!p.button("Check now"));
  // Another shop's product can be checked, and its row says nothing of Amazon.
  await act(() => p.watch(T0 + DAY, myntra).then(() => {}));
  await p.settle();
  assert.ok(p.button("Check now"));
  assert.ok(p.button(/^Shoe\. Myntra\. .*Not checked yet$/));
  assert.ok(p.button("Stop watching Shoe, Myntra"));
  clock.now += 6 * HOUR;
  await p.list();
  assert.doesNotMatch(p.words(), /No check for now/);
});

test("prices of the other kind are said to be left out", async () => {
  const signedIn = { audience: null, pricePaise: 100_000 };
  const everyone = { pricePaise: 80_000 };
  for (const [before, after, words] of [
    [everyone, signedIn, /\nPrices for everyone aren’t counted here\./],
    [
      signedIn,
      everyone,
      /\nPrices that may not be the same for everyone aren’t counted here\./,
    ],
  ] as const) {
    const p = phone();
    for (let i = 0; i < 20; i++) await p.see(T0 + i * DAY, before);
    await p.slot();
    assert.doesNotMatch(p.words(), /counted here/);
    await p.see(T0 + 20 * DAY, after);
    await p.slot();
    assert.match(p.words(), /Tracking since 23 Jan/);
    assert.match(p.words(), words);
    assert.equal(p.words().split("counted here").length, 2);
  }
});

test("a fall says from which price and day it is measured, and for whom", async () => {
  const p = phone();
  await p.watch(T0, { audience: null }, 95_000);
  await p.see(T0 + DAY, { audience: null, pricePaise: 90_000 });
  // The price with a card is lower still and is in no line of it.
  await p.see(T0 + 2 * DAY, {
    audience: null,
    pricePaise: 90_000,
    withOffers: { paise: 12_300, text: "with a card" },
  });
  await p.list();
  assert.match(
    p.words(),
    /At or under your price of ₹950, ₹100 less than on 3 Jan/,
  );
  const label = /This price may not be the same for everyone/;
  assert.match(p.words(), label);
  assert.equal(p.words().split(label).length, 2, "said once");
  // One sentence for a screen reader, with the same facts.
  assert.ok(
    p.button(/^Steel kettle\. Amazon\. ₹900\. At or under.*for everyone/),
  );
  await p.slot();
  assert.match(p.words(), label);
  assert.doesNotMatch(p.words(), /₹123/);
  await p.see(T0 + 3 * DAY, soldOut);
  await p.list();
  assert.doesNotMatch(p.words(), /less than/);
  assert.match(p.words(), /Sold out, seen at 12:00/);
});

test("a price of nobody known is never called a signed-in one", async () => {
  const p = phone();
  // What the Meesho and Myntra readers give, to a guest too.
  await p.watch(T0, { audience: null });
  await p.list();
  const list = p.words();
  await p.slot();
  for (const words of [list, p.words()]) {
    assert.match(words, /This price may not be the same for everyone/);
    assert.doesNotMatch(words, /sign(ed)?[ -]in|yours/i);
  }
  // Everyone's price carries no such word.
  await p.see(T0 + DAY);
  await p.slot();
  assert.doesNotMatch(p.words(), /This price may not be the same/);
});

test("the list opens, drops and closes; empty and unreadable say so", async () => {
  const p = phone();
  const did: string[] = [];
  await p.watch(T0);
  await p.list({
    open: (item: { title: string }) => did.push(item.title),
    close: () => did.push("closed"),
  });
  await p.press(/^Steel kettle/);
  assert.equal(back.at(-1)?.(), true);
  assert.deepEqual(did, ["Steel kettle", "closed"]);
  p.state.broken = true;
  await p.press("Stop watching Steel kettle, Amazon");
  assert.match(p.words(), /couldn’t save this/);
  await p.list();
  assert.match(p.words(), /can’t be read right now/);
  p.state.broken = false;
  await p.list();
  await p.press("Stop watching Steel kettle, Amazon");
  assert.match(p.words(), /Nothing watched yet/);
});
