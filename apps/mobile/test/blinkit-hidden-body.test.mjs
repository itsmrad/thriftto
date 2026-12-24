import assert from "node:assert/strict";
import test from "node:test";
import { box, look, storePage } from "./store-pages.mjs";

/**
 * Blinkit's place window as it was read on a signed-in phone on 24 December 2026: while it is open the store marks the
 * whole body as hidden for a screen reader, and the window itself is a child of that body. Names of elements and shapes
 * only, the words are ours. After the typing the results take the place of the saved rows and their heading. Two of them
 * have exactly our area's name: one with a sector before the city, one with three parts there. Not seen: which three,
 * and a guest's window.
 */
const target = { pin: "122002", locality: "DLF Phase 1, Gurgaon" };
const DETAIL = "Sector 26, Gurugram, Haryana, India";
const MARK = 'aria-hidden="true"';
const typedPlace = target.locality;
const OLD = "South City 2, Sector 50, Gurugram, Haryana 122018, India";
const saved = [
  ["Home", `Flat 3, DLF Phase 1, ${DETAIL}`],
  ["Parents", "Sector 50, Gurugram, Haryana, India"],
  ["Work", "Karol Bagh, New Delhi, Delhi, India"],
  ["Other", "Indiranagar, Bengaluru, Karnataka, India"],
];
const savedRow = ([name, rest], i) =>
  `<div data-saved class="AddressListItem__AddressItemWrapperItem-sc-1" ${box(12, 360 + i * 60, 351, 60)}><div class="AddressListItem__AddressItemWrapper-sc-2"><div class="AddressListItem__AddressIcon-sc-3"></div><div class="AddressListItem__AddressDetails-sc-4"><div class="AddressListItem__AddressLabel-sc-5" ${box(60, 360 + i * 60, 250, 20)}>${name}</div><div class="AddressListItem__AddressDetails-sc-6" ${box(60, 380 + i * 60, 250, 40)}>${rest}</div><div class="AddressListItem__AddressEditIcon-sc-7" ${box(320, 360 + i * 60, 30, 30)}></div></div></div></div>`;
const own = `<div data-own ${box(12, 325, 351, 275)}><div class="ChangeLocationV1__LocationListTitle-sc-1" ${box(12, 325, 351, 30)}>Your saved addresses</div><div class="address-container-v1" ${box(12, 360, 351, 240)}>${saved.map(savedRow).join("")}</div></div>`;
const result = (rest = DETAIL, i = 0, more = "", name = "DLF Phase 1") =>
  `<div data-result="${i}" ${more} class="LocationSearchList__LocationListContainer-sc-1" ${box(12, 324 + i * 75, 351, 70)}><div class="LocationSearchList__LocationDetailContainer-sc-2"><div class="LocationSearchList__LocationLabel-sc-3" ${box(12, 324 + i * 75, 351, 20)}>${name}</div><div ${box(12, 344 + i * 75, 351, 50)}>${rest}</div></div></div>`;
/** Four results as they were read; `between` is what the second one has before its city. */
const read = (between) =>
  result() +
  result(`${between}, Gurugram, Haryana, India`, 1) +
  result(DETAIL, 2, "", "DLF Phase 1 Market") +
  result(DETAIL, 3, "", "DLF Phase 1 Metro Station");

function blinkit({
  /** The account control has no words on a phone; elsewhere it may say "Login". */
  account = "<svg></svg>",
  list = own,
  /** The user's own rows go when the results come. */
  goes = true,
  results = result(),
  shown = "Karol Bagh, New Delhi, Delhi, India",
  /** The store lays its advert over everything in this look. */
  advert = 0,
  /** Marks on the window itself, and what else the page holds while it is open. */
  marks = "",
  beside = "",
  /** For how many looks the window slides up, slides away again, and the body keeps its mark after that. */
  up = 3,
  away = 3,
  stays = 0,
} = {}) {
  const page = storePage("blinkit", {
    handler: "[data-none]",
    shown: { place: shown },
    head: ({ place }) =>
      `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 274, 56)}><div class="LocationBar__Title-sc-2" ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" data-line ${box(10, 28, 170, 20)}>${place}</div></div><div class="ProfileButton__Container-sc-1" ${box(300, 0, 60, 56)}>${account}</div>`,
  });
  const { document } = page;
  const pressed = [];
  // A real browser finds nothing below the screen.
  const at = document.elementFromPoint;
  document.elementFromPoint = (x, y) => (y >= 844 ? null : at(x, y));
  const later = (n, run) => (n ? page.later(n, run) : run());
  const slide = (by) => {
    const sheet = document.querySelector("[role=dialog]");
    for (const el of [sheet, ...sheet.querySelectorAll("[data-box]")]) {
      const [left, top, ...size] = el.getAttribute("data-box").split(",");
      el.setAttribute("data-box", [left, Number(top) + by, ...size].join());
    }
  };
  document.querySelector("#bar").addEventListener("click", () => {
    pressed.push("bar");
    document.body.setAttribute("aria-hidden", "true");
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="ReactModalPortal"><div class="ReactModal__Overlay" ${box(0, 0, 390, 844)}><div class="ReactModal__Content LocationModal" role="dialog" aria-modal="true" ${marks} ${box(0, 160, 390, 684)}><div class="LocationMobileTopV1__Container-sc-1" ${box(0, 160, 390, 155)}><div data-gps class="LocationInputV1__LocationDetectButton-sc-2" ${box(12, 260, 351, 40)}>Use current location</div><div class="search__box"><input type="text" name="select-locality" autocomplete="off" class="LocationSearchBox__InputSelect-sc-3" placeholder="search delivery location" ${box(12, 206, 351, 41)}></div></div>${list}<div data-list ${box(12, 610, 351, 200)}></div></div></div></div>${beside}`,
    );
    slide(844);
    later(up, () => slide(-844));
    document.querySelector("input").addEventListener("input", () => {
      if (goes) document.querySelector("[data-own]")?.remove();
      document.querySelector("[data-list]").innerHTML = results;
    });
  });
  if (advert)
    page.later(advert, () =>
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div data-advert ${box(0, 0, 390, 844)}><div ${box(340, 20, 40, 40)}>×</div><div ${box(12, 400, 351, 40)}>Get The App</div></div>`,
      ),
    );
  document.addEventListener("click", ({ target }) => {
    if (target.closest("[data-gps]")) pressed.push("own location");
    if (target.closest("[data-advert]")) pressed.push("advert");
    if (target.closest("[data-saved]")) pressed.push("saved address");
    if (!target.closest("[data-result]")) return;
    pressed.push(`result ${target.closest("[data-result]").dataset.result}`);
    document.querySelector("[data-line]").textContent = [
      ...target.closest("[data-result]").querySelectorAll("[data-box]"),
    ]
      .map((el) => el.textContent)
      .join(", ");
    slide(844);
    later(away, () => {
      document.querySelector(".ReactModalPortal").remove();
      later(stays, () => document.body.removeAttribute("aria-hidden"));
    });
  });
  return {
    pressed,
    state: look(page, "blinkit", target),
    typed: document.querySelector("input")?.value,
    listed: document.querySelectorAll("[data-result]").length,
    /** The user taps a row and then "Done". */
    pick: (i) => {
      document.querySelector(`[data-result="${i}"]`).click();
      return look(page, "blinkit", { ...target, check: true, done: true });
    },
  };
}

const login = `<div class="ProfileButton__Text-sc-2" ${box(300, 0, 60, 56)}>Login</div>`;
const guest = { account: login, list: "", shown: OLD };
const elsewhere = "Block A, DLF Phase 1, Sector 26";
const streets = "Block A, Arjun Marg, Sector 26";

for (const [who, more] of [
  ["signed in", {}],
  ["a guest with an old place", guest],
])
  for (const [what, options] of [
    ["", {}],
    [" without the slide", { up: 0, away: 0 }],
    [", and the body keeps its mark for a while", { stays: 4 }],
    [
      ", and a second row has another area before the city",
      { results: read(elsewhere) },
    ],
  ])
    test(`Blinkit, ${who}, body marked as hidden: the result is pressed and the header proves it${what}`, () => {
      const { pressed, state } = blinkit({ ...more, ...options });
      assert.equal(state, "synced");
      assert.deepEqual(pressed, ["bar", "result 0"]);
    });

for (const [what, options] of [
  ["two rows can be our area", { results: read(streets) }],
  [
    "the saved rows stay beside the results",
    { goes: false, results: result(DETAIL, 4) },
  ],
  ["the saved rows stay and nothing is found", { goes: false, results: "" }],
  [
    "the results come under a heading of saved ones",
    {
      results: `<div ${box(12, 300, 351, 20)}>Your saved addresses</div>${result()}`,
    },
  ],
  ["no saved rows were seen before", { list: "" }],
  [
    "the result is one of the saved rows",
    {
      list: own.replace(
        "Karol Bagh, New Delhi, Delhi, India",
        `DLF Phase 1, ${DETAIL}`,
      ),
    },
  ],
  // Only the open window is read under the mark on the body. Any other mark keeps its meaning.
  ["the result is marked itself", { results: result(DETAIL, 0, MARK) }],
  [
    "the store's advert comes after the typing",
    { ...guest, results: "", advert: 14 },
  ],
])
  test(`Blinkit, body marked as hidden: our area is typed and the rest is the user's when ${what}`, () => {
    const { pressed, state, typed } = blinkit(options);
    assert.equal(typed, typedPlace);
    assert.equal(state, "manual");
    assert.deepEqual(pressed, ["bar"]);
  });

for (const [what, options] of [
  ["the window is marked itself", { marks: MARK }],
  [
    "another dialog is open",
    { beside: `<div role="dialog" ${box(0, 700, 390, 144)}>Login</div>` },
  ],
  ["the store's advert lies over the window", { advert: 3 }],
])
  test(`Blinkit, body marked as hidden: nothing is typed or pressed when ${what}`, () => {
    const { pressed, state, typed } = blinkit(options);
    assert.equal(typed, "");
    assert.equal(state, "manual");
    assert.deepEqual(pressed, ["bar"]);
  });

// Only the user can choose here: thriftto leaves the results open, and their own pick is proven by the header.
for (const [who, options] of [
  ["a guest with only an icon", { ...guest, account: undefined }],
  ["signed in, with two rows that fit", { results: read(streets) }],
])
  test(`Blinkit, ${who}: our area is typed, and the user's own pick is recognised after Done`, () => {
    const { pressed, state, typed, listed, pick } = blinkit({
      results: read(elsewhere),
      ...options,
    });
    assert.equal(state, "manual");
    assert.equal(typed, typedPlace);
    assert.equal(listed, 4);
    assert.deepEqual(pressed, ["bar"]);
    assert.equal(pick(0), "synced");
  });
test("Blinkit: another area that the user picks is not taken for ours after Done", () => {
  const { pick } = blinkit({
    ...guest,
    account: undefined,
    results: result(
      "Sector 43, Gurugram, Haryana, India",
      0,
      "",
      "DLF Phase 5",
    ),
  });
  assert.notEqual(pick(0), "synced");
});
