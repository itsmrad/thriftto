import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { locationScript } from "../capture.bundle.ts";
import { STORES } from "../capture.ts";
import { layout } from "./layout.ts";
import { area, box, look, storePage } from "./store-pages.mjs";

/**
 * Blinkit's page as it was seen on a phone on 23 December 2026: names of elements and shapes. The words are ours.
 * Not seen: what "Select manually" opens, and the marks of the sheet that offers the app.
 */
const SECTOR = "Sector 43, Gurugram, Haryana, India";
const head = ({ place }) =>
  `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><div class="LocationBar__Title-sc-2" ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" data-line ${box(10, 28, 170, 20)}>${place}</div></div></div>`;
const row = (name, rest, top) =>
  `<div class="LocationSearchList__LocationListContainer-sc-1" ${box(10, top, 370, 60)}><div class="LocationSearchList__LocationDetailContainer-sc-2"><div class="LocationSearchList__LocationLabel-sc-3" ${box(10, top, 370, 20)}>${name}</div><div ${box(10, top + 20, 370, 40)}>${rest}</div></div></div>`;
const popup = `<div class="GetLocationModal__GetLocationContainer-sc-1" role="dialog" aria-modal="true" ${box(0, 0, 390, 844)}><div class="GetLocationModal__LocationContainer-sc-2"><div ${box(10, 100, 370, 30)}>Select your location</div><div data-gps ${box(10, 200, 370, 40)}>Use my location</div><div data-manual ${box(10, 560, 370, 40)}>Select manually</div></div></div>`;

/** The offer of the app lies lower down, over the question. */
const offer = `<div data-offer ${box(0, 400, 390, 444)}><div data-close ${box(170, 400, 40, 40)}></div><div data-app ${box(10, 460, 370, 40)}>Download the app now</div><div data-web ${box(10, 520, 370, 100)}>Continue on web</div></div>`;

const DLF = ["DLF Phase 5", SECTOR];
const taken = `${DLF[0]}, ${DLF[1]}`;
const KAROL = "Karol Bagh, New Delhi, Delhi, India";

/** `manual`: what "Select manually" does: "opens" the list, only "closes" the question, or "nothing". */
function blinkit({
  shown = "Select Location",
  rows = [DLF],
  after,
  asks = false,
  offers = false,
  /** What else stands in the question or the offer. */
  also = "",
  rowOf = row,
  stuck = false,
  manual = "opens",
  slow = 0,
  opensAfter = 0,
  dead = false,
} = {}) {
  const page = storePage("blinkit", {
    handler: "[data-none]",
    shown: { place: shown },
    head,
    extra: ((asks ? popup : "") + (offers ? offer : "")).replace(
      /(?=<div data-(?:manual|web) )/,
      also,
    ),
  });
  const { document } = page;
  const pressed = [];
  const close = () => {
    for (const el of document.querySelectorAll(
      '[class*="GetLocationModal__GetLocationContainer"],[data-sheet]',
    ))
      el.remove();
  };
  const open = () => {
    if (document.querySelector("[data-sheet]")) return;
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="ReactModalPortal" data-sheet><div class="LocationDropDown__LocationModal-sc-1" role="dialog" aria-modal="true" ${box(0, 60, 390, 780)}><div data-gps class="LocationInputV1__LocationDetectButton-sc-2" ${box(10, 70, 370, 30)}>Detect my location</div><input type="text" name="select-locality" class="LocationSearchBox__InputSelect-sc-3" placeholder="search delivery location" ${box(10, 110, 370, 40)}><div data-list ${box(10, 160, 370, 600)}></div></div></div>`,
    );
    const input = document.querySelector("input");
    input.addEventListener("input", () => {
      const list = document.querySelector("[data-list]");
      list.innerHTML = rows
        .map(([name, rest], i) => rowOf(name, rest, 200 + i * 70))
        .join("");
      list
        .querySelectorAll('[class*="LocationListContainer"]')
        .forEach((el, i) => {
          el.addEventListener("click", () => {
            pressed.push(rows[i].join(", "));
            const now = after ?? rows[i].join(", ");
            close();
            const line = document.querySelector("[data-line]");
            if (slow) page.later(slow, () => (line.textContent = now));
            else line.textContent = now;
          });
        });
    });
  };
  document.querySelector("#bar").addEventListener("click", () => {
    pressed.push("bar");
    if (!dead) open();
  });
  document.addEventListener("click", ({ target }) => {
    if (target.closest("[data-gps]")) pressed.push("own location");
    if (target.closest("[data-app],[data-close]")) pressed.push("app");
    if (target.closest("[data-web]")) {
      pressed.push("web");
      if (!stuck) document.querySelector("[data-offer]").remove();
    }
    if (!target.closest("[data-manual]")) return;
    pressed.push("manually");
    if (manual !== "nothing") close();
    if (manual !== "opens") return;
    if (opensAfter) page.later(opensAfter, open);
    else open();
  });
  return { page, pressed };
}

test("Blinkit's question on a first visit is answered with Select manually, and our place is set", () => {
  const { page, pressed } = blinkit({ asks: true });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["manually", taken]);
});
test("where Select manually only closes the question, the place control is pressed", () => {
  const { page, pressed } = blinkit({ asks: true, manual: "closes" });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["manually", "bar", taken]);
});
test("where Select manually does nothing, nothing under the question is pressed", () => {
  const { page, pressed } = blinkit({ asks: true, manual: "nothing" });
  assert.equal(look(page, "blinkit"), "manual");
  assert.deepEqual(pressed, ["manually"]);
});
test("Blinkit's offer of its app is left with Continue on web, then its question is answered", () => {
  const { page, pressed } = blinkit({ asks: true, offers: true });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["web", "manually", taken]);
});
test("where Continue on web doesn't close the offer, it is pressed once and nothing under it", () => {
  const { page, pressed } = blinkit({ asks: true, offers: true, stuck: true });
  assert.equal(look(page, "blinkit"), "manual");
  assert.deepEqual(pressed, ["web"]);
});
for (const [where, html] of [
  ["a box without the app's offer", offer.replace("Download the app now", "")],
  [
    "an offer that says it twice",
    offer.replace(
      "<div data-close",
      `<div data-web ${box(10, 700, 370, 40)}>Continue on web</div><div data-close`,
    ),
  ],
  [
    "a box with the offer that is part of the page",
    `<div ${box(0, 0, 390, 844)}><div class="LocationBar__Other"></div>${offer.replace("Download the app now", "")}<p ${box(10, 100, 370, 30)}>Download the app now</p></div>`,
  ],
])
  test(`Continue on web in ${where} is not pressed`, () => {
    const { page, pressed } = blinkit({ asks: true });
    page.document.body.insertAdjacentHTML("beforeend", html);
    assert.equal(look(page, "blinkit"), "manual");
    assert.ok(!pressed.includes("web"));
  });
test("Continue on web is found inside a button of its own", () => {
  const { page, pressed } = blinkit({ asks: true, offers: true });
  const web = page.document.querySelector("[data-web]");
  web.innerHTML = `<span>${web.textContent}</span>`;
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["web", "manually", taken]);
});
test("where Select manually takes a while to open the list, the place control is left alone", () => {
  const { page, pressed } = blinkit({ asks: true, opensAfter: 6 });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["manually", taken]);
});
test("where neither Select manually nor the place control opens a list, each is pressed once", () => {
  const { page, pressed } = blinkit({
    asks: true,
    manual: "closes",
    dead: true,
  });
  assert.equal(look(page, "blinkit"), "manual");
  assert.deepEqual(pressed, ["manually", "bar"]);
});
/** With a layout: the question lies over the whole page, its box over the place control or low on the screen. */
function answers(top, above = "") {
  const { document, ...screen } = layout(
    `<main><div id="bar" class="LocationBar__Container-sc-1" box="0 0 400 56"><div class="LocationBar__Subtitle-sc-3" box="10 28 170 20">Select Location</div></div><p box="10 300 300 20">Milk ₹30</p></main><div class="GetLocationModal__GetLocationContainer-sc-1" role="dialog" aria-modal="true" style="position:fixed;z-index:5;background-color:rgba(0, 0, 0, 0.5)" box="0 0 400 800"><div class="GetLocationModal__LocationContainer-sc-2" box="0 ${top} 400 ${800 - top}"><div data-gps box="10 ${top + 100} 380 40">Use my location</div><div data-manual box="10 ${top + 160} 380 40">Select manually</div></div></div>${above}`,
  );
  const pressed = [];
  for (const at of ["#bar", "[data-gps]", "[data-manual]"])
    document
      .querySelector(at)
      .addEventListener("click", () => pressed.push(at));
  const said = [];
  const window = {
    ReactNativeWebView: { postMessage: (text) => said.push(text) },
    dispatchEvent() {},
  };
  const url = STORES.blinkit.start;
  runInNewContext(locationScript, {
    ...screen,
    window,
    top: window,
    document,
    location: { href: url, pathname: new URL(url).pathname },
    setTimeout: (fn) => fn(),
    target: { ...area, provider: "blinkit", url, token: "t", check: false },
  });
  assert.equal(said.at(-1), "thriftto-location:t:manual");
  return pressed;
}
for (const top of [0, 300]) {
  test(`Blinkit's question from ${top} px down is answered, and nothing under it is pressed`, () => {
    assert.deepEqual(answers(top), ["[data-manual]"]);
  });
  test(`under a layer that lets taps through, the question from ${top} px down gets no press`, () => {
    const layer = `<div style="position:fixed;z-index:9;background-color:rgba(0, 0, 0, 0.5);pointer-events:none" box="0 0 400 800">Offer of the day</div>`;
    assert.deepEqual(answers(top, layer), []);
  });
}
test("a look that only reads leaves Blinkit's question alone", () => {
  const { page, pressed } = blinkit({ asks: true, offers: true });
  assert.equal(look(page, "blinkit", { check: true }), "manual");
  assert.deepEqual(pressed, []);
});

test("Blinkit: a change of place goes through the place control", () => {
  const { page, pressed } = blinkit({ shown: KAROL });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["bar", taken]);
});
for (const words of [
  "By continuing you agree to the Terms of Service",
  "Place your order",
  "Log in to continue",
  '<input type="tel" placeholder="Phone">',
])
  for (const [where, opts] of [
    ["question", { asks: true }],
    ["offer", { offers: true }],
  ])
    test(`Blinkit's ${where} with "${words}" in it gets no press`, () => {
      const { page, pressed } = blinkit({
        ...opts,
        also: `<div ${box(10, 630, 370, 30)}>${words}</div>`,
      });
      assert.notEqual(look(page, "blinkit"), "synced");
      assert.ok(!pressed.includes("web") && !pressed.includes("manually"));
    });
for (const [name, rowOf] of [
  [
    "Order now beside it",
    (...at) => row(...at).replace(/<\/div>$/, "<div>Order now</div></div>"),
  ],
  [
    "a button around it named Agree and order",
    (...at) =>
      `<div role="button" aria-label="Agree and order">${row(...at)}</div>`,
  ],
  [
    "a name labelled Buy now",
    (...at) =>
      row(...at).replace(
        'LocationLabel-sc-3"',
        'LocationLabel-sc-3" aria-label="Buy now"',
      ),
  ],
])
  test(`Blinkit: a row with ${name} gets no press`, () => {
    const { page, pressed } = blinkit({ shown: KAROL, rowOf });
    assert.equal(look(page, "blinkit"), "manual");
    assert.deepEqual(pressed, ["bar"]);
  });
for (const words of [
  "Metro Station DLF Phase 5, Gurugram, Haryana, India",
  "DLF Phase 5, Gurugram Road, Noida, Uttar Pradesh, India",
])
  test(`Blinkit: a row of the old list "${words}" gets no press`, () => {
    let hit = 0;
    const { page } = blinkit({
      shown: KAROL,
      rowOf: (_name, _rest, top) =>
        `<div class="LocationSearchList__LocationListItem-sc" ${box(10, top, 370, 60)}>${words}</div>`,
    });
    page.document.addEventListener("click", ({ target }) => {
      if (target.closest('[class*="LocationListItem"]')) hit++;
    });
    assert.equal(look(page, "blinkit"), "manual");
    assert.equal(hit, 0);
  });
test("Blinkit: two place lines in its bar prove nothing", () => {
  const { page } = blinkit({ shown: taken });
  page.document
    .querySelector("[data-line]")
    .insertAdjacentHTML(
      "afterend",
      `<div class="LocationBar__Subtitle-sc-3" ${box(190, 28, 170, 20)}>${KAROL}</div>`,
    );
  assert.notEqual(look(page, "blinkit", { check: true, done: true }), "synced");
});
test("Blinkit: of several rows only the one with our area's name is pressed", () => {
  const { page, pressed } = blinkit({
    rows: [
      ["DLF Phase 5 Market", SECTOR],
      DLF,
      ["DLF Phase 5", "Rohini, New Delhi, Delhi, India"],
    ],
  });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["bar", taken]);
});
for (const [name, rows] of [
  [
    "our area in another city",
    [["DLF Phase 5", "Noida, Uttar Pradesh, India"]],
  ],
  [
    "our city only as a street",
    [["DLF Phase 5", "Gurugram, Noida, Uttar Pradesh, India"]],
  ],
  ["another name", [["DLF Phase 5 Market", SECTOR]]],
  ["our area only behind the name", [["Market", `DLF Phase 5, ${SECTOR}`]]],
  [
    "our area twice",
    [DLF, ["DLF Phase 5", "Sector 54, Gurugram, Haryana, India"]],
  ],
  [
    "another area in between",
    [["DLF Phase 5", "Sushant Lok, Gurugram, Haryana, India"]],
  ],
  [
    "another state in between",
    [["DLF Phase 5", "Delhi, Gurugram, Haryana, India"]],
  ],
  [
    "another PIN in between",
    [["DLF Phase 5", "Sector 43 110005, Gurugram, Haryana, India"]],
  ],
  ["nothing", []],
])
  test(`Blinkit: a list with ${name} gets no press`, () => {
    const { page, pressed } = blinkit({ shown: KAROL, rows });
    assert.equal(look(page, "blinkit"), "manual");
    assert.deepEqual(pressed, ["bar"]);
  });
for (const between of ["IMT Manesar", "Phase 2"])
  test(`Blinkit: a sector's name with ${between} before the city may be another one`, () => {
    const { page, pressed } = blinkit({
      shown: KAROL,
      rows: [["Sector 5", `${between}, Gurugram, Haryana, India`]],
    });
    assert.equal(
      look(page, "blinkit", { locality: "Sector 5, Gurugram" }),
      "manual",
    );
    assert.deepEqual(pressed, ["bar"]);
  });
test("Blinkit: a sector right before its city is taken", () => {
  const { page } = blinkit({
    rows: [["Sector 5", "Gurugram, Haryana, India"]],
  });
  assert.equal(
    look(page, "blinkit", { locality: "Sector 5, Gurugram" }),
    "synced",
  );
});

for (const [name, after] of [
  ["stays on the old place", KAROL],
  ["shows another area of our city", `Sushant Lok, ${SECTOR}`],
  [
    "shows our area in another city",
    "DLF Phase 5, Noida, Uttar Pradesh, India",
  ],
])
  test(`Blinkit: a header that ${name} after the press is no proof`, () => {
    const { page } = blinkit({ after });
    assert.notEqual(look(page, "blinkit"), "synced");
  });
test("Blinkit: the header has to hold our place for two looks", () => {
  const { page } = blinkit({ slow: 2, after: KAROL });
  const line = page.document.querySelector("[data-line]");
  page.document.addEventListener(
    "click",
    ({ target }) => {
      if (target.closest('[class*="LocationListContainer"]'))
        line.textContent = taken;
    },
    true,
  );
  assert.notEqual(look(page, "blinkit"), "synced");
});

/** "Done" on Blinkit's page: only its header is read. */
const header = (shown, locality = area.locality) => {
  const { page, pressed } = blinkit({ shown });
  const state = look(page, "blinkit", {
    check: true,
    done: true,
    locality,
  });
  assert.deepEqual(pressed, []);
  return state;
};
for (const shown of [
  taken,
  "DLF Phase 5, Sector 43, Gurugram, Hary…",
  "DLF Phase 5, Sector 43, Gurugram, Haryana, In...",
  "DLF Phase 5, Gurugram, Haryana, India",
  "DLF Phase 5, Golf Course Road, Gurgaon, Haryana, India",
])
  test(`Blinkit's header "${shown}" proves our place`, () => {
    assert.equal(header(shown), "synced");
  });
for (const shown of [
  "DLF Phase 5, Sector 43, Gurug…",
  "DLF Phase 5, Sector 43, Gurugram…",
  "DLF Phase 5, Sector 43, Noida, Uttar Pradesh, India",
  "DLF Phase 5, Noida, Gurugram, Haryana, India",
  "DLF Phase 5, Delhi, Gurugram, Haryana, India",
  "DLF Phase 5, Sushant Lok, Gurugram, Haryana, India",
  "DLF Phase 5, Sector 43, Gurugram, Noida, India",
  "DLF Phase 5, Sector 43, Gurugram, Delhi, India",
  "DLF Phase 5, Sector 43, Gurugram, Haryana, 110005",
  "Sushant Lok, Sector 43, Gurugram, Haryana, India",
  "Sector 43, DLF Phase 5, Gurugram, Haryana, India",
  "DLF Phase 5 Market, Sector 43, Gurugram, Haryana, India",
  "DLF Phase 5, Sector 43",
])
  test(`Blinkit's header "${shown}" proves nothing`, () => {
    assert.notEqual(header(shown), "synced");
  });

const SAVED = "DLF Phase 5, Sector 43, Gurugram";
for (const [locality, shown] of [
  [SAVED, "DLF Phase 5, Sector 43, Gurugram, Hary…"],
  [
    "Block B, Sector 43, Gurugram",
    "Block B, Sector 43, Gurugram, Haryana, India",
  ],
  [SAVED, "DLF Phase 5, Gurugram, Haryana, India"],
  [SAVED, "DLF Phase 5, Golf Course Road, Gurugram, Haryana, India"],
  [`${SAVED}, Haryana, India`, taken],
  ["DLF Phase 5, Gurugram, Haryana", taken],
  ["DLF Phase 5, Gurugram, Haryana, India", taken],
])
  test(`"${locality}" is proven by Blinkit's header "${shown}"`, () => {
    assert.equal(header(shown, locality), "synced");
  });
for (const [locality, shown] of [
  [SAVED, "DLF Phase 5, Sector 43, Noida, Uttar Pradesh, India"],
  [SAVED, "DLF Phase 5, Sector 54, Gurugram, Haryana, India"],
  [SAVED, "Sushant Lok, Sector 43, Gurugram, Haryana, India"],
  [
    "DLF Phase 5, A Block, Gurugram",
    "DLF Phase 5, B Block, Gurugram, Haryana, India",
  ],
  [SAVED, "DLF Phase 5, Sector 43"],
  // Which part is the city isn't clear, or there is none.
  ["DLF Phase 5, Sushant Lok, Gurugram", taken],
  ["DLF Phase 5, Golf Course Road, Sector 43, Gurugram", taken],
  ["DLF Phase 5, Sector 43, Sushant Lok, Gurugram", taken],
  ["DLF Phase 5, Sector 43", taken],
  ["DLF Phase 5, Sector 43, Haryana", taken],
  // Two sectors of one city can each have a "Block B".
  ["Block B, Sector 43, Gurugram", "Block B, Gurugram, Haryana, India"],
])
  test(`"${locality}" isn't proven by Blinkit's header "${shown}"`, () => {
    assert.notEqual(header(shown, locality), "synced");
  });
test("a place saved with its sector is chosen from Blinkit's list", () => {
  const { page, pressed } = blinkit({
    shown: KAROL,
    rows: [["DLF Phase 5 Market", SECTOR], DLF],
  });
  assert.equal(look(page, "blinkit", { locality: SAVED }), "synced");
  assert.deepEqual(pressed, ["bar", taken]);
});
for (const [unclear, rest] of [
  ["NCR", "NCR, India"],
  ["Haryana", "Haryana, India"],
  ["Sushant Lok, Gurugram", "Sushant Lok, Haryana, India"],
])
  test(`a place saved as "DLF Phase 5, Sector 43, ${unclear}" gets no press on "${rest}"`, () => {
    const { page, pressed } = blinkit({
      shown: KAROL,
      rows: [["DLF Phase 5", rest]],
    });
    const locality = `DLF Phase 5, Sector 43, ${unclear}`;
    assert.equal(look(page, "blinkit", { locality }), "manual");
    assert.deepEqual(pressed, ["bar"]);
  });
test("Karol Bagh, New Delhi is proven as before, and another area of Delhi isn't", () => {
  const place = "Karol Bagh, New Delhi";
  const there = (shown) => {
    const { page } = blinkit({ shown });
    return look(page, "blinkit", {
      check: true,
      done: true,
      locality: place,
      pin: "110005",
    });
  };
  assert.equal(there(KAROL), "synced");
  assert.notEqual(there("Rohini, New Delhi, Delhi, India"), "synced");
});
