import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { launch } from "./journey.mjs";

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
  const { borderWidth = 0, paddingTop = 0, paddingBottom = 0 } = style;
  const parts = inside(node)
    .filter((part) => styleOf(part).position !== "absolute")
    .map((part) => {
      const { marginTop = 0 } = styleOf(part);
      return marginTop + high(part, width - 2 * borderWidth);
    });
  const content =
    style.flexDirection === "row"
      ? Math.max(0, ...parts)
      : sum(parts) + (style.gap ?? 0) * Math.max(0, parts.length - 1);
  const edges = 2 * borderWidth + (style.borderBottomWidth ?? 0);
  return Math.max(
    style.minHeight ?? 0,
    style.lineHeight ?? 0,
    content + paddingTop + paddingBottom + edges,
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

/** The app as shipped, with its tab bar, and without the note that a price server of ours needs. */
async function grid(t, phone = {}) {
  const ui = await launch(t, false, undefined, undefined, undefined, {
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
    bar: () => {
      const list = ui.hosts().find(({ props }) => props.role === "tablist");
      return styleOf(list.parent).height;
    },
  };
}

test("three rows of three cards stand under the search bar of a 390 x 844 phone", async (t) => {
  const ui = await grid(t);
  await ui.search();
  await ui.capture("blinkit", nine);
  const counts = ui.rows().map((row) => inside(row).length);
  assert.deepEqual(counts, [3, 3, 3]);
  const heights = ui.heights();
  assert.equal(new Set(heights).size, 1, heights.join());
  const [card] = heights;
  const { marginBottom } = styleOf(ui.rows()[0]);
  assert.equal(Math.round(card + marginBottom), 201);

  const rows = 3 * card + 2 * marginBottom;
  const statusBar = 47;
  const homeBar = 34;
  const room = 844 - statusBar - ui.top();
  assert.ok(rows <= room - homeBar, `${rows} in ${room - homeBar}`);
  // Measured: 591.3 in 588.7. The bar takes under 3 pt, at the foot of the last row's store names.
  const besideTabs = room - ui.bar();
  assert.equal((rows - besideTabs).toFixed(1), "2.7");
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
    const { gap } = styleOf(loading);
    await ui.capture("blinkit", nine);
    const [tile] = ui.tiles();
    const { width } = styleOf(tile);
    const real = `${width} x ${high(tile, width).toFixed(2)}`;
    assert.ok(sizes.length);
    assert.deepEqual(new Set(sizes), new Set([real]));
    const row = styleOf(ui.rows()[0]);
    assert.deepEqual([row.gap, row.marginBottom], [gap, gap]);
  });

test("another pack in the cart is named beside the card's own, and no row gets higher", async (t) => {
  const ui = await grid(t);
  const words = () => {
    const texts = ui.tiles()[0].findAll(({ type }) => type === "Text");
    return texts.map(({ props }) => [props.children].flat().join(""));
  };
  await ui.search();
  await ui.capture("blinkit", nine);
  await ui.capture("zepto", [milk("zepto", "201", names[0], 60, "1 l")]);
  assert.equal(ui.cards()[0], `${names[0]}, 500 ml`);
  const heights = ui.heights();
  assert.ok(words().includes(" · 2 options"));

  await ui.press(`Add ${names[0]}, 500 ml, 2 options`);
  await ui.press("1 l");
  await ui.press(/^Add 1 Farm One/);
  assert.ok(words().includes("500 ml"));
  assert.ok(words().includes(" · 1 l in cart"), words().join());
  assert.deepEqual(ui.heights(), heights);

  // Nor with plus and minus on the card.
  await ui.press(`Add ${names[0]}, 500 ml, 2 options, 1 l in cart`);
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
