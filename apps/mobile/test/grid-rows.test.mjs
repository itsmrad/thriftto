import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { launch, platform } from "./journey.mjs";

const farms = "One Two Three Four Five Six Seven Eight Nine".split(" ");
const names = farms.map((farm) => `Farm ${farm} Milk`);
function milk(store, id, label, price, pack = "500 ml") {
  const productId =
    store === "blinkit" ? id : `2a231315-2b07-4de0-af4a-3a4f9c48a${id}`;
  return {
    productUrl:
      store === "blinkit"
        ? `https://blinkit.com/prn/milk/prid/${id}`
        : `https://www.zepto.com/pn/milk/pvid/${productId}`,
    productId,
    storeId: "web",
    label,
    variant: label,
    pack,
    priceInr: String(price),
    available: true,
  };
}
const nine = names.map((name, i) => milk("blinkit", `${101 + i}`, name, 30));

const flatten = (style) =>
  Object.assign({}, ...[style].flat(Number.POSITIVE_INFINITY));
const styleOf = (node) => flatten(node.props.style);
const sum = (sizes) => sizes.reduce((total, size) => total + size, 0);
/** The native parts right inside a part. */
const inside = (node) =>
  node.children.flatMap((child) => {
    if (typeof child === "string") return [];
    return typeof child.type === "string" ? child : inside(child);
  });

/** How high a part of this width is drawn. Knows only the styles that the parts measured here use. */
function high(node, width) {
  const style = styleOf(node);
  if (style.height !== undefined) return style.height;
  if (style.aspectRatio) return width / style.aspectRatio;
  const { borderWidth = 0, paddingVertical = 0 } = style;
  const above = style.paddingTop ?? paddingVertical;
  const below = style.paddingBottom ?? paddingVertical;
  const parts = inside(node)
    .filter((part) => styleOf(part).position !== "absolute")
    .map((part) => {
      const { marginTop = 0, marginBottom = 0 } = styleOf(part);
      return marginTop + high(part, width - 2 * borderWidth) + marginBottom;
    });
  const content =
    style.flexDirection === "row"
      ? Math.max(0, ...parts)
      : sum(parts) + (style.gap ?? 0) * Math.max(0, parts.length - 1);
  const edges = 2 * borderWidth + (style.borderBottomWidth ?? 0);
  return Math.max(
    style.minHeight ?? 0,
    style.lineHeight ?? 0,
    content + above + below + edges,
  );
}

/** Draws the rows as a phone's list does. */
function List({
  ListHeaderComponent,
  data,
  renderItem,
  keyExtractor,
  numColumns,
  columnWrapperStyle,
}) {
  const rows = [];
  for (let at = 0; at < data.length; at += numColumns)
    rows.push(data.slice(at, at + numColumns));
  return h(
    "List",
    null,
    ListHeaderComponent,
    ...rows.map((row) =>
      h(
        "Columns",
        { key: keyExtractor(row[0]), style: columnWrapperStyle },
        ...row.map((item) =>
          h("Cell", { key: keyExtractor(item) }, renderItem({ item })),
        ),
      ),
    ),
  );
}

/** What a phone keeps of two connected stores, one of them with a place that nothing has confirmed. */
function saved(unconfirmed) {
  const scope = "5c1d2f0e-8a44-4c1b-9d55-0f6a7b8c9d01";
  const stores = { blinkit: "connected", zepto: "connected" };
  const area = { pin: "560001", locality: "Test City", scope };
  const access = { scope, placeRule: 2, unshown: [unconfirmed], ...stores };
  return new Map([
    ["thriftto.confirmedPin", JSON.stringify(area)],
    ["thriftto.storeAccess", JSON.stringify(access)],
  ]);
}

/** The app as shipped, with its tab bar, and without the note that a price server of ours needs. */
async function grid(t, phone = {}, unconfirmed) {
  // With something kept, the app under test leaves the clock to the test.
  if (unconfirmed)
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:00:00Z"),
    });
  const ui = await launch(t, false, undefined, undefined, undefined, {
    ...(unconfirmed && { kept: saved(unconfirmed), restarted: false }),
    modes: "../shell/modes.ts",
    define: { "process.env.EXPO_PUBLIC_PRICES_ENDPOINT": '""' },
    tabs: {
      useWindowDimensions: () => ({
        width: 390,
        height: 844,
        fontScale: 1,
        ...phone,
      }),
      StyleSheet: {
        create: (styles) => styles,
        flatten,
        absoluteFill: {},
        hairlineWidth: 1 / 3,
      },
      FlatList: List,
    },
  });
  const rows = () => ui.hosts().filter((node) => node.type === "Columns");
  const tiles = () => rows().flatMap(inside).flatMap(inside);
  const button = (words) =>
    ui.hosts().find((node) => words.test(node.props.accessibilityLabel ?? ""));
  return {
    ...ui,
    rows,
    tiles,
    button,
    /** Each tile's height. */
    heights: () => tiles().map((tile) => high(tile, styleOf(tile).width)),
    /** Name and pack on each card, in their order. */
    cards: () =>
      tiles().map((tile) => {
        const card = tile.find(
          ({ type, props }) =>
            typeof type === "string" &&
            props.accessibilityHint === "Shows prices at every store",
        );
        const [name, pack] = card.props.accessibilityLabel.split(", ");
        return `${name}, ${pack}`;
      }),
    /** The PIN and the search bar, which stay above the list. */
    top: () => {
      const holds = (node, words) => {
        const found = node.findAll(({ props }) =>
          words.test(props.accessibilityLabel ?? ""),
        );
        return found.length > 0;
      };
      const both = (node) =>
        holds(node, /^Delivery PIN/) && holds(node, /^Search groceries/);
      // The last one is the innermost.
      return high(ui.hosts().filter(both).at(-1), 390);
    },
    /** The tab bar above what the phone itself keeps at the bottom. */
    bar: () => {
      const list = ui.hosts().find(({ props }) => props.role === "tablist");
      const { height, paddingBottom } = styleOf(list.parent);
      return height - paddingBottom;
    },
  };
}

/** Of each phone: what it keeps for itself at the top and at the bottom. */
for (const [os, width, height, top, bottom] of [
  // Measured: 572 in 588.7.
  ["ios", 390, 844, 47, 34],
  // 574.4 in 584.7.
  ["ios", 393, 852, 59, 34],
  // With three buttons at the bottom: 548 in 549.7.
  ["android", 360, 800, 24, 48],
])
  test(`${os} ${width} x ${height}: scrolled and with an empty cart, three whole rows of three cards stand above the tab bar`, async (t) => {
    platform.OS = os;
    t.after(() => {
      platform.OS = "ios";
    });
    const ui = await grid(t, { width, height });
    await ui.search();
    await ui.capture("blinkit", nine);
    const counts = ui.rows().map((row) => inside(row).length);
    assert.deepEqual(counts, [3, 3, 3]);
    const heights = ui.heights();
    assert.equal(new Set(heights).size, 1, heights.join());
    const [card] = heights;
    const { marginBottom } = styleOf(ui.rows()[0]);
    const rows = 3 * card + 2 * marginBottom;
    const room = height - top - ui.top() - ui.bar() - bottom;
    assert.ok(rows <= room, `${rows} in ${room}`);
  });

test("cards keep their place, pack and height while another store answers", async (t) => {
  const ui = await grid(t);
  await ui.search();
  await ui.capture("blinkit", nine);
  const cards = ui.cards();
  assert.deepEqual(
    cards.toSorted(),
    names.map((name) => `${name}, 500 ml`).toSorted(),
  );
  const heights = ui.heights();
  await ui.capture("zepto", [
    milk("zepto", "201", "Farm Ten Milk", 5),
    milk("zepto", "202", names[4], 9, "200 ml"),
    milk("zepto", "203", names[7], 10),
  ]);
  assert.deepEqual(ui.cards(), [...cards, "Farm Ten Milk, 500 ml"]);
  assert.deepEqual(ui.heights(), [...heights, heights[0]]);
  ui.label(`Add ${names[4]}, 500 ml, 2 options`);
});

test("a price from a store with no confirmed place says so on its picture, and no card moves when a confirmed store answers", async (t) => {
  const note = "Location not confirmed";
  const ui = await grid(t, { width: 360 }, "zepto");
  const says = ({ type, props }) => type === "Text" && props.children === note;
  await ui.search();
  await ui.capture(
    "zepto",
    names.map((name, i) => milk("zepto", `${101 + i}`, name, 30)),
  );
  const cards = ui.cards();
  const heights = ui.heights();
  assert.equal(cards.length, 9);
  assert.equal(new Set(heights).size, 1, heights.join());
  for (const tile of ui.tiles()) {
    const [text] = tile.findAll(says);
    assert.ok(text);
    // Nothing cuts it, and on two lines it ends above ADD.
    assert.equal(text.props.numberOfLines, undefined);
    const box = styleOf(text.parent);
    assert.equal(box.position, "absolute");
    const end = box.top + 2 * (box.paddingVertical + styleOf(text).lineHeight);
    const add = styleOf(ui.button(/^Add Farm One/));
    const picture = high(inside(tile)[0], styleOf(tile).width);
    assert.ok(end <= picture - add.bottom - add.minHeight, `${end}`);
  }
  ui.label(/^Farm One Milk, 500 ml, ₹30, on Zepto, Location not confirmed/);

  await ui.capture("blinkit", nine.slice(0, 4));
  assert.deepEqual(ui.cards(), cards);
  assert.deepEqual(ui.heights(), heights);
  const noted = ui.tiles().filter((tile) => tile.findAll(says).length);
  assert.equal(noted.length, 5);
});

for (const [what, phone] of [
  ["a 390 pt phone", {}],
  ["a 360 pt phone", { width: 360 }],
  ["larger text", { fontScale: 1.3 }],
  ["a 320 pt phone with large text", { width: 320, fontScale: 1.5 }],
])
  test(`a loading tile has the size of a real one on ${what}`, async (t) => {
    const ui = await grid(t, phone);
    await ui.search();
    const loading = ui.button(/^Loading prices$/);
    const sizes = inside(loading).map((tile) => {
      const { width } = styleOf(tile);
      return `${width} x ${high(tile, width).toFixed(2)}`;
    });
    const { columnGap, rowGap, marginTop } = styleOf(loading);
    await ui.capture("blinkit", nine);
    const [tile] = ui.tiles();
    const { width } = styleOf(tile);
    const real = `${width} x ${high(tile, width).toFixed(2)}`;
    assert.equal(sizes.length, 3 * inside(ui.rows()[0]).length);
    assert.deepEqual(new Set(sizes), new Set([real]));
    const row = styleOf(ui.rows()[0]);
    assert.deepEqual([row.gap, row.marginBottom], [columnGap, rowGap]);

    // The first ones stand where the cards come: below the sort buttons and the line on stores left out.
    const strip = ui
      .hosts()
      .find(({ props }) => props.contentContainerStyle?.paddingVertical);
    const said = ui
      .hosts()
      .find(({ props }) => /^Not compared/.test(props.children));
    const line = styleOf(said);
    const filters =
      2 * strip.props.contentContainerStyle.paddingVertical +
      styleOf(ui.button(/^Sort by price/)).minHeight +
      Math.ceil(line.lineHeight * (phone.fontScale ?? 1)) +
      line.marginBottom;
    assert.equal(marginTop, filters);
  });

test("another pack in the cart has a line of its own on a 360 pt phone, and no row gets higher", async (t) => {
  const ui = await grid(t, { width: 360 });
  const words = () => {
    const texts = ui.tiles()[0].findAll(({ type }) => type === "Text");
    return texts.map(({ props }) => [props.children].flat().join(""));
  };
  await ui.search();
  await ui.capture("blinkit", nine);
  await ui.capture("zepto", [
    milk("zepto", "201", names[0], 60, "200 ml"),
  ]);
  assert.equal(ui.cards()[0], `${names[0]}, 500 ml`);
  const heights = ui.heights();
  assert.ok(words().includes(" · 2 options"));

  await ui.press(`Add ${names[0]}, 500 ml, 2 options`);
  await ui.press("200 ml");
  await ui.press(/^Add 1 Farm One/);
  assert.ok(words().includes("500 ml"));
  assert.ok(words().includes(" · 2 options"));
  assert.deepEqual(ui.heights(), heights);
  const said = "200 ml in cart";
  const [tile] = ui.tiles();
  const [note] = tile.findAll(({ props }) => props.children === said);
  assert.ok(note, words().join());
  const [name, own, ...more] = inside(note.parent);
  assert.equal(own, note);
  assert.equal(more.length, 0, "nothing stands beside it");
  // Both have their room in what the name alone has on other cards.
  const lines =
    name.props.numberOfLines * styleOf(name).lineHeight +
    styleOf(note).lineHeight;
  assert.ok(lines <= styleOf(note.parent).height, `${lines}`);
  // A letter of these words is on average under 0.55 of the text's size wide.
  const wide = said.length * 0.55 * styleOf(note).fontSize;
  assert.ok(wide <= styleOf(tile).width, `${wide}`);

  // Nor with plus and minus on the card.
  await ui.press(`Add ${names[0]}, 500 ml, 2 options, 200 ml in cart`);
  await ui.press(/^Add 1 Farm One/);
  ui.label(`Remove one ${names[0]}, 500 ml`);
  assert.deepEqual(ui.heights(), heights);
});

for (const width of [360, 390])
  test(`a finger has 44 pt for each button of the grid on a ${width} pt phone`, async (t) => {
    const ui = await grid(t, { width });
    await ui.search();
    await ui.capture("blinkit", nine);
    await ui.press(`Add ${names[0]}, 500 ml`);
    await ui.press(/^Add 1 Farm One/);
    const tall = (node) => {
      const { top, bottom } = node.props.hitSlop;
      return styleOf(node).minHeight + top + bottom;
    };
    const add = ui.button(/^Add Farm Two/);
    assert.ok(styleOf(add).minWidth >= 44);
    const minus = ui.button(/^Remove one Farm One/);
    const plus = ui.button(/^Add one more Farm One/);
    for (const node of [add, minus, plus, ui.button(/^Sort by price/)])
      assert.ok(tall(node) >= 44, node.props.accessibilityLabel);

    const stepper = ui.hosts().find((node) => inside(node).includes(minus));
    const [, count] = inside(stepper);
    const { left, right, borderWidth } = styleOf(stepper);
    const tile = styleOf(ui.tiles()[0]).width;
    const bar = tile - left - right - 2 * borderWidth;
    const sign = (bar - styleOf(count).minWidth) / 2;
    for (const { props } of [minus, plus])
      assert.ok(sign + props.hitSlop.left + props.hitSlop.right >= 44);
  });
