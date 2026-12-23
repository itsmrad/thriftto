import assert from "node:assert/strict";
import test from "node:test";
import { covers, pageLayers, pressable, sheetsOn } from "../cover.ts";
import { layout } from "./layout.ts";

function screen(html: string) {
  const page = layout(html);
  Object.assign(globalThis, page);
  const find = (selector: string) => {
    const el = page.document.querySelector(selector);
    assert.ok(el, selector);
    return el as unknown as HTMLElement;
  };
  return {
    find,
    free: () => pressable(find("#add")),
    layers: () => pageLayers().map((el) => el.id),
  };
}

const page =
  '<main><p box="20 60 60 20">Milk ₹21</p><button id="add" box="20 90 40 40">ADD</button><p box="20 900 60 20">Milk ₹22</p></main>';
const white = "background-color:rgb(255, 255, 255)";
const dark = "background-color:rgba(0, 0, 0, 0.5)";
const through = "pointer-events:none";
const full = 'box="0 0 400 800"';
const lower = 'box="0 320 400 480"';

test("what covers the page is found and nothing is pressed under it, marked as a dialog or not", () => {
  for (const [name, over, layers] of [
    [
      "a sheet",
      `<div id="s" ${full} style="position:fixed;${white}">Hello</div>`,
      ["s"],
    ],
    [
      "a placed sheet",
      `<div id="s" ${full} style="position:absolute;${white}">Hello</div>`,
      ["s"],
    ],
    [
      "a lower sheet",
      `<div id="s" ${lower} style="position:fixed;${white}">Hello</div>`,
      ["s"],
    ],
    [
      "a picture",
      `<div id="s" ${full} style="position:fixed"><img></div>`,
      ["s"],
    ],
    [
      "a dimmed page",
      `<div id="s" ${full} style="position:fixed;${dark}"></div>`,
      ["s"],
    ],
    [
      "one that lets taps through",
      `<div id="s" ${full} style="position:fixed;${dark};${through}"></div>`,
      ["s"],
    ],
    [
      "in newer colours",
      `<div id="s" ${full} style="position:fixed;background-color:oklab(0 0 0 / 0.5);${through}"></div>`,
      ["s"],
    ],
    [
      "one box around both",
      `<div id="s" ${full} style="position:fixed;${through}"><i ${full} style="position:absolute;${dark}"></i><b box="0 700 400 100" style="position:absolute;${white}">Hello</b></div>`,
      ["s"],
    ],
  ] as const) {
    assert.deepEqual(screen(page + over).layers(), layers, name);
    assert.equal(screen(page + over).free(), false, name);
    // The store's whole app in one fixed box, and the sheet beside it or inside.
    for (const [app, end] of [
      [page, `</div>${over}`],
      [page + over, "</div>"],
    ]) {
      const html = `<div id="app" ${full} style="position:fixed;${white}">${app}${end}`;
      assert.deepEqual(screen(html).layers(), layers, `${name}, app`);
      assert.equal(screen(html).free(), false, `${name}, app`);
    }
  }
});

test("what covers nothing stops nothing", () => {
  for (const [name, over] of [
    ["nothing", ""],
    [
      "an empty layer for messages",
      `<div ${full} style="position:fixed;${through}"></div>`,
    ],
    [
      "a message in it",
      `<div ${full} style="position:fixed;${through}"><p box="0 700 400 50" style="${white}">Hello</p></div>`,
    ],
    [
      "a bar",
      `<div box="0 700 400 100" style="position:fixed;${white}">Hello</div>`,
    ],
    [
      "a high header",
      `<div box="0 -240 400 290" style="position:fixed;${white}">Hello</div>`,
    ],
    [
      "a header that is open down to the middle",
      `<div box="0 120 400 280" style="position:fixed;${white}">Hello</div>`,
    ],
    [
      "a hardly visible layer",
      `<div ${full} style="position:fixed;background-color:rgba(0, 0, 0, 0.02);${through}"></div>`,
    ],
    [
      "one that is faded out",
      `<div ${full} style="position:fixed;opacity:0;${white};${through}">Hello</div>`,
    ],
    [
      "one that has slid away",
      `<div box="0 800 400 800" style="position:fixed;${white}">Hello</div>`,
    ],
    [
      "the background",
      `<div ${full} style="position:fixed;z-index:-1;${white}"></div>`,
    ],
    [
      "a dialog that waits beside the page",
      `<div role="dialog" aria-modal="true" box="-400 0 400 800" style="position:fixed;${white}">Hello</div>`,
    ],
    [
      "a dialog that is faded out",
      `<div role="dialog" aria-modal="true" ${full} style="position:fixed;opacity:0;${white};${through}">Hello</div>`,
    ],
  ] as const) {
    assert.deepEqual(screen(page + over).layers(), [], name);
    assert.equal(screen(page + over).free(), true, name);
  }
  const app = screen(
    `<div ${full} style="position:fixed;${white}"><section box="0 300 400 400" style="${white}">Offers</section>${page}</div>`,
  );
  assert.deepEqual(app.layers(), [], "the store's own box");
  assert.equal(app.free(), true, "the store's own box");
  const empty = screen(
    `<p box="0 0 400 20">About us</p><div ${full} style="position:fixed;${white}"><input type="search">No results</div>`,
  );
  assert.deepEqual(empty.layers(), [], "the store's own box without a product");
});

test("a control on the sheet itself is free, over what dims the page for it", () => {
  const button = '<button id="add" box="20 500 40 40">Confirm</button>';
  for (const style of [dark, `${dark};${through}`])
    for (const attributes of ['role="dialog"', ""])
      assert.equal(
        screen(
          `<p>Milk ₹21</p><div ${full} style="position:fixed;${style}"></div><div ${attributes} ${lower} style="position:fixed;${white}">${button}</div>`,
        ).free(),
        true,
      );
});

test("a control is pressed only when it is on top at its own middle, after it was scrolled into view", () => {
  const small = '<div box="10 80 60 60" style="position:fixed">Hello</div>';
  assert.equal(screen(page + small).free(), false);
  const below = page.replace("20 90 40 40", "20 1900 40 40");
  assert.equal(screen(below).free(), true);
  assert.equal(
    screen(
      `${below}<div box="10 390 60 60" style="position:fixed"></div>`,
    ).free(),
    false,
  );
});

test("a dialog covers the page by its place or by dimming it, not by its name", () => {
  const dialog = (box: string, more = "") =>
    `${page}<div role="dialog" ${more} box="${box}" style="position:fixed;${white}">Hello</div>`;
  const check = (html: string) => covers(screen(html).find("[role=dialog]"));
  assert.equal(check(dialog("0 0 400 800")), true);
  assert.equal(check(dialog("0 320 400 480")), true);
  assert.equal(check(dialog("0 710 400 90")), false);
  assert.equal(check(dialog("0 710 400 90", 'aria-modal="true"')), false);
  assert.equal(check(dialog("0 800 400 800", 'aria-modal="true"')), false);
  // Faded out where it will open, it can still take the taps.
  assert.equal(
    check(dialog("0 0 400 800").replace("fixed;", "fixed;opacity:0;")),
    false,
  );
  // What dims the page belongs to another sheet than the one that waits below.
  assert.equal(
    check(
      dialog("0 800 400 800").replace(
        "<div",
        `<div ${full} style="position:fixed;${dark}"></div><div`,
      ),
    ),
    false,
  );
  // The store's own box, or its background, dims nothing.
  assert.equal(
    check(
      `<div ${full} style="position:fixed;z-index:-1;${white}"></div><div ${full} style="position:fixed;${white}">${dialog("0 710 400 90").replace("<div", "</div><div")}`,
    ),
    false,
  );
  assert.equal(
    check(
      dialog("0 710 400 90").replace(
        "<div",
        `<div ${full} style="position:fixed;${dark};${through}"></div><div`,
      ),
    ),
    true,
  );
});

test("nothing is pressed beside a dialog that covers the page, however low it is", () => {
  const dialog = `<div role="dialog" box="0 600 400 200" style="position:fixed;${white}">Hello</div>`;
  assert.equal(screen(page + dialog).free(), false);
  // One that the control's own sheet lies on is out of the way.
  assert.equal(
    screen(
      `<div role="dialog" ${full} style="position:fixed;${white}">Hello</div><div role="dialog" ${full} style="position:fixed;${white}"><button id="add" box="20 90 40 40">Confirm</button></div>`,
    ).free(),
    true,
  );
});

test("a sheet with words is found beside what dims the page", () => {
  const { find } = screen(
    `${page}<div id="dim" ${full} style="position:fixed;${dark}"></div><div id="sheet" box="0 710 400 90" style="position:fixed;${white}">Hello <b style="position:absolute">you</b></div><div box="0 0 40 40" style="position:fixed">✕</div>`,
  );
  assert.deepEqual(
    sheetsOn(find("#dim")).map((el) => el.id),
    ["sheet"],
  );
});

test("without a layout every open dialog covers the page and nothing else can be told", () => {
  const { find, free, layers } = screen(
    `${page}<div role="dialog">Hello</div>`,
  );
  Object.assign(globalThis, { innerWidth: 0 });
  assert.equal(covers(find("[role=dialog]")), true);
  assert.equal(free(), true);
  assert.deepEqual(layers(), []);
});
