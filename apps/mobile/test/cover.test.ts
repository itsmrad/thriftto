import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { locationScript } from "../capture.bundle.ts";
import { covers, ownPage, pageLayers, pressable, sheetsOn } from "../cover.ts";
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

/** One set-up at a store, on a page that shows this place in its header: what it says at its end, and the presses. */
function setUp(provider: string, chip: string, body: string, place: string) {
  const { document, ...rest } = layout(
    `<div box="0 0 400 60"><button ${chip} box="20 10 300 40">${place}</button></div>${body}`,
  );
  const posted: string[] = [];
  let presses = 0;
  document.addEventListener("click", () => presses++, true);
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
  };
  runInNewContext(locationScript, {
    ...rest,
    document,
    window,
    top: window,
    location: { href: "https://example.com/", pathname: "/" },
    target: {
      provider,
      pin: "122009",
      locality: "Sector 5, Gurugram",
      url: "https://example.com/",
      token: "test",
      check: false,
    },
    setTimeout: (fn: () => void) => fn(),
  });
  return { state: posted.at(-1)?.split(":").at(-1), pressed: presses > 0 };
}
const stores = Object.entries({
  blinkit: 'class="LocationBar__Container"',
  zepto: 'data-testid="user-address"',
  instamart: 'data-testid="address-bar"',
  bigbasket: 'data-testid="addressDropdown"',
  jiomart: 'class="DeliverySection__addressCntAndDropdown"',
  "amazon-now": 'data-testid="delivery-address"',
  "flipkart-minutes": 'data-testid="delivery-pincode"',
});
const products = (price: string) =>
  [70, 110, 150, 190, 230, 270]
    .map((top) => `<p box="20 ${top} 100 30">Milk <span>${price}</span></p>`)
    .join("");
const placed = (content: string, box = "0 60 400 740") =>
  `<div box="${box}" style="position:fixed;${white}">${content}</div>`;
/** How a store can write a price ... */
const written = [
  "₹27",
  "₹<b>27</b>",
  "₹27 (₹5 off)",
  "₹27 <i>₹5 off</i>",
  "<i>₹</i><b>27</b>",
];
/** ... and an amount that is none. */
const promises = [
  "Free delivery above ₹199",
  "Free delivery above <b>₹199</b>",
  "Free delivery above ₹<b>199</b>",
  "₹100 off",
  "Save ₹50",
];

test("a sheet beside products hides the place at every store, however their prices are written", () => {
  const place = "Sector 5, Gurugram, Haryana 122009";
  const sheet = placed(
    '<header box="0 250 400 40">Our app</header>Download it',
    "0 250 400 550",
  );
  for (const [provider, chip] of stores) {
    const end = (body: string) => setUp(provider, chip, body, place).state;
    for (const price of written) {
      assert.equal(
        end(products(price) + sheet),
        "manual",
        `${provider} ${price}`,
      );
      // Without the sheet, on the page or in the store's own placed list.
      for (const body of [products(price), placed(products(price))])
        assert.equal(end(body), "synced", `${provider} ${body}`);
    }
    for (const words of promises)
      assert.equal(
        end(
          `<p box="200 10 200 40">${words}</p>${placed('<a href="/login">Login</a>')}`,
        ),
        "synced",
        `${provider} ${words}`,
      );
  }
});

test("a store's own location button is pressed beside its placed list, never beside a sheet", () => {
  for (const [provider, chip] of stores.slice(0, 2)) {
    const pressed = (body: string) =>
      setUp(provider, chip, body, "Set location").pressed;
    assert.ok(pressed(products("₹27")), provider);
    assert.ok(pressed(placed('<a href="/login">Login</a>')), provider);
    for (const price of written)
      assert.ok(
        !pressed(products(price) + placed("Download app", "0 250 400 550")),
        `${provider} ${price}`,
      );
    assert.ok(
      !pressed(`<div ${full} style="position:fixed;${dark};${through}"></div>`),
      provider,
    );
  }
});

/** What asks something of the user on a page without a product. */
const asking = [
  "Slide to verify it is you",
  "Security check. Complete the puzzle",
  "Accept our terms to go on",
  '<input type="tel" box="20 400 300 40">',
  "Login to continue",
];

test("a sheet that starts well below the header is none of the store's own, on a page without products too", () => {
  for (const [provider, chip] of stores)
    for (const words of asking) {
      const sheet = placed(words, "0 250 400 550");
      assert.equal(
        setUp(provider, chip, sheet, "Select Location").pressed,
        false,
        `${provider} ${words}`,
      );
      assert.notEqual(
        setUp(provider, chip, sheet, "Sector 5, Gurugram, Haryana 122009")
          .state,
        "synced",
        `${provider} ${words}`,
      );
    }
});

test("a sheet with a part above the screen starts where it is seen", () => {
  const sheet = placed(
    '<p box="0 -100 400 50">Pull down</p>Slide to verify it is you',
    "0 250 400 550",
  );
  for (const [provider, chip] of stores)
    assert.equal(
      setUp(provider, chip, sheet, "Select Location").pressed,
      false,
      provider,
    );
});

test("an icon or a field behind the store's own list leaves the place", () => {
  const place = "Sector 5, Gurugram, Haryana 122009";
  for (const [provider, chip] of stores)
    for (const behind of [
      '<button box="20 200 40 40"></button>',
      '<input box="20 200 200 40">',
    ])
      assert.equal(
        setUp(
          provider,
          chip,
          behind + placed('<a href="/login">Login</a>'),
          place,
        ).state,
        "synced",
        `${provider} ${behind}`,
      );
});

test("an amount in the header or on the cart's bar leaves the place, before the products come and after", () => {
  const lists = {
    loading: '<a href="/login">Login</a> Loading products',
    products: products("₹27"),
  };
  const bar = (words: string) =>
    `<div box="0 740 400 60" style="position:fixed;z-index:9;${white}">${words}</div>`;
  for (const [provider, chip] of stores)
    for (const [name, list] of Object.entries(lists))
      for (const amount of [
        '<b box="330 10 60 40">₹0</b>',
        '<b box="330 10 60 40">₹120, View cart</b>',
        bar("₹120, View cart"),
      ])
        assert.equal(
          setUp(
            provider,
            chip,
            amount.startsWith("<b")
              ? amount + placed(list)
              : placed(list) + amount,
            "Sector 5, Gurugram, Haryana 122009",
          ).state,
          "synced",
          `${provider} ${name} ${amount}`,
        );
});

test("the store's own box holds most of the products, a sheet with a header of its own doesn't", () => {
  const { find } = screen(
    `${products("₹27")}<div id="s" ${full} style="position:fixed;${white}"><header>Our app</header>Now ₹0</div>`,
  );
  assert.equal(ownPage(find("#s")), false);
  const app = screen(
    `<p box="20 70 100 30">Milk ₹27</p><div id="s" ${full} style="position:fixed;${white}"><header>Our store</header>${products("₹27")}</div>`,
  );
  assert.equal(ownPage(app.find("#s")), true);
});

test("a page with nothing but a field is free, and not under what dims it", () => {
  const field = '<input id="add" box="20 100 200 40">';
  assert.equal(screen(field).free(), true);
  assert.equal(
    screen(
      `${field}<div ${full} style="position:fixed;${dark};${through}"></div>`,
    ).free(),
    false,
  );
});

test("Instamart's products are known by their cards, as its prices have no rupee sign", () => {
  const cards = [70, 230, 390]
    .map(
      (top) =>
        `<div data-testid="item-collection-card-full" box="0 ${top} 400 150"><div box="20 ${top} 200 30">Milk</div><div box="20 ${top + 40} 60 30">80</div></div>`,
    )
    .join("");
  const app = `<div id="app" ${full} style="position:fixed;${white}"><header box="0 0 400 60">Sample Colony</header>${cards}`;
  for (const words of [
    "Welcome <button>Login</button>",
    "Accept our terms",
    "Access Denied",
    'Get ₹100 off your first order <input type="tel">',
  ]) {
    const sheet = `<div id="s" ${full} style="position:fixed;${white}"><header box="0 0 400 60">Our app</header>${words}</div>`;
    for (const html of [
      cards + sheet,
      `<p>Fresh food</p>${app}</div>${sheet}`,
      `<p>Fresh food</p>${app}${sheet}</div>`,
    ]) {
      const { find, layers } = screen(html);
      assert.deepEqual(layers(), ["s"], html);
      assert.equal(ownPage(find("#s")), false, html);
    }
  }
  assert.deepEqual(screen(`<p>Fresh food</p>${app}</div>`).layers(), []);
});
