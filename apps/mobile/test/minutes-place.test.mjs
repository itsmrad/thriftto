import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { createElement, useEffect } from "react";
import { act } from "react-test-renderer";
import { locationDebugScript, locationScript } from "../capture.bundle.ts";
import { comparedText, parseHeader } from "../confirm-area.ts";
import { words } from "../place-words.ts";
import { launch, platform } from "./journey.mjs";
import { layout } from "./layout.ts";

/*
 * Flipkart Minutes as it was seen on a phone, signed in, with made-up addresses: a window with a search field and the
 * saved addresses, a map page with a card and "Confirm", and a store header without a PIN. Every control is a plain
 * div in a div: no role, no address, no tabindex.
 */
const area = { pin: "560038", locality: "Indiranagar, Bengaluru" };
const ORIGIN = "https://www.flipkart.com";
const STORE = `${ORIGIN}/flipkart-minutes-store?marketplace=HYPERLOCAL`;
const WINDOW = `${ORIGIN}/hyperlocal-preview-page?marketplace=HYPERLOCAL&originalUrl=%2Fflipkart-minutes-store`;
const MAP = `${ORIGIN}/address-map/changeShippingAddress/add`;

const at = (top, height = 30) => `box="20 ${top} 300 ${height}"`;
const bar = (place) =>
  `<a id="bar" box="0 0 400 56"><svg></svg><div box="0 0 400 56"><span box="10 4 200 20">In 8 mins</span><div box="10 28 200 20">${place}</div></div></a>`;
const store = (place) => `${bar(place)}<main box="0 60 400 700">Milk</main>`;

/** The same without any link: nothing but divs. */
const plain = (place) =>
  `<div id="bar" box="0 0 400 56"><div box="10 4 200 20">10 mins</div><div box="10 28 200 20">${place}</div></div><main id="page" box="0 60 400 700">Milk</main>`;

/** One of them is in the user's own area, so a match by area or PIN finds it. */
const SAVED = [
  "12 Sample Street, Indiranagar, Bengaluru 560038",
  "Indiranagar, Bengaluru, Karnataka 560038",
  "7 Other Road, Koramangala, Bengaluru 560034",
  "3 Made Up Lane, Jayanagar, Bengaluru 560011",
  "9 Test Avenue, Karol Bagh, New Delhi 110005",
];
const saved = (rows = SAVED) =>
  `<div id="heading" ${at(420, 20)}>Saved addresses</div><div id="add" box="330 420 60 20">Add New</div>${rows
    .map(
      (text, i) =>
        `<div ${at(450 + i * 60, 50)} id="saved${i}"><div ${at(450 + i * 60, 20)}>Home</div><div ${at(472 + i * 60, 20)}>${text}</div></div>`,
    )
    .join("")}`;
const searchWindow = (inside) =>
  `<div box="0 0 400 800"><div ${at(20)}>Select delivery address</div><div ${at(60, 40)}><input id="field" type="text" tabindex="0" placeholder="Search by area, street name, pin code" ${at(60, 40)}></div><div ${at(110)} id="gps">Use my current location</div><div id="list" box="0 150 400 260"></div><div id="own" box="0 415 400 385">${inside}</div></div>`;
const row = (i, name, rest) =>
  `<div ${at(150 + i * 50, 46)} id="row${i}"><div ${at(150 + i * 50, 20)}>${name}</div><div ${at(174 + i * 50, 20)}>${rest}</div></div>`;
const ROWS =
  row(0, "Indiranagar", "Bengaluru, Karnataka, India") +
  row(1, "Indiranagar 2nd Stage", "Bengaluru, Karnataka, India") +
  row(2, "Indiranagar", "Mysuru, Karnataka, India");
const card = (
  place = "<div box='20 600 200 20'>Indiranagar</div><div box='20 625 200 20'>Bengaluru, 560038</div>",
  more = "",
) =>
  `<div id="card" box="0 560 400 150" style="position:fixed;z-index:5;background-color:rgb(255, 255, 255)"><div box="20 570 200 20">Deliver To</div>${place}${more}<div id="change" box="300 600 80 20"><div>Change</div></div></div>`;
const CONFIRM =
  '<div id="button" box="20 720 360 50"><div id="confirm">Confirm</div></div>';
/** Map, field, card and "Confirm" stand side by side in one box, as on the phone. */
const mapPage = (inside = card(), more = "", around = "", button = CONFIRM) =>
  `<div box="0 0 400 800"><div box="0 0 400 50">Set Delivery location</div>${around}<div id="box" box="0 50 400 750"><div id="map" box="0 50 400 500"><div box="20 55 300 20">Place pin on the exact location</div></div>${more}${inside}${button}</div></div>`;

/** A page in which the app's script runs. */
function open(body, href, more = {}) {
  const page = layout(body);
  const said = [];
  const pressed = [];
  const url = new URL(href);
  page.document.addEventListener(
    "click",
    ({ target }) => pressed.push(target.closest("[id]")?.id ?? "?"),
    true,
  );
  const window = {
    ReactNativeWebView: { postMessage: (text) => said.push(text) },
    addEventListener() {},
  };
  const context = createContext({
    ...page,
    window,
    top: window,
    Event: page.document.defaultView.Event,
    HTMLInputElement: page.document.createElement("input").constructor,
    location: { href, pathname: url.pathname, origin: url.origin },
    ...more,
  });
  return { ...page, said, pressed, window, context };
}
/** The script on one page, all its waits at once. */
function look(body, href, { target, wait, locality, pin, debug } = {}) {
  let looks = 0;
  const page = open(body, href, {
    setTimeout: (fn) => {
      assert.ok(++looks <= 60);
      wait?.(looks, page);
      fn();
    },
  });
  Object.assign(page.context, {
    target: {
      provider: "flipkart-minutes",
      ...area,
      ...(locality && { locality }),
      ...(pin && { pin }),
      url: href,
      token: "t",
      check: false,
      ...target,
    },
  });
  runInContext(debug ? locationDebugScript : locationScript, page.context);
  return {
    ...page,
    notes: page.said.map((text) => text.replace("thriftto-location:t:", "")),
    state: page.said.at(-1).replace("thriftto-location:t:", ""),
  };
}
const onMap = (body, more = {}) =>
  look(body, more.href ?? MAP, {
    ...more,
    target: { picked: true, ...more.target },
  });

/** Types nothing by itself: what the made-up store does once something was typed. */
const answers = (list, own) => (_, page) => {
  const field = page.document.querySelector("#field");
  if (!field?.value || page.typed) return;
  page.typed = field.value;
  page.document.querySelector("#list").innerHTML = list;
  if (own !== undefined) page.document.querySelector("#own").innerHTML = own;
};
const inWindow = (
  list,
  { own, body = searchWindow(saved()), href = WINDOW, ...more } = {},
) => look(body, href, { wait: answers(list, own), ...more });

test("Minutes: the place is typed and the one new suggestion is pressed", () => {
  for (const [name, own] of [
    ["the saved ones stay", undefined],
    ["the saved ones go", ""],
    ["the saved ones are filtered", saved(SAVED.slice(0, 2))],
  ]) {
    const page = inWindow(ROWS, { own });
    assert.equal(page.typed, area.locality, name);
    assert.deepEqual(page.pressed, ["row0"], name);
    // The app hears of it before the page can move on.
    assert.ok(page.notes.includes("choosing"), name);
  }
  // Opened from the store's bar, the window lies over the store's page.
  assert.deepEqual(inWindow(ROWS, { href: STORE }).pressed, ["row0"]);
  // All in one line.
  for (const line of [
    `<div id="row0" ${at(150)}>Indiranagar, Bengaluru, Karnataka, India</div>`,
    `<div id="row0" ${at(150)}><b>Indiranagar</b>, Bangalore, Karnataka, India</div>`,
  ])
    assert.deepEqual(inWindow(line, { own: "" }).pressed, ["row0"], line);
});

test("Minutes: a saved address is never pressed, nor anything else of its window", () => {
  const alone = searchWindow(saved());
  // Nothing new came: the saved ones name our area and PIN, and stay untouched.
  for (const [name, list, own] of [
    ["no suggestion", "", undefined],
    ["the saved ones filtered", "", saved([SAVED[1]])],
    // The store moves the matching ones to where suggestions stand, without their heading.
    [
      "a saved one in the list",
      `<div id="moved" ${at(150, 50)}><div ${at(150, 20)}>Home</div><div ${at(172, 20)}>${SAVED[1]}</div></div>`,
      "",
    ],
    [
      "a saved one in the list, its words marked",
      `<div id="moved" ${at(150, 50)}><b>Indiranagar</b>, Bengaluru, Karnataka 560038</div>`,
      "",
    ],
    [
      "one that was not shown before, with a label",
      `<div id="moved" ${at(150, 50)}><div ${at(150, 20)}>Mum</div><div ${at(172, 20)}>Indiranagar, Bengaluru 560038</div></div>`,
      "",
    ],
    [
      "one that was not shown before, with a phone number",
      `<div id="moved" ${at(150, 50)}><div ${at(150, 20)}>Indiranagar, Bengaluru 560038</div><div ${at(172, 20)}>9000000000</div></div>`,
      "",
    ],
    [
      "one below the heading",
      "",
      saved([...SAVED, "Indiranagar, Bengaluru, India"]),
    ],
  ]) {
    const page = inWindow(list, { own, body: alone });
    assert.equal(page.typed, area.locality, name);
    assert.deepEqual(page.pressed, [], name);
    assert.equal(page.state, "manual", name);
  }
});

test("Minutes: without a visible search field a saved address is neither pressed nor read as the header", () => {
  const list = (text) =>
    `<div box="0 0 400 800"><div ${at(20)}>Select delivery address</div><div ${at(100, 20)}>Saved addresses</div><div ${at(130, 50)} id="saved0"><div ${at(130, 20)}>Home</div><div ${at(152, 20)}>${text}</div></div></div>`;
  for (const href of [WINDOW, STORE])
    for (const text of [SAVED[0], SAVED[2]]) {
      const page = look(list(text), href);
      assert.deepEqual(page.pressed, [], text);
      assert.notEqual(page.state, "synced", text);
    }
});

/** The main test place, as a list showed it on a phone: one name, many sectors and blocks, no PIN. */
const PHASE = { locality: "DLF Phase 1, Gurugram", pin: "122002" };

test("Minutes: of several rows with our area's exact name in our city the first one is pressed", () => {
  const rest = "Gurugram, Haryana, India";
  const rows = (...all) =>
    all.map(([name, place], i) => row(i, name, place)).join("");
  const same = [
    ["DLF PHASE 1", `Sector 26, ${rest}`],
    ["DLF Phase 1", `Block B, ${rest}`],
    ["DLF phase 1", rest],
  ];
  assert.deepEqual(inWindow(rows(...same), PHASE).pressed, ["row0"]);
  // Another name, city, PIN or town before it doesn't count, and isn't in the way.
  const wrong = [
    ["DLF Phase 1 Market", rest],
    ["DLF Phase 10", rest],
    ["DLF Phase 1", "Noida, Uttar Pradesh, India"],
    ["DLF Phase 1", `Manesar, ${rest}`],
    ["DLF Phase 1", `Phase 2, ${rest}`],
    ["DLF Phase 1", "Gurugram, Haryana 122009, India"],
  ];
  for (const other of wrong) {
    const name = other.join();
    assert.deepEqual(inWindow(rows(other), PHASE).pressed, [], name);
    const { pressed } = inWindow(rows(other, ...same), PHASE);
    assert.deepEqual(pressed, ["row1"], name);
  }
  // Nor does a saved one with that name.
  const own = saved(["DLF Phase 1, Sector 26, Gurugram 122002"]);
  assert.deepEqual(
    inWindow("", { ...PHASE, body: searchWindow(own) }).pressed,
    [],
  );
});

test("Minutes: an address line with blanks for commas is read from its end, and only our row is pressed", () => {
  const end = "Haryana India";
  const rows = (...all) =>
    all
      .map(([name, place], i) =>
        row(i, name, place).replace("><div", '><img alt=""><div'),
      )
      .join("");
  const ours = ["DLF Phase 1", `Sector 26 Gurgaon ${end}`];
  const list = [
    ["DLF phase 1", `Sector 28 DLF Phase 1 Sector 28 Gurgaon ${end}`],
    ["Gurgaon - Sample Road", `A Block DLF Phase 1 Gurugram ${end}`],
    ["Sample Road", `A Block DLF Phase 1 Sector 26 Gurugram ${end}`],
    ["DLF -Phase 1", `DLF Phase 1 Sector 26 Gurgaon ${end}`],
  ];
  const own = saved([
    "12 Sample Street, DLF Phase 1, Gurugram, Haryana 122002",
    "DLF Phase 1, Sector 26, Gurugram, Haryana 122002",
  ]);
  for (const more of [
    { own: "" },
    { body: searchWindow(own), own: "" },
    { body: searchWindow(own) },
  ]) {
    const pressed = (...all) =>
      inWindow(rows(...all), { ...PHASE, ...more }).pressed;
    assert.deepEqual(pressed(ours, ...list), ["row0"]);
    assert.deepEqual(pressed(...list, ours), ["row4"]);
    assert.deepEqual(pressed(...list), []);
    for (const line of [
      "Gurgaon Road Sector 62 Noida Uttar Pradesh India",
      "Sector 26 Noida Uttar Pradesh India",
      `Old Gurgaon ${end}`,
      `Manesar Gurgaon ${end}`,
      `Gurgaon Manesar ${end}`,
      "Sector 26 Gurgaon Uttar Pradesh India",
      `Sector 26 Gurgaon ${end} 122009`,
      `Flat 3 Rose Towers Sample Road Gurgaon ${end}`,
      `Mum 12 Sample Street Gurgaon ${end}`,
      `Manesar Station Road Gurgaon ${end}`,
    ]) {
      const other = ["DLF Phase 1", line];
      assert.deepEqual(pressed(other), [], line);
      // A PIN beside our row may be its own: no suggestion ever had one.
      const beside = /\d{6}/.test(line) ? [] : ["row1"];
      assert.deepEqual(pressed(other, ours), beside, line);
    }
    // A row whose address ends in "India Nepal" is not read as ours, so
    // nothing is pressed, even beside our own row.
    const nepal = ["DLF Phase 1", `Sector 26 Gurgaon ${end} Nepal`];
    assert.deepEqual(pressed(nepal), [], "India Nepal");
    assert.deepEqual(pressed(nepal, ours), [], "India Nepal");
  }
});

/** A stage of an area, as the store's rows write it: the stage is the name, the area stands in the line below. */
const STAGE = { locality: "Indiranagar 1st Stage, Bengaluru" };
const END = "Bengaluru Karnataka India";
const OTHERS = [
  ["1st Stage", `Sample Stage 1 Indiranagar ${END}`],
  ["Indiranagar", `9 Test Cross Road Sample Stage 1 Indiranagar ${END}`],
  ["Made Up Road", `Sample 2nd Stage 1st Stage Indiranagar ${END}`],
  ["HAL Made Up Road", `Sample I Stage 1st Stage Indiranagar ${END}`],
];

test("Minutes: a stage as the row's name counts only with exactly our area and city below it", () => {
  const pressed = (...all) =>
    inWindow(all.map(([name, line], i) => row(i, name, line)).join(""), {
      ...STAGE,
      own: "",
    }).pressed;
  const ours = ["Stage 1", `Indiranagar ${END}`];
  assert.deepEqual(pressed(OTHERS[0], ours, ...OTHERS.slice(1)), ["row1"]);
  assert.deepEqual(pressed(["1st Stage", ours[1]]), ["row0"]);
  assert.deepEqual(
    pressed(["Stage 1", "Indiranagar, Bangalore, Karnataka, India"]),
    ["row0"],
  );
  assert.deepEqual(pressed(...OTHERS), []);
  for (const other of [
    ["2nd Stage", ours[1]],
    ["Stage 2", ours[1]],
    ["Stage 11", ours[1]],
    ["Stage 1 Market", ours[1]],
    ["HAL 1st Stage", ours[1]],
    ["Indiranagar 2nd Stage", END],
    ["1st Stage", `Koramangala ${END}`],
    ["1st Stage", `New Indiranagar ${END}`],
    ["1st Stage", `Indiranagar 2nd Stage ${END}`],
    ["1st Stage", END],
    ["1st Stage", "Indiranagar Mysuru Karnataka India"],
    ["1st Stage", "Indiranagar Bengaluru Uttar Pradesh India"],
    ["1st Stage", "Indiranagar Bengaluru Karnataka"],
    ["1st Stage", `Indiranagar ${END} 560008`],
    ["1st Stage", "Indiranagar, Koramangala, Bengaluru, Karnataka, India"],
    ["Home", `Stage 1 Indiranagar ${END}`],
  ])
    assert.deepEqual(pressed(other), [], other.join());
  // Two that fit are two places until the user says which.
  assert.deepEqual(pressed(ours, ["1st Stage", ours[1]]), []);
  assert.deepEqual(pressed(ours, ["Indiranagar 1st Stage", END]), []);
  // One that stood there before we typed is the user's own.
  const own = `<div ${at(420, 20)}>Saved addresses</div>${row(7, ...ours)}`;
  assert.deepEqual(
    inWindow(row(0, ...ours), { ...STAGE, body: searchWindow(own) }).pressed,
    [],
  );
});

test("Minutes: a stage on the map card or in the header proves nothing without our area and city", () => {
  const lines = (...all) =>
    all
      .map((text, i) => `<div box="20 ${600 + i * 25} 200 20">${text}</div>`)
      .join("");
  const header = (place) =>
    look(store(place), STORE, {
      ...STAGE,
      target: { confirmed: true, check: true, waits: true },
    }).state;
  const confirms = (...all) =>
    onMap(mapPage(card(lines(...all))), STAGE).pressed;
  assert.deepEqual(confirms("Stage 1", "Indiranagar, Bengaluru, 560038"), [
    "confirm",
  ]);
  for (const place of [
    "Indiranagar 1st Stage, Bengaluru",
    "Stage 1, Indiranagar, Bengaluru",
    "1st Stage, Indiranagar, Bangalore, Karnataka",
  ])
    assert.equal(header(place), "synced", place);
  for (const place of [
    "Stage 1, Bengaluru",
    "Stage 1",
    "Stage 2, Indiranagar, Bengaluru",
    "Stage 1, Koramangala, Bengaluru",
    "Stage 1, Indiranagar, Mysuru",
    "Stage 1, Indiranagar",
    "Stage 1, Indiranagar, Bengaluru 560008",
    "Indiranagar, Bengaluru",
  ]) {
    assert.equal(header(place), "manual", place);
    const [name, ...rest] = place.split(", ");
    const below = [...rest, "560038"].join(", ");
    assert.deepEqual(confirms(name, below), [], place);
  }
});

/** The map page as it was seen on a phone: the store's own search field outside the map, a title that isn't our area, one long line. */
const SEARCH =
  '<input id="search" placeholder="Search by area, name, street." box="20 60 360 40">';
const SHOP = "Bangalore Horticulture Fruits And Vegetables";
/** The card in the shape it was read by hand, with a made-up street. */
const READ = {
  title: "Binnamangala",
  line: "9th Main Road, Stage 1, Indiranagar, Bengaluru, Karnataka, 560038",
  more: "<div>1.2 kms away from your current location</div>",
};
const LINE = `5th Main Road, Indira Nagar 1st Stage, Indiranagar, Stage 1, ${SHOP}, Bengaluru, Karnataka, 560038`;
const AWAY = "You are 1.2 km away from this location";
/** The same on an Android phone: the number is an element of its own in the line. */
const TWO = "<div><span>116 m</span> away from your current location</div>";
const seenMap = ({
  field = SEARCH,
  title = "Binnamangala",
  line = LINE,
  more = "",
} = {}) =>
  mapPage(
    card(
      `<div box="20 595 200 20">${title}</div><div box="20 620 360 40">${line}</div>`,
      more,
    ),
    `<div class="gm-style" box="0 110 400 440">Terms</div>${field}<div id="gps" box="20 520 300 30">Use my current location</div>`,
  );

test('Minutes: "Confirm" is pressed on the map page as it was seen, for our stage only', () => {
  const pressed = (page, more) =>
    onMap(seenMap(page), { ...STAGE, ...more }).pressed;
  assert.deepEqual(pressed(), ["confirm"]);
  assert.deepEqual(pressed(READ), ["confirm"]);
  // Whether the card lies over the page wasn't read.
  assert.deepEqual(
    onMap(seenMap(READ).replace("position:fixed;", ""), STAGE).pressed,
    ["confirm"],
  );
  assert.deepEqual(pressed({ more: `<div>${AWAY}</div>` }), ["confirm"]);
  for (const line of [
    "5th Main Road, Indiranagar 1st Stage, Bengaluru, Karnataka, 560038",
    "Stage 1, Indira Nagar, Bangalore 560038, India",
  ])
    assert.deepEqual(pressed({ line }), ["confirm"], line);
  const swap = (from, to) => ({ line: LINE.replace(from, to) });
  for (const [name, page] of [
    ["stage 2", { line: LINE.replace("1st", "2nd").replace("e 1", "e 2") }],
    ["one of both is stage 2", swap("1st", "2nd")],
    ["the other of both is stage 2", swap("Stage 1", "Stage 2")],
    ["stage 11", swap("Stage 1", "Stage 11")],
    ["a stage in Roman numbers", swap(SHOP, "II Stage")],
    ["the stage of another area", swap("Indira Nagar 1st", "HAL 1st")],
    [
      "no stage",
      swap("Indira Nagar 1st Stage, Indiranagar, Stage 1", "Indiranagar"),
    ],
    ["no area", swap("Indira Nagar 1st Stage, Indiranagar, ", "")],
    [
      "the stage away from our area",
      swap(
        "Indira Nagar 1st Stage, Indiranagar, Stage 1",
        `Stage 1, ${SHOP}, Indiranagar`,
      ),
    ],
    ["a sector", swap(SHOP, "Sector 5")],
    ["a block", swap(SHOP, "Block B")],
    ["a phase", swap(SHOP, "2nd Phase")],
    [
      "a street in another stage",
      swap("5th Main Road", "Indiranagar 2nd Stage Main Road"),
    ],
    ["a second area", swap(SHOP, "Domlur")],
    ["a longer second area", swap(SHOP, "Sir C V Raman Nagar")],
    ["a second area in front", swap("5th Main Road", "Domlur")],
    ["a flat", swap("5th Main Road", "Flat 3")],
    ["a name cut off", swap(SHOP, `${SHOP}…`)],
    ["another city", swap("Bengaluru", "Mysuru")],
    ["no city", swap("Bengaluru, ", "")],
    ["a second city", swap("Bengaluru", "Bengaluru, Mysuru")],
    ["another state", swap("Karnataka", "Kerala")],
    ["another PIN", swap("560038", "560008")],
    ["no PIN", swap(", 560038", "")],
    ["a second PIN", swap("5th Main Road", "560008")],
    ["our PIN twice", { more: "<div>560038</div>" }],
    [
      "a second address",
      { more: "<div>7 Other Road, Koramangala, Bengaluru</div>" },
    ],
    [
      "a second address with the names of ours",
      {
        title: "Indiranagar",
        more: "<div>7 Other Road, Indiranagar, Bengaluru</div>",
      },
    ],
    ["another name beside the title", { more: "<div>Domlur</div>" }],
    ["a title with a city", { title: "Domlur, Bengaluru" }],
    ["a state as the title", { title: "Kerala" }],
    [
      "a distance line with a name in it",
      { more: "<div>You are 1.2 km away from Domlur</div>" },
    ],
    ...["Stage2", "2ndStage", "2nd Stg", "Stg 2", "StageII"].flatMap((unit) => [
      [`${unit} in a street`, swap("5th", `HAL ${unit}`)],
      [`${unit} as a part`, swap(SHOP, unit)],
      [`${unit} in the title`, { title: `Indiranagar ${unit}` }],
    ]),
    ["a title in another stage", { title: "Indiranagar 2nd Stage" }],
    ["a saved address", { title: "Home" }],
    ["a label on the address", swap("5th", "Work, 5th")],
    ["a price", { more: "<div>₹25</div>" }],
    ["a sign-in", { more: "<div>Login</div>" }],
  ])
    assert.deepEqual(pressed(page), [], name);
  // The user chose the same names in another state.
  assert.deepEqual(pressed({}, { locality: `${STAGE.locality}, Kerala` }), []);
});

test('Minutes: only the card that "Confirm" belongs to proves the place, no box around it', () => {
  const ours = `<div box="20 300 360 40">${LINE}</div>`;
  const line = (text) => `<div box="20 600 200 20">${text}</div>`;
  for (const [name, inside] of [
    ["another place without a PIN", line("Domlur") + line("Domlur, Bengaluru")],
    ["only another name", line("Domlur")],
    ["nothing yet", ""],
  ])
    for (const [where, more] of [
      ["with the field and the map", SEARCH + ours],
      ["alone", ours],
    ]) {
      const full = mapPage(card(inside), more);
      // The same before the card has its heading, with the field or the map in the box around it.
      const bare = full.replace("Deliver To", "");
      const head = bare.replace(ours, `${ours}<div>Deliver To</div>`);
      for (const body of [full, bare, ...(more === ours ? [] : [head])]) {
        const { pressed } = onMap(`<div>${body}</div>`, STAGE);
        assert.deepEqual(pressed, [], `${name}, ${where}`);
      }
    }
});

test('Minutes: anything else beside the card in the box of "Confirm" keeps it for the user', () => {
  const page = seenMap(READ);
  const beside = (more) => page.replace(CONFIRM, `${more}${CONFIRM}`);
  assert.deepEqual(onMap(page, STAGE).pressed, ["confirm"]);
  const second = card(
    "<div>Domlur</div><div>7 Other Road, Domlur, Bengaluru</div>",
  ).replace('id="card"', 'id="second"');
  for (const [name, body] of [
    ["a name", beside("<div>Domlur</div>")],
    ["our own area once more", beside("<div>Indiranagar</div>")],
    [
      "a second address",
      beside("<div>7 Other Road, Koramangala, Bengaluru</div>"),
    ],
    ["our PIN", beside("<div>560038</div>")],
    ["another PIN", beside("<div>560071</div>")],
    ["any words", beside("<div>Near the lake</div>")],
    ["a second card", beside(second)],
    [
      "a second card before it",
      page.replace('<div id="card"', `${second}<div id="card"`),
    ],
    ["a second heading", beside("<div>Deliver To</div>")],
    [
      "a second heading on the card",
      page.replace("Deliver To", "Deliver To</div><div>Deliver To"),
    ],
    ["our card twice", beside(card(`<div>${READ.line}</div>`))],
    [
      "a card without the address, which stands beside it",
      seenMap({ ...READ, line: "Domlur, Bengaluru" }).replace(
        CONFIRM,
        `<div>${READ.line}</div>${CONFIRM}`,
      ),
    ],
    ["an empty card", mapPage(card(""), `${SEARCH}<div>${READ.line}</div>`)],
    ["the field on the card", seenMap({ ...READ, field: "", more: SEARCH })],
  ])
    assert.deepEqual(onMap(body, STAGE).pressed, [], name);
});

test("Minutes: the bubble on the map may repeat the card's own title, and no other name", () => {
  // The map page as it was read on an Android phone: the bubble stands beside Google's map, which hides an empty frame.
  const page = seenMap({ ...READ, more: TWO });
  const map = '<div class="gm-style" box="0 110 400 440">Terms</div>';
  assert.ok(page.includes(map));
  const bubble = (...texts) =>
    page.replace(
      map,
      `<div box="0 110 360 149">${map.replace("Terms", 'Terms<div aria-hidden="true"><iframe box="0 110 360 149"></iframe></div>')}<div box="130 135 100 28">${texts.map((text) => `<div box="139 140 82 18">${text}</div>`).join("")}</div></div>`,
    );
  assert.deepEqual(onMap(bubble(READ.title), STAGE).pressed, ["confirm"]);
  for (const texts of [
    ["Domlur"],
    ["Indiranagar"],
    ["Binnamangala 2nd Stage"],
    ["Binnamangala, Domlur"],
    ["Binnamangala", "Binnamangala"],
    ["Binnamangala", "Domlur"],
    ["We don't deliver here"],
  ])
    assert.deepEqual(onMap(bubble(...texts), STAGE).pressed, [], texts.join());
  // The title twice proves nothing: the address line still has to be ours.
  const wrong = bubble(READ.title);
  for (const [from, to] of [
    ["Stage 1", "Stage 2"],
    ["560038", "560008"],
    ["Bengaluru", "Mysuru"],
  ])
    assert.deepEqual(onMap(wrong.replace(from, to), STAGE).pressed, [], to);
});

test('Minutes: a high card beside "Confirm" is no layer that hides it', () => {
  const high = seenMap(READ).replace(
    'box="0 560 400 150"',
    'box="0 400 400 300"',
  );
  assert.match(high, /box="0 400 400 300"/);
  assert.deepEqual(onMap(high, STAGE).pressed, ["confirm"]);
});

test("Minutes: an area without a stage is confirmed on the card with its distance, too, and another unit in any spelling refuses", () => {
  const pressed = (title, line, more = READ.more, where) =>
    onMap(seenMap({ title, line, more }), where).pressed;
  const rest = "Bengaluru, Karnataka, 560038";
  for (const line of [`Indiranagar, ${rest}`, rest, `9th Main Road, ${rest}`])
    for (const more of [READ.more, `<div>${AWAY}</div>`, TWO, ""])
      assert.deepEqual(pressed("Indiranagar", line, more), ["confirm"], line);
  const PHASE_1 = { locality: "DLF Phase 1, Gurugram", pin: "122002" };
  assert.deepEqual(
    pressed(
      "DLF Phase 1",
      "Sector 26, Gurugram, Haryana, 122002",
      READ.more,
      PHASE_1,
    ),
    ["confirm"],
  );
  for (const [title, line, more, where] of [
    // The distance says so, and nothing else may.
    ["Indiranagar", rest, "<div>1.2 kms away from Domlur</div>"],
    ["Indiranagar", rest, "<div>12</div>"],
    // Its second text only as it was seen, and only right behind the distance.
    ["Indiranagar", rest, "<div>away from your current location</div>"],
    ["Indiranagar", rest, TWO.replace("your current", "this")],
    ["Indiranagar", rest, TWO.replace("your current location", "Domlur")],
    ["Indiranagar", rest, TWO.replace("116 m", "116")],
    ["Indiranagar", rest, TWO.replace("</span>", "</span><b>Domlur</b>")],
    ["Domlur", rest, TWO],
    ["Indiranagar", rest, "<div>560071</div>"],
    ["Indiranagar", rest, "<div>Domlur</div>"],
    ["Domlur", rest],
    // Another unit inside a street's name.
    ["Indiranagar 1st Stage", `HAL Stage2 Main Road, ${rest}`, "", STAGE],
    [
      "Indiranagar 1st Stage",
      `HAL Stage2 Main Road, ${rest}`,
      READ.more,
      STAGE,
    ],
    ["Indiranagar 1st Stage", `HAL 2nd Stg Main Road, ${rest}`, "", STAGE],
    ["Indiranagar", `HAL Stage2 Main Road, ${rest}`],
    ["Indiranagar", `2ndStage Cross, ${rest}`],
    ["DLF Phase 1", "Phase2 Main Road, Gurugram, Haryana, 122002", "", PHASE_1],
  ])
    assert.deepEqual(
      pressed(title, line, more, where),
      [],
      `${title} ${line} ${more}`,
    );
});

test("Minutes: beside the map only its own search field is let through, and only one", () => {
  const input = (more) => `<input ${more} box="20 60 360 40">`;
  const own = 'placeholder="Search by area, name, street."';
  for (const [name, field] of [
    ["a phone number", input('placeholder="Phone number"')],
    ["a flat", input('placeholder="Flat, house no."')],
    ["a PIN", input('placeholder="Search by pin code"')],
    [
      "the window's field",
      input('placeholder="Search by area, street name, pin code"'),
    ],
    ["no hint", input("")],
    ["a phone type", input(`type="tel" ${own}`)],
    ["a role", input(`role="textbox" ${own}`)],
    ["another tag", `<textarea ${own} box="20 60 360 40"></textarea>`],
    ["a phone label", input(`aria-label="Phone" ${own}`)],
    ...["phone", "tel", "fullName", "address-line1", "flat"].map((name) => [
      `the name ${name}`,
      input(`name="${name}" ${own}`),
    ]),
    ...["tel-national", "name", "street-address"].map((fill) => [
      `filled in with ${fill}`,
      input(`autocomplete="${fill}" ${own}`),
    ]),
    ["a form", `<form>${SEARCH}</form>`],
    ["two of them", SEARCH + SEARCH],
    ["an address form", SEARCH + input('placeholder="House number"')],
    ["a tick box", `${SEARCH}<input type="checkbox">`],
    ["a text in it", input(`value="Domlur" ${own}`)],
  ])
    assert.deepEqual(onMap(seenMap({ field }), STAGE).pressed, [], name);
  // A name of another kind is no reason.
  const named = input(`name="search" autocomplete="off" ${own}`);
  assert.deepEqual(onMap(seenMap({ field: named }), STAGE).pressed, [
    "confirm",
  ]);
  // The window's field still stands there for a moment.
  const old = `<div id="old">${input('placeholder="Search by area, street name, pin code"')}</div>`;
  const late = onMap(seenMap({ field: SEARCH + old }), {
    ...STAGE,
    wait: (n, { document }) => {
      if (n === 4) document.querySelector("#old").remove();
    },
  });
  assert.deepEqual(late.pressed, ["confirm"]);
});

test("Minutes: the long line of the map page in the store's header is not read as our place", () => {
  for (const place of [LINE, LINE.replace(", 560038", "")])
    for (const header of [store, plain]) {
      const read = (done) =>
        look(header(place), STORE, {
          ...STAGE,
          target: { confirmed: true, check: true, waits: true, done },
        });
      assert.equal(read(false).state, "manual", place);
      assert.deepEqual(read(false).pressed, [], place);
      // "Done" ends it, unconfirmed.
      assert.equal(read(true).state, "unknown", place);
      assert.deepEqual(read(true).pressed, [], place);
    }
  // With another PIN it is another place, also after "Done".
  const other = store(`Deliver to ${LINE.replace("560038", "560008")}`);
  const target = { confirmed: true, check: true, waits: true, done: true };
  assert.equal(look(other, STORE, { ...STAGE, target }).state, "manual");
});

test('Minutes: words beside a row stay its own, also when they end in "India"', () => {
  for (const said of [
    "Mum works at Bank of India",
    "Pay on delivery across India",
    "Your order is saved for India",
  ]) {
    const list = `<div id="moved" ${at(150, 50)}><div ${at(150, 20)}>DLF Phase 1, Gurugram 122002</div><div ${at(172, 20)}>${said}</div></div>`;
    assert.deepEqual(inWindow(list, { ...PHASE, own: "" }).pressed, [], said);
  }
});

test('Minutes: a note that ends in a state and "India" is no suggestion, and the saved address beside it stays', () => {
  const line = (top, text) => `<div ${at(top, 20)}>${text}</div>`;
  const address = line(150, "DLF Phase 1, Gurugram 122002");
  for (const said of [
    "Mum lives in Haryana India",
    "Mum's flat Haryana India",
    "Mum lives in Gurgaon Haryana India",
    "Mum lives in Haryana, India",
    "Mum, India",
  ])
    for (const [name, inside] of [
      ["a line of its own", address + line(172, said)],
      ["in a box", `${address}<div ${at(172, 20)}>${line(172, said)}</div>`],
      [
        "with a label",
        `${address}<div ${at(172, 44)}>${line(172, "Note")}${line(194, said)}</div>`,
      ],
      [
        "beside an address that ends like a suggestion",
        `<div ${at(150, 44)}>${line(150, "DLF Phase 1")}${line(172, "Sector 26 Gurgaon Haryana India")}</div>${line(196, said)}`,
      ],
    ]) {
      const list = `<div id="moved" ${at(150, 70)}>${inside}</div>`;
      const { pressed } = inWindow(list, { ...PHASE, own: "" });
      assert.deepEqual(pressed, [], `${said}, ${name}`);
    }
});

test("Minutes: a note with a marked word is no suggestion either", () => {
  const ours = row(0, "DLF Phase 1", "Sector 26 Gurgaon Haryana India");
  for (const said of ["Haryana India", "Haryana, India"]) {
    const note = `<div ${at(200, 20)}>Mum lives in <b ${at(200, 20)}>${said}</b></div>`;
    const { pressed } = inWindow(ours + note, { ...PHASE, own: "" });
    assert.deepEqual(pressed, [], said);
  }
});

test('Minutes: a row without "India", and ours beside one line alone, are the user\'s', () => {
  const ours = row(0, "DLF Phase 1", "Sector 26 Gurgaon Haryana India");
  for (const [name, list] of [
    [
      "no India",
      row(0, "DLF Phase 1", "Gurugram, Haryana") +
        row(1, "Sample Road", "Noida, Uttar Pradesh, India"),
    ],
    [
      "one line",
      `${ours}<div ${at(200, 20)}>Sample Road, Noida, Uttar Pradesh, India</div>`,
    ],
  ])
    assert.deepEqual(inWindow(list, { ...PHASE, own: "" }).pressed, [], name);
});

test("Minutes: our own row is still pressed beside a suggestion without commas", () => {
  for (const other of [
    "Sector 26 Gurgaon Haryana India",
    "Sector 62 Noida Uttar Pradesh India",
  ]) {
    const list =
      row(0, "DLF Phase 1", "Sector 26 Gurgaon Haryana India") +
      row(1, "Sample Road", other);
    const { pressed } = inWindow(list, { ...PHASE, own: "" });
    assert.deepEqual(pressed, ["row0"], other);
  }
});

test("Minutes: a suggestion of another place is the user's", () => {
  const one = (name, rest) => row(0, name, rest);
  for (const [name, list] of [
    ["another city", one("Indiranagar", "Mysuru, Karnataka, India")],
    ["a longer name", one("Indiranagar 2nd Stage", "Bengaluru, Karnataka")],
    ["no city", one("Indiranagar", "Karnataka, India")],
    ["another PIN", one("Indiranagar", "Bengaluru, Karnataka 560001, India")],
    ["a longer number", one("Indiranagar", "Bengaluru 5600381")],
    ["another area between", one("Indiranagar", "Domlur, Bengaluru, India")],
    ["words that agree", one("Indiranagar", "Bengaluru, I accept the terms")],
  ]) {
    const page = inWindow(list);
    assert.deepEqual(page.pressed, [], name);
    assert.equal(page.state, "manual", name);
  }
  // Typed without a city, nothing says which place is meant.
  const page = inWindow(ROWS, { locality: "Indiranagar" });
  assert.equal(page.typed, undefined);
  assert.deepEqual(page.pressed, []);
  // One sector is not another.
  const sector = (rest) =>
    inWindow(row(0, "DLF Phase 5", rest), {
      locality: "DLF Phase 5, Sector 43, Gurugram",
      pin: "122009",
    }).pressed;
  assert.deepEqual(sector("Sector 43, Gurugram, Haryana, India"), ["row0"]);
  assert.deepEqual(sector("Sector 54, Gurugram, Haryana, India"), []);
});

test("Minutes: for a guest, or after the user's own touch, nothing is typed or pressed", () => {
  const guest = searchWindow(
    `<div ${at(420)} id="login">Login to see saved addresses</div>`,
  );
  const both = searchWindow(
    `${saved([])}<div ${at(460)} id="login">Login to see saved addresses</div>`,
  );
  const unknown = searchWindow("");
  for (const [name, body, more] of [
    ["a guest", guest],
    ["a guest with the heading", both],
    ["nobody known", unknown],
    ["the user picks", searchWindow(saved()), { target: { byHand: true } }],
    ["Done", searchWindow(saved()), { target: { check: true } }],
  ]) {
    const page = inWindow(ROWS, { body, ...more });
    assert.equal(page.typed, undefined, name);
    assert.deepEqual(page.pressed, [], name);
    assert.equal(page.state, "manual", name);
  }
  const touched = look(searchWindow(saved()), WINDOW, {
    wait: (n, page) => {
      answers(ROWS)(n, page);
      if (page.typed)
        page.document.dispatchEvent(
          new page.context.Event("pointerdown", { bubbles: true }),
        );
    },
  });
  assert.deepEqual(touched.pressed, []);
  assert.ok(touched.notes.includes("yours"));
});

test('Minutes: "Confirm" is pressed once, on a card with our area, city and PIN', () => {
  for (const place of [
    undefined,
    "<div>Indiranagar</div><div>Bengaluru</div><div>560038</div>",
    "<div>Indiranagar, Bangalore, Karnataka 560038, India</div>",
    "<div>Indiranagar</div><div>Indiranagar, Bengaluru, Karnataka - 560038</div>",
  ]) {
    const page = onMap(mapPage(card(place)));
    assert.deepEqual(page.pressed, ["confirm"], place);
    assert.equal(page.notes.filter((n) => n === "confirming").length, 1);
    // The page stays: that is no proof, and there is no second press.
    assert.equal(page.state, "manual", place);
  }
  // A map's own small print asks the user nothing.
  const small = '<div class="gm-style" box="0 50 400 500">Terms</div>';
  assert.deepEqual(onMap(mapPage(card(), small)).pressed, ["confirm"]);
  // The card comes late, and first shows where the phone was before.
  const late = onMap(
    mapPage(card("<div>Koramangala, Bengaluru 560034</div>")),
    {
      wait: (n, page) => {
        if (n === 6) page.document.querySelector("#card").outerHTML = card();
      },
    },
  );
  assert.deepEqual(late.pressed, ["confirm"]);
});

test('Minutes: a "Confirm" that the store takes away after a second is not pressed, nor what comes instead', () => {
  const sorry = `<div id="card" box="0 560 400 240"><div box="20 570 300 40">We're not here yet</div><div box="20 610 300 40">We currently do not deliver at this location. We'll be there soon</div><div id="gps" box="20 660 300 30">Use current location</div><div id="search" box="20 700 300 30">Search another location</div></div>`;
  const page = onMap(mapPage(), {
    wait: (n, page) => {
      // Looks are 300 ms apart.
      if (n !== 4) return;
      page.document.querySelector("#button").remove();
      page.document.querySelector("#card").outerHTML = sorry;
    },
  });
  assert.deepEqual(page.pressed, []);
  assert.equal(page.state, "manual");
  // Nor while both stand there.
  assert.deepEqual(onMap(mapPage(card(), sorry)).pressed, []);
  for (const said of [
    "We don't deliver here",
    "Minutes doesn’t deliver to this location",
    "We are not delivering here yet",
    "This location is not serviceable",
    "This location is unserviceable",
    "Delivery is not available here",
    "Coming soon to your area",
  ])
    assert.deepEqual(
      onMap(mapPage(card(), `<div box="0 60 300 20">${said}</div>`)).pressed,
      [],
      said,
    );
  // Words that only sound like it.
  const current = `<div box="0 60 300 20">Current delivery location</div>`;
  assert.deepEqual(onMap(mapPage(card(), "", current)).pressed, ["confirm"]);
});

test('Minutes: a card that shows anything else keeps "Confirm" for the user', () => {
  const lines = (...parts) => parts.map((p) => `<div>${p}</div>`).join("");
  for (const [name, place] of [
    ["another area", lines("Koramangala", "Bengaluru 560038")],
    ["a longer name", lines("Indiranagar 2nd Stage", "Bengaluru 560038")],
    ["another city", lines("Indiranagar", "Mysuru 560038")],
    ["no city", lines("Indiranagar", "560038")],
    ["no area", lines("Bengaluru 560038")],
    ["no PIN", lines("Indiranagar", "Bengaluru")],
    ["another PIN", lines("Indiranagar", "Bengaluru 560001")],
    ["a longer number", lines("Indiranagar", "Bengaluru 5600381")],
    ["two PINs", lines("Indiranagar", "Bengaluru 560038", "560001")],
    ["a place beside it", lines("Indiranagar, Domlur", "Bengaluru 560038")],
    ["a name cut off", lines("Indiranagar…", "Bengaluru 560038")],
    ["a saved address", lines("Home", "Indiranagar", "Bengaluru 560038")],
  ]) {
    const page = onMap(mapPage(card(place)));
    assert.deepEqual(page.pressed, [], name);
    assert.equal(page.state, "manual", name);
  }
  // The shared rule for sectors holds here, too.
  const sector = (shown) =>
    onMap(mapPage(card(lines("DLF Phase 5", shown, "Gurugram 122009"))), {
      locality: "DLF Phase 5, Sector 43, Gurugram",
      pin: "122009",
    }).pressed;
  assert.deepEqual(sector("Sector 43"), ["confirm"]);
  assert.deepEqual(sector("Sector 54"), []);
  // Typed without its sector, the store's own one beside our PIN is no other place.
  assert.deepEqual(
    onMap(mapPage(card(lines("DLF Phase 1", "Sector 26, Gurugram 122002"))), {
      locality: "DLF Phase 1, Gurugram",
      pin: "122002",
    }).pressed,
    ["confirm"],
  );
});

test('Minutes: whatever the page asks for beside the place keeps "Confirm" for the user', () => {
  const say = (text) => `<div box="0 60 400 30">${text}</div>`;
  const asked = [
    "By confirming you agree to the terms",
    "Terms and conditions",
    "Privacy policy",
    "Get notifications",
    "Send updates on WhatsApp",
    "Your order comes here",
    "Orders",
    "Pay on delivery",
    "Buy now",
    "Save this address",
    "Saved",
    "Login",
    "₹25",
    "Deliver to 560001",
    '<input type="text" placeholder="Flat">',
    '<input type="checkbox">',
    '<div role="checkbox"></div>',
    "<textarea></textarea>",
    "<select></select>",
    '<div contenteditable="true"></div>',
    '<iframe src="https://example.com/"></iframe>',
  ];
  for (const text of asked)
    for (const [where, body] of [
      ["page", mapPage(card(), say(text))],
      ["card", mapPage(card(undefined, say(text)))],
    ]) {
      const page = onMap(body);
      assert.deepEqual(page.pressed, [], `${text} on the ${where}`);
      assert.equal(page.state, "manual", `${text} on the ${where}`);
    }
  // The words of our own place are none of these.
  assert.deepEqual(
    onMap(mapPage(card("<div>Order Nagar</div><div>Bengaluru 560038</div>")), {
      locality: "Order Nagar, Bengaluru",
    }).pressed,
    ["confirm"],
  );
});

test('Minutes: "Confirm" is known by its exact word and stands there once', () => {
  const swap = (button) =>
    mapPage(
      card(),
      "",
      "",
      CONFIRM.replace('<div id="confirm">Confirm</div>', button),
    );
  for (const button of [
    '<div id="confirm">Confirm location</div>',
    '<div id="confirm">Confirm order</div>',
    '<div id="confirm" aria-label="Confirm order">Confirm</div>',
    '<div id="confirm">Confirmed</div>',
    '<div id="confirm">Continue</div>',
    '<div id="confirm" aria-disabled="true">Confirm</div>',
    '<div id="confirm" box="20 720 100 50">Confirm</div><div id="two" box="200 720 100 50">Confirm</div>',
    '<a id="confirm" href="https://example.com/">Confirm</a>',
    '<form><button id="confirm">Confirm</button></form>',
  ]) {
    const page = onMap(swap(button));
    assert.deepEqual(page.pressed, [], button);
    assert.equal(page.state, "manual", button);
  }
});

test('Minutes: "Confirm" is pressed on that one address only, and only after our own row', () => {
  for (const href of [
    `${ORIGIN}/address-map/changeShippingAddress`,
    `${ORIGIN}/address-map/changeShippingAddress/add/more`,
    `${ORIGIN}/address-map/changeShippingAddress/edit`,
    `${ORIGIN}/checkout/address-map/changeShippingAddress/add`,
    "https://m.flipkart.com/address-map/changeShippingAddress/add",
    "https://www.flipkart.com.example.com/address-map/changeShippingAddress/add",
    "http://www.flipkart.com/address-map/changeShippingAddress/add",
    WINDOW,
    STORE,
  ])
    assert.deepEqual(onMap(mapPage(), { href }).pressed, [], href);
  assert.deepEqual(onMap(mapPage(), { href: `${MAP}?a=1` }).pressed, [
    "confirm",
  ]);
  // The user came here by hand, or from an old page.
  for (const target of [{ picked: false }, { check: true }]) {
    const page = onMap(mapPage(), { target });
    assert.deepEqual(page.pressed, []);
    assert.equal(page.state, "manual");
  }
});

test('Minutes: a sheet over the map page keeps "Confirm" for the user', () => {
  const sheet = (style, inside, box = "0 200 400 600") =>
    `<div id="sheet" box="${box}" style="position:fixed;z-index:20;${style}">${inside}</div>`;
  const white = "background-color:rgb(255, 255, 255)";
  for (const [name, over] of [
    ["one with words", sheet(white, "Try our new shop")],
    [
      "one that lets taps through",
      sheet(
        "background-color:rgba(0, 0, 0, 0.6);pointer-events:none",
        "",
        "0 0 400 800",
      ),
    ],
    [
      "a marked one",
      `<div role="dialog" box="0 100 400 700" style="position:fixed;z-index:20;${white}">Hello</div>`,
    ],
    [
      "one that leaves the button free",
      sheet(white, "Try our new shop", "0 100 400 600"),
    ],
  ]) {
    const page = onMap(mapPage() + over);
    assert.deepEqual(page.pressed, [], name);
    assert.equal(page.state, "manual", name);
  }
});

test("Minutes: only the store's own header with area and city proves the place after Confirm", () => {
  const after = (body, wait) =>
    look(body, STORE, {
      target: { confirmed: true, check: true, waits: true, byHand: true },
      wait,
    });
  for (const header of [store, plain]) {
    for (const place of [
      "Indiranagar, Bengaluru",
      "Indiranagar, Bangalore",
      "Indiranagar, Bengaluru 560038",
    ]) {
      assert.equal(after(header(place)).state, "synced", place);
      // Read again later, as after a restart.
      const again = look(header(place), STORE, { target: { check: true } });
      assert.equal(again.state, "synced", place);
    }
    for (const [name, place] of [
      ["another area", "Koramangala, Bengaluru"],
      ["a longer name", "Indiranagar 2nd Stage, Bengaluru"],
      ["no city", "Indiranagar"],
      ["our PIN without the city", "Indiranagar 560038"],
      ["another PIN", "Indiranagar, Bengaluru 560001"],
      ["another city", "Indiranagar, Mysuru"],
    ]) {
      const page = after(header(place));
      assert.equal(page.state, "manual", name);
      assert.deepEqual(page.pressed, [], name);
    }
  }
  assert.equal(after("<main>Milk</main>").state, "manual");
  // An area that ends in a number, typed as the app knows it.
  for (const header of [store, plain])
    for (const [place, state] of [
      ["DLF Phase 1, Gurugram", "synced"],
      // A sector or a street between them takes nothing away.
      ["DLF Phase 1, Sector 26, Gurugram", "synced"],
      ["DLF Phase 1, Sector 26, Gurugram, Haryana 122002", "synced"],
      ["DLF Phase 1, Block B, Gurugram", "synced"],
      ["DLF Phase 1 Market, Sector 26, Gurugram", "manual"],
      ["DLF Phase 1, Sector 26, Noida", "manual"],
      ["DLF Phase 1, Noida, Gurugram", "manual"],
      ["DLF Phase 1, Sector 26, Gurugram, Noida", "manual"],
      ["DLF Phase 1, Manesar, Gurugram", "manual"],
      ["DLF Phase 1, Phase 2, Gurugram", "manual"],
      ["DLF Phase 1, Sector 26, Gurugram 122009", "manual"],
      ["Sector 26, Gurugram", "manual"],
      ["Home", "manual"],
      ["DLF Phase 2, Gurugram", "manual"],
      ["DLF Phase 10, Gurugram", "manual"],
    ])
      assert.equal(
        look(header(place), STORE, {
          ...PHASE,
          target: { confirmed: true, check: true, waits: true, byHand: true },
        }).state,
        state,
        place,
      );
  // The header may still show the place before.
  const late = after(store("Koramangala, Bengaluru 560034"), (n, page) => {
    if (n === 5) page.document.body.innerHTML = store("Indiranagar, Bengaluru");
  });
  assert.equal(late.state, "synced");
});

test("Minutes: no word of the page stands in a trace", () => {
  const lines = [
    ...inWindow(ROWS, { debug: true }).notes,
    ...onMap(mapPage(), { debug: true }).notes,
  ].filter((note) => note.startsWith("trace:"));
  for (const step of ["type", "choose", "confirm"])
    assert.ok(
      lines.some((line) => line.includes(`"step":"${step}"`)),
      step,
    );
  for (const line of lines)
    assert.doesNotMatch(line, /indira|bengal|5600|sample|stage/i);
});

test("Minutes: the bar is opened by where it stands, whatever place it names", () => {
  const tapped = (body) =>
    look(body, STORE).pressed.filter((id, i, all) => all.indexOf(id) === i);
  for (const place of [
    "Koramangala, Bengaluru",
    "Karol Bagh, New Delhi",
    "Sample Tower, Sector 62, Noida",
    "DLF Phase 1, Gurugram",
  ]) {
    assert.deepEqual(tapped(store(place)), ["bar"], place);
    assert.deepEqual(tapped(plain(place)), ["bar"], `${place}, plain`);
  }
  for (const other of [
    "Milk, Bread ₹40",
    "Fruits, vegetables 20% off",
    "Login, Sign up",
    "<img>Milk, Bread",
  ])
    assert.deepEqual(tapped(plain(other)), [], other);
});

/** Hears of every web view the app opens. */
const opens = { now() {} };
function StoreWeb(props) {
  const { uri } = props.source;
  useEffect(() => opens.now(uri), [uri]);
  return createElement("Web", props);
}

/**
 * The whole site behind the app: each page is opened by a load of its own or, with `loads: false`, by a move without
 * one, as the web views of both phones report it.
 */
async function site(
  t,
  {
    os = "ios",
    loads = true,
    before = "Koramangala, Bengaluru",
    after = "Indiranagar, Bengaluru",
    map = mapPage(),
    guest = false,
    list = ROWS,
    /** The window lies over the store's page, whose address stays. */
    overlay = false,
    stores = ["flipkart-minutes"],
    /** Where the store goes after "Confirm". */
    next = STORE,
    /** What stands behind the store's address, once "Confirm" was pressed. */
    home = STORE,
    /** Each window that is opened afresh has the place of before. */
    forgets = false,
    /** Minutes was connected before the app was opened. */
    restarted,
    at: chosen = area,
  } = {},
) {
  t.after(() => {
    platform.OS = "ios";
  });
  platform.OS = os;
  let ui;
  let page;
  let place = before;
  let asked;
  const seen = { loads: [], pressed: [], position: [], prices: false };
  opens.now = (uri) => {
    // The app opened the store's page afresh: the old one is gone.
    if (uri !== STORE || !page) return;
    page.context.setTimeout = () => {};
    page = undefined;
    if (forgets) place = before;
  };
  const web = () => ui.webs().find(({ source }) => source.uri === STORE);
  const native = (href, loading) => ({ nativeEvent: { url: href, loading } });
  const later = (fn, ms = 50) => setTimeout(fn, ms);
  const body = (href) =>
    href === MAP
      ? map
      : href.startsWith(`${ORIGIN}/hyperlocal`)
        ? searchWindow(
            guest
              ? `<div ${at(420)} id="login">Login to see saved addresses</div>`
              : saved(),
          )
        : store(place);
  /** What each page does when it is pressed or typed in. */
  const live = () => {
    page.document.addEventListener("click", ({ target }) => {
      const id = target.closest("[id]")?.id;
      seen.pressed.push(id);
      if (id === "bar" && overlay)
        page.document.body.insertAdjacentHTML(
          "beforeend",
          `<div box="0 0 400 800" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)">${searchWindow(saved())}</div>`,
        );
      else if (id === "bar") later(() => go(WINDOW));
      if (id?.startsWith("row") || id?.startsWith("saved"))
        later(() => go(MAP));
      if (id === "confirm") {
        place = after;
        later(() => go(next));
      }
    });
    page.document.addEventListener("input", () =>
      later(() => {
        const rows = page.document.querySelector("#list");
        if (rows) rows.innerHTML = list;
      }),
    );
  };
  function document(href) {
    page = open(body(href), href, { setTimeout, clearTimeout });
    page.asked = href;
    page.window.ReactNativeWebView.postMessage = (data) =>
      web()?.onMessage({
        nativeEvent: {
          // iOS names the page as it was loaded, Android only whose page it is.
          url: os === "ios" ? asked : ORIGIN,
          data,
        },
      });
    seen.position.push(web().injectedJavaScriptBeforeContentLoaded);
    live();
  }
  function go(href) {
    if (!web()) return;
    if (loads || !page) {
      // A page that is left says nothing more.
      if (page) page.context.setTimeout = () => {};
      if (
        page &&
        !web().onShouldStartLoadWithRequest({ url: href, isTopFrame: true })
      )
        return seen.loads.push("refused");
      seen.loads.push(new URL(href).pathname);
      const start = () => {
        web().onLoadStart(native(href, true));
        web().onNavigationStateChange?.(native(href, true).nativeEvent);
      };
      // iOS tells of a load before the page is there, Android once it is.
      if (os === "ios") start();
      later(() => {
        asked = href;
        document(href);
        if (os !== "ios") start();
        later(() => {
          if (!web()) return;
          if (web().injectedJavaScript)
            runInContext(web().injectedJavaScript, page.context);
          web()?.onLoad(native(href, false));
          web()?.onNavigationStateChange?.(native(href, false).nativeEvent);
        });
      });
      return;
    }
    // The same document with another address.
    const { location } = page.context;
    Object.assign(location, { href, pathname: new URL(href).pathname });
    page.document.body.innerHTML = body(href);
    if (os === "ios") web().onLoad(native(href, false));
    else web().onLoadStart(native(href, false));
    web()?.onNavigationStateChange?.(native(href, false).nativeEvent);
  }
  ui = await launch(t, false, stores, undefined, {
    area: chosen,
    restarted,
    WebView: StoreWeb,
    injected: (script, uri) => {
      if (uri === STORE && page) runInContext(script, page.context);
    },
  });
  if (!restarted) await ui.press(/^Connect your stores\./);
  return {
    ui,
    seen,
    go,
    /** Lets the store and the app go on, in small steps, as each load waits for the one before. */
    async run(ms = 30_000) {
      // The stores before it in the queue are of no interest.
      for (let i = 0; i < 400 && !page && !web(); i++) await ui.tick(1_000);
      for (let i = 0; i < ms / 50; i++) {
        if (!page && web())
          if (seen.pressed.includes("confirm") && !home.startsWith?.("http")) {
            seen.loads.push(home);
            page = open("", STORE, { setTimeout, clearTimeout });
            if (home === "error") web().onError({ nativeEvent: {} });
            else web().onHttpError({ nativeEvent: { statusCode: home } });
          } else go(seen.pressed.includes("confirm") ? home : STORE);
        await ui.tick(50);
        seen.prices ||= ui
          .webs()
          .some(({ source }) => /\/search\?/.test(source.uri ?? ""));
      }
    },
    web,
    /** The page draws itself anew where it stands. */
    show(html) {
      page.document.body.innerHTML = html;
    },
    /** The user's own finger. */
    tap(id) {
      const el = page.document.querySelector(`#${id}`);
      const { Event } = page.document.defaultView;
      el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      el.click();
    },
  };
}

for (const os of ["ios", "android"])
  for (const loads of [true, false])
    test(`Minutes sets the place itself on ${os}, ${loads ? "each page a load" : "without loads"}`, async (t) => {
      const it = await site(t, { os, loads });
      await it.ui.press("Sync location to all stores");
      await it.run();
      assert.deepEqual(it.seen.pressed, ["bar", "row0", "confirm"]);
      // The place is proven, so its prices are asked for.
      assert.ok(it.seen.prices);
      assert.deepEqual(
        it.seen.loads,
        loads
          ? [STORE, WINDOW, MAP, STORE].map((href) => new URL(href).pathname)
          : ["/flipkart-minutes-store"],
      );
      // The map page may ask where the phone is: it gets our answer, as every page before it.
      for (const script of it.seen.position)
        assert.match(script, /getPrototypeOf\(navigator\.geolocation\)/);
    });

for (const os of ["ios", "android"])
  for (const loads of [true, false])
    test(`Minutes sets the place itself on its open page on ${os}, ${loads ? "each page a load" : "without loads"}`, async (t) => {
      const it = await site(t, { os, loads, stores: [] });
      await it.ui.press("Flipkart Minutes, Set location");
      await it.run();
      assert.deepEqual(it.seen.pressed, ["bar", "row0", "confirm"]);
      assert.ok(it.seen.prices);
    });

test("Minutes sets the place itself when its window lies over the store's page", async (t) => {
  const it = await site(t, { overlay: true });
  await it.ui.press("Sync location to all stores");
  await it.run();
  assert.deepEqual(it.seen.pressed, ["bar", "row0", "confirm"]);
  assert.ok(it.seen.prices);
  assert.equal(it.seen.loads.length, 3);
});

for (const [name, opts, pressed] of [
  [
    "the header names another place",
    { after: "Domlur, Bengaluru" },
    ["bar", "row0", "confirm"],
  ],
  [
    "the header has a longer name",
    { after: "Indiranagar 2nd Stage, Bengaluru" },
    ["bar", "row0", "confirm"],
  ],
  [
    "the card shows another PIN",
    {
      map: mapPage(card("<div>Indiranagar</div><div>Bengaluru 560008</div>")),
    },
    ["bar", "row0"],
  ],
  ["a guest sees it", { guest: true }, ["bar"]],
])
  for (const loads of [true, false])
    test(`Minutes: no prices and no second Confirm if ${name}, ${loads ? "each page a load" : "without loads"}`, async (t) => {
      const it = await site(t, { loads, ...opts });
      await it.ui.press("Sync location to all stores");
      await it.run(150_000);
      assert.deepEqual(it.seen.pressed, pressed);
      assert.ok(!it.seen.prices);
    });

const paths = (...hrefs) => hrefs.map((href) => new URL(href).pathname);
const stageList = [OTHERS[0], ["Stage 1", `Indiranagar ${END}`], OTHERS[1]]
  .map(([name, line], i) => row(i, name, line))
  .join("");

const shownUris = (it) => it.ui.webs().map(({ source }) => source.uri ?? "");
for (const os of ["ios", "android"])
  for (const [name, forgets] of [
    ["the place is gone", true],
    ["the place is there, under the card's title", false],
  ])
    test(`Minutes: a silent price check gets a second try without a second Confirm, on ${os}, ${name}`, async (t) => {
      const it = await site(t, {
        os,
        at: { ...area, ...STAGE },
        list: stageList,
        map: seenMap({ ...READ, more: TWO }),
        after: `${READ.title}, ${READ.line.replace(", 560038", "")}`,
        forgets,
      });
      await it.ui.press("Sync location to all stores");
      let checks = 0;
      let open = false;
      // The other stores come first, and each waits out its own time.
      for (let i = 0; i < 200; i++) {
        await it.run(2_000);
        const now = shownUris(it).some((uri) => /flipkart.*search/.test(uri));
        if (now && !open) checks++;
        open = now;
      }
      assert.deepEqual(it.seen.pressed, ["bar", "row1", "confirm"]);
      // Its own page was read again. Prices are asked for only where it proves the place.
      assert.ok(it.seen.loads.length > 4, it.seen.loads.join());
      assert.equal(checks, forgets ? 1 : 2);
    });

test('Minutes: a place lost since the app was opened gets one Confirm, also when the phone cuts that off, and "Set location" is the user\'s', async (t) => {
  const it = await site(t, { restarted: true, forgets: true });
  const confirms = () =>
    it.seen.pressed.filter((id) => id === "confirm").length;
  await it.ui.search();
  for (let i = 0; i < 60 && !confirms(); i++) await it.run(1_000);
  assert.equal(confirms(), 1);
  await it.ui.appState("background");
  await it.ui.tick(60_000);
  await it.ui.appState("active");
  await it.run(200_000);
  await it.ui.search();
  await it.run(200_000);
  assert.equal(confirms(), 1);
  await it.ui.press(/^Connect your stores\./);
  await it.ui.press(/^Flipkart Minutes, (?:Set|Location|Retry)/);
  await it.run(30_000);
  assert.equal(confirms(), 2);
});

test("Minutes: a connected store that is only read again gets its second look after a failed load, also after our Confirm", async (t) => {
  const it = await site(t, {
    at: { ...area, ...STAGE },
    list: stageList,
    map: seenMap(READ),
    after: `${READ.title}, ${READ.line.replace(", 560038", "")}`,
  });
  await it.ui.press("Sync location to all stores");
  for (let i = 0; i < 100 && !it.seen.prices; i++) await it.run(1_000);
  await it.ui.capture("flipkart.com/search", [
    {
      productId: "SAMPLE1234567890",
      productUrl:
        "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890",
      storeId: "web",
      label: "Sample Milk",
      variant: "Sample Milk",
      pack: "500 ml",
      priceInr: "25",
      available: true,
    },
  ]);
  await it.run(5_000);
  it.ui.label("Flipkart Minutes, connected");
  await act(async () => it.ui.list().look("flipkart-minutes"));
  for (let i = 0; i < 40 && !it.web(); i++) await it.ui.tick(250);
  await act(async () => it.web().onError({ nativeEvent: {} }));
  await it.run(60_000);
  it.ui.label("Flipkart Minutes, connected");
  assert.deepEqual(it.seen.pressed, ["bar", "row1", "confirm"]);
});

for (const os of ["ios", "android"])
  for (const loads of [true, false])
    for (const open of [false, true])
      test(`Minutes: back in its window after Confirm, the store's page is opened once and read, on ${os}, ${loads ? "each page a load" : "without loads"}, ${open ? "open" : "hidden"}`, async (t) => {
        const it = await site(t, {
          os,
          loads,
          stores: open ? [] : undefined,
          at: { ...area, ...STAGE },
          list: stageList,
          map: mapPage(
            card(
              "<div box='20 600 200 20'>Stage 1</div><div box='20 625 200 20'>Indiranagar, Bengaluru, 560038</div>",
            ),
          ),
          after: "Stage 1, Indiranagar, Bengaluru",
          next: WINDOW,
        });
        await it.ui.press(
          open
            ? "Flipkart Minutes, Set location"
            : "Sync location to all stores",
        );
        await it.run();
        assert.deepEqual(it.seen.pressed, ["bar", "row1", "confirm"]);
        assert.ok(it.seen.prices);
        assert.deepEqual(
          it.seen.loads,
          loads
            ? paths(STORE, WINDOW, MAP, WINDOW, STORE)
            : paths(STORE, STORE),
        );
      });

for (const [name, opts] of [
  ["its page still names another place", { after: "Domlur, Bengaluru" }],
  ["its page names our area only", { after: "Indiranagar" }],
  ["it returns to the window again", { home: WINDOW }],
  ["it asks for a sign-in", { home: `${ORIGIN}/account/login` }],
  ["it refuses", { home: 429 }],
  ["it doesn't load", { home: "error" }],
])
  for (const open of [false, true])
    test(`Minutes: opened once after Confirm, no prices and no second try if ${name}, ${open ? "open" : "hidden"}`, async (t) => {
      const it = await site(t, {
        next: WINDOW,
        stores: open ? [] : undefined,
        ...opts,
      });
      await it.ui.press(
        open ? "Flipkart Minutes, Set location" : "Sync location to all stores",
      );
      // The hidden set-up would start a store that never answered a second time, after minutes.
      await it.run(opts.home === "error" && !open ? 400_000 : 150_000);
      assert.deepEqual(it.seen.pressed, ["bar", "row0", "confirm"]);
      assert.ok(!it.seen.prices);
      assert.equal(it.seen.loads.length, 5);
    });

for (const os of ["ios", "android"])
  for (const loads of [true, false])
    test(`Minutes: the window the user opens after our Confirm led to the store's page stays open, on ${os}, ${loads ? "each page a load" : "without loads"}`, async (t) => {
      const it = await site(t, {
        os,
        loads,
        stores: [],
        after: "Domlur, Bengaluru",
      });
      await it.ui.press("Flipkart Minutes, Set location");
      await it.run();
      const opened = () =>
        it.seen.loads.filter((path) => path === paths(STORE)[0]);
      const before = opened();
      it.tap("bar");
      await it.run();
      assert.deepEqual(opened(), before);
      // Still the window.
      it.tap("gps");
      assert.deepEqual(it.seen.pressed, [
        "bar",
        "row0",
        "confirm",
        "bar",
        "gps",
      ]);
      assert.ok(!it.seen.prices);
    });

test('Minutes: after the user\'s own "Confirm" and "Done" in the window the store\'s page is opened and read', async (t) => {
  for (const [after, proven] of [
    ["Indiranagar, Bengaluru", true],
    ["Indiranagar 2nd Stage, Bengaluru", false],
  ])
    await t.test(after, async (t) => {
      const it = await site(t, {
        stores: [],
        after,
        next: WINDOW,
        // Not ours to confirm: the card says something else, too.
        map: mapPage(card(undefined, "<div>Delivery charges apply</div>")),
      });
      await it.ui.press("Flipkart Minutes, Set location");
      await it.run();
      assert.deepEqual(it.seen.pressed, ["bar", "row0"]);
      it.tap("confirm");
      await it.run();
      // Nothing opens by itself: thriftto didn't confirm.
      assert.equal(it.seen.loads.length, 4);
      await it.ui.press("Done with Flipkart Minutes");
      await it.run();
      assert.deepEqual(it.seen.pressed, ["bar", "row0", "confirm"]);
      assert.deepEqual(it.seen.loads.slice(4), paths(STORE));
      assert.equal(it.seen.prices, proven);
    });
});

test("Minutes: the trace tells the row, the page after Confirm and the header, and no word of them", () => {
  const steps = (page) =>
    page.notes
      .filter((note) => note.startsWith("trace:"))
      .map((note) => JSON.parse(note.slice(6)));
  const list = inWindow(stageList, { ...STAGE, own: "", debug: true });
  assert.equal(steps(list).find(({ step }) => step === "choose").chosen, 1);
  const after = (body, href, goHome) =>
    steps(
      look(body, href, {
        debug: true,
        target: { confirmed: true, check: true, waits: true, goHome },
      }),
    );
  const names = (lines) => lines.map(({ step }) => step);
  const back = names(after(searchWindow(saved()), WINDOW, true));
  assert.equal(back[0], "on window");
  assert.equal(back.at(-1), "away");
  assert.equal(names(after(searchWindow(saved()), WINDOW)).at(-1), "manual");
  for (const [place, step, headerMatch, areaPart] of [
    ["Indiranagar, Bengaluru", "synced", true, true],
    ["Domlur, Bengaluru", "manual", false, false],
  ]) {
    const lines = after(plain(place), STORE, true);
    assert.equal(lines[0].step, "on store");
    const last = lines.at(-1);
    assert.deepEqual(
      [last.step, last.headerRead, last.headerMatch, last.areaPart],
      [step, true, headerMatch, areaPart],
    );
  }
});

test("Minutes: the map page the user reached is left alone, also after our own steps ended", async (t) => {
  const it = await site(t, { stores: [] });
  await it.ui.press("Flipkart Minutes, Set location");
  await it.run(200);
  // The user is faster than we are.
  it.go(MAP);
  await it.run();
  assert.equal(it.seen.loads.at(-1), new URL(MAP).pathname);
  assert.deepEqual(it.seen.pressed, ["bar"]);
  assert.ok(!it.seen.prices);
});

/** The store's home as it stood after a "Confirm" by hand: in the same load, at an address of its own. */
const PICKED = `${STORE}&picked=1`;
/** As it was seen there: the title of the map's card first, and no PIN. */
const TITLED =
  "Binnamangala, 9th Main Road, Stage 1, Indiranagar, Bengaluru, Karnataka";
for (const os of ["ios", "android"])
  for (const home of [STORE, PICKED])
    for (const after of [
      TITLED,
      "Domlur, Bengaluru",
      "",
      "Indiranagar, Bengaluru",
    ])
      test(`Minutes: "Done" after the user's own "Confirm" reads "${after}" where it stands and ends, on ${os}, ${home === STORE ? "the same" : "another"} address`, async (t) => {
        // No row is ours, so the user goes on from there.
        const list = row(0, "Sample Road", "Indiranagar, Bengaluru, India");
        const it = await site(t, { os, loads: false, stores: [], after, list });
        await it.ui.press("Flipkart Minutes, Set location");
        await it.run();
        it.tap("row0");
        await it.run(500);
        assert.match(
          it.ui.text(),
          /Check the address, then tap Confirm on Flipkart Minutes\./,
        );
        it.tap("confirm");
        await it.run(100);
        if (home !== STORE) it.go(home);
        await it.run();
        assert.doesNotMatch(it.ui.text(), /tap Confirm/);
        // Our place in the header needs no "Done".
        if (after.startsWith("Indiranagar")) return assert.ok(it.seen.prices);
        assert.ok(!it.seen.prices);
        await it.ui.press("Done with Flipkart Minutes");
        await it.run();
        // The page is closed, and the store list says what comes next.
        assert.doesNotMatch(it.ui.text(), /Checking your area|then tap/);
        assert.match(
          it.ui.text(),
          after ? /Is this your area\?/ : /We can’t read Flipkart Minutes’s/,
        );
        // Nothing was opened, typed or pressed again.
        assert.deepEqual(it.seen.loads, ["/flipkart-minutes-store"]);
        assert.deepEqual(it.seen.pressed, ["bar", "row0", "confirm"]);
      });

for (const os of ["ios", "android"])
  for (const loads of [true, false])
    test(`Minutes: "Done" on the map page before "Confirm" loads nothing and says what is missing, on ${os}, ${loads ? "each page a load" : "without loads"}`, async (t) => {
      const list = row(0, "Sample Road", "Indiranagar, Bengaluru, India");
      const it = await site(t, {
        os,
        loads,
        stores: [],
        list,
        after: TITLED,
        at: { ...area, ...STAGE },
        map: cardMap(),
      });
      await it.ui.press("Flipkart Minutes, Set location");
      await it.run();
      it.tap("row0");
      await it.run(2_000);
      const before = [...it.seen.loads];
      for (let i = 0; i < 2; i++) {
        await it.ui.press("Done with Flipkart Minutes");
        await it.run(3_000);
        assert.match(it.ui.text(), /then tap Confirm on Flipkart Minutes\./);
        assert.deepEqual(it.seen.loads, before);
      }
      // The user goes on from where the page stands.
      it.tap("confirm");
      await it.run();
      assert.ok(it.seen.prices);
    });

/** The words of the card that TITLED belongs to, as the app gets them. */
const CARD =
  "binnamangala 9th main road stage 1 indiranagar bengaluru karnataka";
const cardMap = (title = READ.title, line = READ.line) =>
  seenMap({ title, line, more: READ.more });

test("Minutes: the store's header is proof when it says exactly what the confirmed card said, and never else", () => {
  const read = (body, more = {}) => {
    const { target, ...rest } = more;
    return look(body, STORE, {
      ...STAGE,
      ...rest,
      target: {
        confirmed: true,
        check: true,
        waits: true,
        card: CARD,
        ...target,
      },
    });
  };
  for (const header of [store, plain]) {
    const { state, notes } = read(header(TITLED));
    assert.equal(state, "mapped");
    assert.match(notes.at(-2), /^place:.*Binnamangala, 9th Main Road/);
    for (const target of [
      // The user's "Done", and a look that isn't after our own press.
      { confirmed: false, done: true, waits: false },
      { confirmed: false },
    ])
      assert.equal(read(header(TITLED), { target }).state, "mapped");
    for (const [place, card] of [
      [TITLED, ""],
      [TITLED, undefined],
      [TITLED.replace("Stage 1", "Stage 2")],
      [TITLED.replace("Binnamangala, ", "")],
      [TITLED.replace("9th Main", "2nd Main")],
      [TITLED.replace(", Karnataka", "")],
      [`Sample Tower, ${TITLED}`],
      [`${TITLED}, 560008`],
      [`Deliver to ${TITLED}`],
      [`${TITLED.slice(0, 40)}…`],
      ["Domlur, Bengaluru, Karnataka"],
      [""],
      [TITLED, "domlur bengaluru karnataka"],
    ].map(([place, ...card]) => [place, card.length ? card[0] : CARD]))
      assert.doesNotMatch(
        read(header(place), { target: { card } }).state,
        /synced|mapped/,
        `${place} / ${card}`,
      );
  }
  // The words elsewhere on the page, twice, or under the window are no header.
  const line = `<div box="20 300 300 20">${TITLED}</div>`;
  for (const body of [
    store("") + line,
    store("Domlur, Bengaluru") + line,
    store(TITLED) + bar(TITLED).replace('id="bar"', ""),
    store(TITLED) + searchWindow(saved()),
  ])
    assert.doesNotMatch(read(body).state, /synced|mapped/);
});

test("Minutes: the confirmed card's words in the header are no proof beside a delivery control that says another place", () => {
  const chip = (text, mark = 'data-testid="delivery-pincode"') =>
    `<div ${mark} box="10 60 200 20">${text}</div>`;
  for (const target of [
    { check: true, waits: true },
    { check: true, done: true, confirmed: false },
  ])
    for (const header of [store, plain])
      for (const [beside, fits] of [
        [chip("560071"), false],
        [chip("Domlur, Bengaluru 560071"), false],
        [chip("Domlur, Bengaluru"), false],
        [chip("Deliver to Domlur", 'aria-label="Deliver to Domlur"'), false],
        [chip("560038"), true],
        [chip("Indiranagar 1st Stage, Bengaluru 560038"), true],
        [chip("Change"), true],
      ]) {
        const { state } = look(header(TITLED) + beside, STORE, {
          ...STAGE,
          target: { confirmed: true, card: CARD, ...target },
        });
        const said = `${beside} ${JSON.stringify(target)} ${header.name}`;
        if (fits) assert.match(state, /^(?:mapped|synced)$/, said);
        else assert.doesNotMatch(state, /mapped|synced/, said);
      }
});

test("Minutes: a later look without the card tells the header as it told it then, and calls it no proof", () => {
  const place = ({ notes }) =>
    parseHeader(
      notes.find((text) => text.startsWith("place:"))?.slice(6) ?? "null",
    );
  for (const header of [store, plain])
    for (const line of [TITLED, `Sample Shop, Some Fruits, ${TITLED}`]) {
      const then = look(header(line), STORE, {
        ...STAGE,
        target: { confirmed: true, check: true, card: words(line) },
      });
      assert.equal(then.state, "mapped");
      const later = look(header(line), STORE, {
        ...STAGE,
        target: { check: true, waits: true },
      });
      assert.doesNotMatch(later.state, /synced|mapped/);
      const [first, now] = [then, later].map((page) =>
        comparedText("flipkart-minutes", place(page)),
      );
      assert.equal(now, first);
    }
});

test('Minutes: the card is told before "Confirm" is pressed, without its PIN', () => {
  const page = onMap(cardMap(), STAGE);
  assert.deepEqual(page.pressed, ["confirm"]);
  assert.deepEqual(
    page.notes.filter((text) => /^(?:card:|confirming)/.test(text)),
    [`card:${CARD}`, "confirming"],
  );
});

for (const os of ["ios", "android"])
  for (const loads of [true, false]) {
    const how = `on ${os}, ${loads ? "each page a load" : "without loads"}`;
    const stage = { ...area, ...STAGE };
    const ours = row(
      0,
      "1st Stage",
      "Indiranagar, Bengaluru, Karnataka, India",
    );
    for (const [after, fits] of [
      [TITLED, true],
      ["Domlur, 9th Main Road, Bengaluru, Karnataka", false],
    ])
      test(`Minutes: after our "Confirm" the header "${after}" ${fits ? "counts" : "doesn't count"}, ${how}`, async (t) => {
        const it = await site(t, {
          os,
          loads,
          after,
          at: stage,
          list: ours,
          map: cardMap(),
        });
        await it.ui.press("Sync location to all stores");
        await it.run();
        assert.deepEqual(it.seen.pressed, ["bar", "row0", "confirm"]);
        assert.equal(it.seen.prices, fits);
      });
    for (const [name, after, move, fits] of [
      ["the header that says what the card said", TITLED, false, true],
      ["another header", "Domlur, Bengaluru, Karnataka", false, false],
      ["our header after the pin was moved away", TITLED, true, false],
      [
        "the header of the place the pin was moved to",
        "Domlur, 2nd Main Road, Bengaluru, Karnataka",
        true,
        false,
      ],
    ])
      test(`Minutes: after the user's own "Confirm" ${name} ${fits ? "counts" : "doesn't count"}, ${how}`, async (t) => {
        const list = row(0, "Sample Road", "Indiranagar, Bengaluru, India");
        const it = await site(t, {
          os,
          loads,
          stores: [],
          after,
          at: stage,
          list,
          map: cardMap(),
        });
        await it.ui.press("Flipkart Minutes, Set location");
        await it.run();
        it.tap("row0");
        await it.run(2_000);
        // The card is read at every touch, so what it said before doesn't stay.
        if (move) {
          it.tap("map");
          it.show(
            cardMap("Domlur", "2nd Main Road, Bengaluru, Karnataka, 560071"),
          );
        }
        it.tap("confirm");
        await it.run();
        assert.equal(it.seen.prices, fits);
      });
  }

test('Minutes: what "Done" reads on the store\'s home is proof or stays unconfirmed, never a reason to load it again', () => {
  const read = (body, href = PICKED) =>
    look(body, href, { target: { check: true, done: true, moved: true } });
  for (const [place, state] of [
    ["Indiranagar, Bengaluru", "synced"],
    [TITLED, "unknown"],
    ["Domlur, Bengaluru", "unknown"],
    ["", "unknown"],
    ["Domlur, Bengaluru 560071", "unknown"],
  ])
    for (const header of [store, plain]) {
      const page = read(header(place));
      assert.equal(page.state, state, place);
      assert.deepEqual(page.pressed, [], place);
    }
  // The window over it is no header, and another page of the store may have none.
  assert.equal(read(searchWindow(saved())).state, "manual");
  assert.equal(
    read(goods, `${ORIGIN}/sample/p/1?marketplace=HYPERLOCAL`).state,
    "away",
  );
});

test("Minutes: a line below the header that names our place proves nothing while the header names another", () => {
  const line = '<div box="20 108 300 20">Indiranagar, Bengaluru</div>';
  const under = (inside) => `<div box="0 80 400 60">${inside}</div>`;
  const hints = {
    "with a lead": under(`<div ${at(84, 20)}>You seem to be at</div>${line}`),
    alone: under(line),
    "a delivery line": under(
      `<div ${at(108, 20)}>Deliver to Indiranagar, Bengaluru</div>`,
    ),
    "a delivery label": under(
      `<div aria-label="Deliver to Indiranagar, Bengaluru" ${at(108, 20)}>Indiranagar, Bengaluru</div>`,
    ),
    "with our PIN": under(
      `<div ${at(108, 20)}>Deliver to Indiranagar, Bengaluru 560038</div>`,
    ),
  };
  // The header of a saved address can be a building without a comma, and it can still be empty.
  for (const header of [store, plain])
    for (const place of [
      "Sample Tower Koramangala",
      "Koramangala",
      "Koramangala, Bengaluru",
      "",
    ])
      for (const [hint, below] of Object.entries(hints))
        for (const [when, target] of [
          ["after Confirm", { confirmed: true, check: true, waits: true }],
          ["after a restart", { check: true }],
          ["in the set-up", {}],
        ]) {
          const page = look(header(place) + below, STORE, { target });
          const name = `"${place}", ${hint}, ${when}`;
          assert.notEqual(page.state, "synced", name);
        }
});

test("Minutes: words of the page beside the header, or a menu beside the screen, take no proof away", () => {
  for (const beside of [
    `<div box="340 10 50 20">Login</div>`,
    `<div box="340 10 50 20">Cart</div>`,
    `<div box="-300 0 280 800"><div box="-300 10 280 20">Orders</div></div>`,
    `<div box="0 10 100 20" style="visibility:hidden">Koramangala</div>`,
    `<div box="0 80 400 60">Offers in Koramangala</div>`,
  ])
    for (const header of [store, plain]) {
      const body = beside + header("Indiranagar, Bengaluru");
      const { state } = look(body, STORE, { target: { check: true } });
      assert.equal(state, "synced", beside);
    }
});

const MOMENTS = {
  "after Confirm": { confirmed: true, check: true, waits: true },
  "after a restart": { check: true },
  "in the set-up": {},
};
/** The header as plain divs, 24 px for the time and 20 for the place, and a hint below it that names our place. */
const top = (place, time = "10 mins", style = "") =>
  `<div id="bar" box="0 0 400 56" ${style}><div box="10 4 200 20" ${style}>${time}</div><div box="10 28 200 20" ${style}>${place}</div></div>`;
const hint = (y = 66) =>
  `<div id="hint" box="0 ${y} 400 30"><div box="20 ${y + 5} 300 20">Indiranagar, Bengaluru</div></div>`;
const goods = '<main id="page" box="0 160 400 600">Milk</main>';
const oneBox = (inside) => `<div box="0 0 400 110">${inside}</div>${goods}`;
const TOWER = "Sample Tower Koramangala";

test("Minutes: a header that can't be read, or isn't there yet, is never proof", async (t) => {
  const icon = `<div aria-label="${TOWER}" box="10 28 200 20"><svg></svg></div>`;
  const fixed = `<div id="bar" box="0 0 400 56" style="position:fixed">${TOWER}</div>`;
  for (const [name, body, later] of [
    ["only Home", oneBox(top("Home") + hint())],
    [
      "beside the time, and our line right below",
      top("Indiranagar, Bengaluru") +
        `<div box="220 4 170 20">${TOWER}</div>${goods}`,
    ],
    ["only Work", oneBox(top("Work") + hint())],
    ["a time and no place yet", oneBox(top("") + hint())],
    ["nothing in it yet", top("", "") + hint() + goods],
    // An empty element has no height, so our line stands right below the time.
    ...Object.entries({
      "an empty place": "",
      "its place only a label": ` aria-label="${TOWER}"`,
      "its place not drawn": ' style="display:none"',
      "its place still hidden": ' style="visibility:hidden"',
    }).flatMap(([what, mark]) => {
      const box = what.endsWith("drawn") ? "0 0 0 0" : "10 24 200 0";
      const place = `<div box="${box}"${mark}>${what.endsWith("hidden") ? TOWER : ""}</div>`;
      const time = '<div box="10 4 200 20">In 8 mins</div>';
      const line = '<div box="10 30 200 20">Indiranagar, Bengaluru</div>';
      return [
        [
          `${what}, our line in the next box`,
          `<div box="0 0 400 24">${time}${place}</div><div box="0 30 400 20">${line}</div>${goods}`,
        ],
        [
          `${what}, our line in the same box`,
          `<div box="0 0 400 56">${time}${place}${line}</div>${goods}`,
        ],
        [
          `${what}, in the page's own header`,
          `<header box="0 0 400 56">${time}${place}${line}</header>${goods}`,
        ],
      ];
    }),
    [
      "nothing in it yet, and the hint is a link",
      `${top("", "")}<a id="hint" ${at(66)}><svg></svg><div ${at(71, 20)}>Indiranagar, Bengaluru</div></a>${goods}`,
    ],
    ["transparent", top(TOWER, "10 mins", 'style="opacity:0"') + hint()],
    ["only on an icon", oneBox(top(icon) + hint())],
    [
      "only on an icon beside the time",
      `<div box="0 0 400 56"><div box="10 4 80 20">10 mins</div><div box="95 4 20 20"><svg aria-label="${TOWER}" box="95 8 10 10"></svg></div><div box="10 28 200 20">Indiranagar, Bengaluru</div></div>${goods}`,
    ],
    [
      "a box for it that is still empty and touches the time",
      `<div box="0 0 400 56"><div box="10 4 200 20">10 mins</div><div box="10 23 200 6"></div><div box="10 30 200 20">Indiranagar, Bengaluru</div></div>${goods}`,
    ],
    [
      "below our line",
      `${hint(2)}<div id="bar" box="0 40 400 56"><div box="10 44 200 20">10 mins</div><div box="10 68 200 20">${TOWER}</div></div>`,
    ],
    [
      "fixed, inside a box below",
      `${hint()}<div box="0 160 400 600">${fixed}Milk</div>`,
    ],
    [
      "in a hidden box",
      `<div box="0 0 400 56" style="visibility:hidden">${top(TOWER)}</div>${hint()}`,
    ],
    [
      "late, the time first",
      oneBox(top("") + hint()),
      oneBox(top(TOWER) + hint()),
    ],
    ["late", hint() + goods, top(TOWER) + hint() + goods],
  ])
    await t.test(name, () => {
      for (const [when, target] of Object.entries(MOMENTS)) {
        const wait = (n, { document }) => {
          if (later && n === 3) document.body.innerHTML = later;
        };
        const page = look(body, STORE, { target, wait });
        assert.notEqual(page.state, "synced", when);
      }
    });
});

test("Minutes: a bare number beside the header, or another form of the time, takes no proof away", async (t) => {
  const beside = (text) => `<div box="350 10 40 20">${text}</div>`;
  const right = "Indiranagar, Bengaluru";
  for (const [name, body] of [
    ...["2", "0"].flatMap((text) => [
      [text, beside(text) + top(right) + goods],
      [`${text}, a link`, beside(text) + store(right)],
    ]),
    ...["8-10 mins", "Delivering in 8 mins", "Get it in 8 mins", "In 1 hr"].map(
      (time) => [time, top(right, time) + goods],
    ),
    [
      "an arrow beside the time",
      `<div box="0 0 400 56"><div box="10 4 200 20"><span box="10 4 80 20">10 mins</span><svg box="95 8 10 10"></svg></div><div box="10 28 200 20">${right}</div></div>${goods}`,
    ],
    ...Object.entries({
      "an arrow in a box of its own":
        '<div box="95 4 20 20"><svg box="95 8 10 10"></svg></div>',
      "an empty box": '<div box="95 4 20 20"></div>',
    }).map(([what, arrow]) => [
      `${what} beside the time`,
      `<div box="0 0 400 56"><div box="10 4 200 20"><span box="10 4 80 20">10 mins</span>${arrow}</div><div box="10 28 200 20">${right}</div></div>${goods}`,
    ]),
    [
      "the time in three elements",
      top(right, "<span>In </span><b>8</b><span> mins</span>") + goods,
    ],
  ])
    await t.test(name, () => {
      for (const [when, target] of Object.entries(MOMENTS)) {
        const page = look(body, STORE, { target });
        assert.equal(page.state, "synced", when);
        assert.deepEqual(page.pressed, [], when);
      }
    });
});

test("Minutes: an empty box beside the time is an arrow only if it is narrow, else it may be the place", () => {
  for (const [width, state] of [
    [200, "unknown"],
    [40, "synced"],
  ]) {
    const body = `<div box="0 0 400 56"><div box="10 4 80 20">10 mins</div><div box="95 4 ${width} 20"></div><div box="10 28 200 20">Indiranagar, Bengaluru</div></div>${goods}`;
    const page = look(body, STORE, { target: { check: true } });
    assert.equal(page.state, state, `${width} wide`);
    assert.deepEqual(page.pressed, []);
  }
});

test("Minutes: any other words beside the header refuse it, as they may be the place", () => {
  for (const text of [
    "My Account",
    "Flipkart Minutes",
    "Sample Name",
    "Free delivery today",
    "560001",
  ])
    for (const header of [store, plain]) {
      const body = `<div box="350 10 40 20">${text}</div>${header("Indiranagar, Bengaluru")}`;
      for (const [when, target] of Object.entries(MOMENTS)) {
        const page = look(body, STORE, { target });
        assert.notEqual(page.state, "synced", `${text}, ${when}`);
        assert.deepEqual(page.pressed, [], `${text}, ${when}`);
      }
    }
});

test("Minutes: a saved address, a tile or a hint that names our area is never pressed", async (t) => {
  const row = (tag, text) =>
    `<${tag} id="saved0" ${at(130, 50)}><svg></svg><div ${at(130, 20)}>${text}</div></${tag}>`;
  const list = (inside) =>
    `<div box="0 0 400 800"><div ${at(20, 20)}>Select delivery address</div><div ${at(100, 20)}>Saved addresses</div>${inside}</div>`;
  const tile = `<a id="tile" box="0 100 400 60"><svg></svg><div box="0 100 400 60">Fresh fruit in Indiranagar in 10 mins</div></a>`;
  const free = `<div id="tile" ${at(100, 20)}>Delivery to Indiranagar and Domlur is free</div>`;
  const address = "12 Sample Street, Indiranagar, Bengaluru";
  for (const [name, body, href = STORE] of [
    ["a saved link", list(row("a", `${address} in 8 mins`)), WINDOW],
    ["a saved link over the store", list(row("a", `${address} in 8 mins`))],
    ["a saved line", list(row("div", `Deliver to ${address}`)), WINDOW],
    ["a saved line over the store", list(row("div", `Deliver to ${address}`))],
    [
      "a saved line elsewhere",
      list(row("div", "Deliver to 7 Other Road, Koramangala 560034")),
      WINDOW,
    ],
    ["a tile", top(TOWER) + tile],
    ["a tile below the right header", top("Indiranagar, Bengaluru") + tile],
    ["a tile before the header", tile],
    ["a line about delivery", top(TOWER) + free],
    ["a line about delivery before the header", free],
    ["a hint", top(TOWER) + hint()],
  ])
    await t.test(name, () => {
      assert.deepEqual(look(body, href).pressed, []);
    });
  await t.test("a hint with a short name", () => {
    const body = top(TOWER) + hint().replace("Indiranagar", "HAL");
    const page = look(body, STORE, { locality: "HAL, Bengaluru" });
    assert.deepEqual(page.pressed, []);
    assert.equal(page.state, "unknown");
  });
  // Once a hint named our place, the bar that comes later is the user's to press.
  await t.test("a hint, and the header comes later", () => {
    const wait = (n, { document }) => {
      if (n === 3)
        document.body.innerHTML = top("Koramangala, Bengaluru") + hint();
    };
    assert.deepEqual(look(hint(), STORE, { wait }).pressed, []);
  });
});

test("Minutes: a line that may not be the header isn't shown to the user as the header", () => {
  const places = (body) =>
    look(body, STORE).notes.filter((note) => note.startsWith("place:"));
  assert.deepEqual(places(top(TOWER) + hint()), []);
  // One that surely names another place still warns, and so does the header itself.
  const other = `<div ${at(100, 20)}>Deliver to Sector 62, Noida, Uttar Pradesh</div>`;
  assert.match(places(top(TOWER) + other).join(), /Noida/);
  const offer = `<div ${at(100, 20)}>Free delivery today</div>`;
  const mysuru = `<div ${at(124, 20)}>Deliver to Indiranagar, Mysuru, Karnataka</div>`;
  assert.match(places(offer + mysuru).join(), /Mysuru/);
  assert.match(places(store("Indiranagar")).join(), /Indiranagar/);
});

test("Minutes: a saved address that comes only after we typed is not pressed", async (t) => {
  const own = (i, text, mark = "") =>
    `<div id="saved${i}" ${at(190 + i * 50, 46)}>${mark}<div ${at(195 + i * 50, 20)}>${text}</div></div>`;
  const heading = `<div ${at(420, 20)}>Saved addresses</div>`;
  const other = own(1, "Sector 62, Noida, Uttar Pradesh 201301");
  for (const [name, list] of [
    // The heading stood there first, and the addresses were still loading when we typed.
    ["late, without a label", own(0, SAVED[1])],
    [
      "with its label on the icon",
      own(0, SAVED[1], '<svg aria-label="Home"></svg>'),
    ],
    ...["Your saved addresses", "Saved addresses (5)"].map((words) => [
      `below "${words}"`,
      `<div ${at(150, 20)}>${words}</div>${own(0, SAVED[1])}${other}`,
    ]),
  ])
    await t.test(name, () => {
      const page = inWindow(list, { own: "", body: searchWindow(heading) });
      assert.equal(page.typed, area.locality);
      assert.deepEqual(page.pressed, []);
    });
});

test("Minutes: a late saved address written like a suggestion is told by its own marks", async (t) => {
  const end = "Sector 26 Gurgaon Haryana India";
  const ours = row(0, "DLF Phase 1", end);
  const other = row(1, "Sample Road", "Sector 62 Noida Uttar Pradesh India");
  const line = (top, text) => `<div ${at(top, 20)}>${text}</div>`;
  const marked = (mark) => ours.replace("><div", `>${mark}<div`);
  for (const [name, list] of [
    ["its label on an icon", marked('<svg aria-label="Home"></svg>') + other],
    ["its label in an icon", marked("<svg><title>Work</title></svg>") + other],
    ["its label on a picture", marked('<img alt="Home">') + other],
    ["its label in a line above", line(130, "Home") + ours + other],
    ["our PIN", row(0, "DLF Phase 1", `${end} 122002`) + other],
    [
      "our PIN below",
      marked("").replace(/<\/div>$/, "<div>122002</div></div>") + other,
    ],
    [
      "our PIN right behind a number",
      row(0, "DLF Phase 1", `122002 ${end}`) + other,
    ],
    ["another heading", line(130, "Your saved addresses") + ours + other],
    [
      "a heading with a number",
      line(130, "Saved addresses (2)") + ours + other,
    ],
    [
      "a note in a box of its own",
      `${ours}<div ${at(200, 20)}>${line(200, "Mum lives in Haryana India")}</div>`,
    ],
  ])
    await t.test(name, () => {
      const { pressed } = inWindow(list, { ...PHASE, own: "" });
      assert.deepEqual(pressed, []);
    });
  // A picture without words is no mark.
  const plain = marked('<img alt="">') + other;
  assert.deepEqual(inWindow(plain, { ...PHASE, own: "" }).pressed, ["row0"]);
});

test("Minutes: only the seen heading lets us type, a link to the saved addresses doesn't", () => {
  for (const heading of ["Your saved addresses", "My saved addresses"]) {
    const body = searchWindow(
      saved().replace("Saved addresses", heading),
    ).replace("Search by area, street name, pin code", "Search for products");
    const page = inWindow(ROWS, { href: STORE, body });
    assert.equal(page.typed, undefined, heading);
    assert.deepEqual(page.pressed, [], heading);
  }
});

test("Minutes: a saved address below any such heading is not the store's header", () => {
  for (const heading of ["Your saved addresses", "Saved addresses (2)"]) {
    const list = `<div box="0 0 400 800"><div ${at(60, 20)}>${heading}</div><div ${at(100, 46)}><div ${at(100, 20)}>Home</div><div ${at(124, 20)}>${SAVED[1]}</div></div></div>`;
    for (const confirmed of [false, true]) {
      const page = look(list, STORE, { target: { confirmed } });
      assert.notEqual(page.state, "synced", heading);
      assert.deepEqual(page.pressed, [], heading);
    }
  }
});

test("Minutes: a late saved address with another PIN beside its name box is not pressed", async (t) => {
  const named = `<div ${at(150, 46)}><div ${at(150, 20)}>DLF Phase 1</div><div ${at(174, 20)}>Sector 26 Gurgaon Haryana India</div></div>`;
  const other = row(2, "Sample Road", "Sector 62 Noida Uttar Pradesh India");
  const list = (beside) =>
    `<div id="saved0" ${at(150, 90)}>${named}${beside}</div>${other}`;
  for (const [name, beside] of [
    ["below", `<div ${at(200, 20)}>122009</div>`],
    [
      "with a label",
      `<div ${at(200, 20)}>122009</div><svg aria-label="Home"></svg>`,
    ],
    ["with a name", `<div ${at(200, 20)}>Mum 9876543210, 122009</div>`],
    ["with our area's name", `<div ${at(200, 20)}>DLF Phase 1 122009</div>`],
    ["deeper", `<div ${at(200, 20)}><span>PIN</span><b>122009</b></div>`],
    ["as bare text", "122009"],
    ["with a marked digit", `<div ${at(200, 20)}><b>1</b>22009</div>`],
    ["as bare text with a marked digit", "<b>1</b>22009"],
    ["with a blank in it", `<div ${at(200, 20)}>122 009</div>`],
    [
      "in a box with a name and a state",
      `<div ${at(200, 40)}><div ${at(200, 20)}>Mum</div><div ${at(222, 20)}>Gurugram, Haryana 122009</div></div>`,
    ],
    ...["Mum", "12 Sample Street"].map((name) => [
      `in an element of its own, in a box with "${name}" and a state`,
      `<div ${at(200, 60)}><div ${at(200, 20)}>${name}</div><div ${at(222, 20)}>Gurugram, Haryana</div><div ${at(244, 20)}>122009</div></div>`,
    ]),
    ["hidden", `<div ${at(200, 20)}><span hidden>122009</span></div>`],
    ["drawn", `<svg ${at(200, 20)}><text>122009</text></svg>`],
  ])
    await t.test(name, () => {
      const inBox = `<div ${at(150, 46)}>${named}</div>`;
      const alone = list(beside).replace(other, "");
      for (const all of [
        list(beside),
        alone,
        list(beside).replace(named, inBox),
      ])
        assert.deepEqual(inWindow(all, { ...PHASE, own: "" }).pressed, [], all);
    });
  // Beside it only how far away it is, or a drawing with a colour of six digits: a suggestion.
  for (const beside of [
    `<div ${at(200, 20)}>1200 m</div>`,
    `<svg><style>.a{fill:#878787}</style></svg>`,
    `<svg><path fill="#878787"></path></svg>`,
  ])
    assert.deepEqual(
      inWindow(list(beside), { ...PHASE, own: "" }).pressed,
      ["saved0"],
      beside,
    );
});

test("Minutes: below a heading with its number in an element of its own nothing is the store's header", () => {
  const list = `<div box="0 0 400 800"><div ${at(20, 20)}>Saved addresses <span ${at(20, 20)}>(5)</span></div><div ${at(60, 46)}><div ${at(60, 20)}>In 8 mins</div><div ${at(84, 20)}>${SAVED[1]}</div></div></div>`;
  for (const [when, target] of Object.entries(MOMENTS)) {
    const page = look(list, STORE, { target });
    assert.notEqual(page.state, "synced", when);
    assert.deepEqual(page.pressed, [], when);
  }
});

test('Minutes: "Add address" and a saved row in the window are never pressed to open the place', () => {
  const add = `<button id="add" ${at(60, 30)}>Add address</button>`;
  const home = "Deliver to Home, 12 Fifth Main, Other Area, Other City 400002";
  for (const heading of [
    "Saved addresses",
    "Your saved addresses",
    "Saved addresses <span>(5)</span>",
  ])
    for (const inside of [
      add,
      `<div id="own" role="button" aria-label="${home}" ${at(100, 60)}>Home</div>`,
      `<div id="own" ${at(100, 60)}>${home}</div>`,
    ])
      for (const href of [WINDOW, STORE]) {
        const list = `<div box="0 0 400 800"><div ${at(20, 20)}>${heading}</div>${inside}</div>`;
        assert.deepEqual(look(list, href).pressed, [], `${heading} ${inside}`);
      }
});

test('Minutes: nothing under "Select delivery address" is pressed to open the place, whatever its heading', () => {
  const add = `<button id="add" ${at(90, 30)}>Add address</button>`;
  for (const heading of [
    "",
    "Your addresses",
    "Saved locations",
    "Saved addresses <span>See all</span>",
  ])
    for (const inside of [
      add,
      `<div id="own" ${at(130, 50)}>Koramangala, Bengaluru</div>`,
      `<div id="own" ${at(130, 50)}>Deliver to Home, 12 Fifth Main, Other Area, Other City 400002</div>`,
    ])
      for (const title of [
        `<div ${at(20, 20)}>Select delivery address</div>`,
        "",
      ]) {
        // Without the title only a heading of the saved ones tells the window.
        if (!title && !heading.includes("See all")) continue;
        const list = `<div box="0 0 400 800">${title}<div ${at(60, 20)}>${heading}</div>${inside}</div>`;
        assert.deepEqual(
          look(list, STORE).pressed,
          [],
          `${title} ${heading} ${inside}`,
        );
      }
  // The same words on the store's own button are what opens the window.
  const button = `<button id="open" ${at(10, 30)}>Select delivery address</button>${goods}`;
  assert.ok(look(button, STORE).pressed.includes("open"));
});

test('Minutes: after our own "Confirm" a right header without a time ends "Done" unconfirmed, not in a loop', () => {
  const closed = `<div id="bar" box="0 0 400 30"><div box="10 4 200 20">Indiranagar, Bengaluru</div></div>${goods}`;
  const read = (body, done) =>
    look(body, STORE, {
      target: {
        confirmed: true,
        check: true,
        waits: true,
        byHand: true,
        ...(done && { done }),
      },
    });
  assert.equal(read(closed, true).state, "unknown");
  assert.equal(read(closed, false).state, "manual");
  assert.deepEqual(read(closed, true).pressed, []);
  // The window still open is no place yet, and the header with its time is proof as before.
  assert.equal(read(searchWindow(saved()), true).state, "manual");
  assert.equal(read(store("Indiranagar, Bengaluru"), true).state, "synced");
});
