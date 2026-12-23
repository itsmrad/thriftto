import assert from "node:assert/strict";
import test from "node:test";
import { box, look, storePage } from "./store-pages.mjs";

/** Signed in: Blinkit's list holds the user's saved places, under a heading, before anything is typed. */
const DETAIL = "Sector 43, Gurugram, Haryana, India";
const KAROL = "Karol Bagh, New Delhi, Delhi, India";
const row = (kind, name, rest, top) =>
  `<div data-${kind} class="LocationSearchList__LocationListContainer-sc-1" ${box(10, top, 370, 60)}><div class="LocationSearchList__LocationDetailContainer-sc-2"><div class="LocationSearchList__LocationLabel-sc-3" ${box(10, top, 370, 20)}>${name}</div><div ${box(10, top + 20, 370, 40)}>${rest}</div></div></div>`;
const saved = `<div data-own ${box(10, 160, 370, 120)}><div ${box(10, 160, 370, 30)}>Your saved addresses</div>${row("saved", "DLF Phase 5", DETAIL, 200)}</div>`;

function signedIn({
  results,
  late = 0,
  stays = true,
  own = saved,
  ownLate,
  account = "",
  /** The user's own list loads so many looks after the window has opened. */
  loads = 0,
  /** A second part of it, and the look in which that loads. */
  more = "",
  moreAt = 0,
  shown = KAROL,
  /** What the window shows after a row was pressed, in place of closing. */
  left = "",
}) {
  const page = storePage("blinkit", {
    handler: "[data-none]",
    shown: { place: shown },
    head: ({ place }) =>
      `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div class="LocationBar__Title-sc-2" ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" data-line ${box(10, 28, 170, 20)}>${place}</div></div>${account && (account === "icon" ? `<div class="ProfileButton__Container-sc-1" ${box(300, 10, 40, 40)}><svg></svg></div>` : `<div class="ProfileButton__Text-sc-1" ${box(300, 10, 80, 30)}>${account}</div>`)}`,
  });
  const { document } = page;
  const pressed = [];
  document.querySelector("#bar").addEventListener("click", () => {
    if (document.querySelector("[data-sheet]")) return;
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="ReactModalPortal" data-sheet><div class="LocationDropDown__LocationModal-sc-1" role="dialog" aria-modal="true" ${box(0, 60, 390, 780)}><input type="text" name="select-locality" class="LocationSearchBox__InputSelect-sc-3" placeholder="search delivery location" ${box(10, 110, 370, 40)}>${loads ? "" : own}<div data-list ${box(10, 300, 370, 400)}></div></div></div>`,
    );
    if (loads)
      page.later(loads, () =>
        document
          .querySelector("[data-list]")
          ?.insertAdjacentHTML("beforebegin", own),
      );
    if (more)
      page.later(moreAt, () =>
        document
          .querySelector("[data-list]")
          ?.insertAdjacentHTML("beforebegin", more),
      );
    document.querySelector("input").addEventListener("input", () => {
      const show = () => {
        if (!stays) document.querySelector("[data-own]")?.remove();
        const list = document.querySelector("[data-list]");
        if (list) list.innerHTML = (ownLate ?? "") + results;
      };
      if (late) page.later(late, show);
      else show();
    });
  });
  document.addEventListener("click", ({ target }) => {
    if (target.closest("[data-deliver]")) pressed.push("Deliver here");
    const hit = target.closest("[data-saved],[data-result]");
    if (!hit) return;
    pressed.push(hit.matches("[data-saved]") ? "saved address" : "result");
    if (left) {
      document.querySelector("[role=dialog]").innerHTML = left;
      return;
    }
    document.querySelector("[data-sheet]").remove();
    document.querySelector("[data-line]").textContent =
      `DLF Phase 5, ${DETAIL}`;
  });
  return { page, pressed };
}
const result = row("result", "DLF Phase 5", DETAIL, 400);

test("Blinkit, no saved address: the search result is pressed", () => {
  const { page, pressed } = signedIn({ results: result, own: "" });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["result"]);
});
for (const [what, options] of [
  ["the search finds nothing", { results: "" }],
  ["the results come late", { results: result, late: 6, stays: false }],
  [
    "the results show another place",
    { results: row("result", "DLF Phase 5 Market", DETAIL, 400) },
  ],
])
  test(`Blinkit, signed in: a saved address is not pressed when ${what}`, () => {
    const { page, pressed } = signedIn(options);
    look(page, "blinkit");
    assert.ok(!pressed.includes("saved address"), pressed.join());
  });

test("Blinkit, signed in: the result is pressed beside saved places of another area", () => {
  const { page, pressed } = signedIn({
    results: result,
    own: row("saved", "Karol Bagh", "New Delhi, Delhi, India", 200),
  });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["result"]);
});
for (const [what, ownLate] of [
  ["stands under a heading", saved],
  [
    "stands in one list with its heading",
    `<div ${box(10, 160, 370, 30)}>Recent places</div>${row("saved", "DLF Phase 5", DETAIL, 200)}`,
  ],
  [
    "stands under a heading in a box of its own",
    `<div><div ${box(10, 160, 370, 30)}><span>Recent locations (3)</span></div><div>${row("saved", "DLF Phase 5", DETAIL, 200)}</div></div>`,
  ],
  ...["Previously used", "Address book"].map((heading) => [
    `stands under "${heading}"`,
    `<div><div ${box(10, 160, 370, 30)}>${heading}</div>${row("saved", "DLF Phase 5", DETAIL, 200)}</div>`,
  ]),
  [
    "is called Home",
    row("saved", "DLF Phase 5", DETAIL, 200).replace(
      "><div",
      `><div ${box(10, 180, 370, 20)}>Home</div><div`,
    ),
  ],
])
  test(`Blinkit, signed in: a saved address that comes only after the typing and ${what} is not pressed`, () => {
    const { page, pressed } = signedIn({ results: "", own: "", ownLate });
    look(page, "blinkit");
    assert.deepEqual(pressed, []);
  });

// A saved place that loads only after the typing, with no heading and no label, looks like a result.
// While places from before the typing still stand there, more of them may come.
const other = `<div data-own ${box(10, 160, 370, 60)}>${row("saved", "Karol Bagh", "New Delhi, Delhi, India", 160)}</div>`;
for (const [account, before, own, stays, state, expected] of [
  ["My Account", "no list", "", true, "manual", []],
  ["My Account", "a list that stays", other, true, "manual", []],
  [
    "My Account",
    "a list that the results replace",
    other,
    false,
    "synced",
    ["result"],
  ],
  ["Login", "no list", "", true, "synced", ["result"]],
  ["Login", "a list that stays", other, true, "synced", ["result"]],
])
  test(`Blinkit with "${account}" and ${before} before the typing: a new row ${expected.length ? "is pressed" : "is left to the user"}`, () => {
    const { page, pressed } = signedIn({
      results: result,
      own,
      stays,
      account,
    });
    assert.equal(look(page, "blinkit"), state);
    assert.deepEqual(pressed, expected);
  });

// A phone's header may show only an icon, to a guest and to a signed-in user: nobody can tell.
const alone = row("saved", "DLF Phase 5", DETAIL, 200);
const market = row("result", "DLF Phase 5 Market", DETAIL, 470);
for (const [what, options, state, expected] of [
  ["a new row is left to the user", { results: result, own: "" }, "manual", []],
  [
    "a list of their own that loads a little late is waited for, and not pressed",
    { results: market, own: alone, loads: 5 },
    "manual",
    [],
  ],
  [
    "while that list stays, a new row is left to the user",
    { results: result, own: other, loads: 5 },
    "manual",
    [],
  ],
  [
    "a result that replaces that list is pressed",
    { results: result, own: other, loads: 5, stays: false },
    "synced",
    ["result"],
  ],
  ...[
    ["finds nothing", { results: "" }],
    ["is slow", { results: result, late: 12 }],
  ].map(([search, options]) => [
    `one of their places is there from the start, a second one that loads after the typing is not pressed when the search ${search}`,
    {
      ...options,
      own: other,
      more: row("saved", "DLF Phase 5", DETAIL, 230),
      moreAt: 5,
    },
    "manual",
    [],
  ]),
  ...[3, 6, 10].map((moreAt) => [
    `a second part of their list that loads at look ${moreAt} is not pressed`,
    {
      results: market,
      own: other,
      loads: 2,
      more: row("saved", "DLF Phase 5", DETAIL, 230),
      moreAt,
    },
    "manual",
    [],
  ]),
])
  test(`Blinkit with only an account icon: ${what}`, () => {
    const { page, pressed } = signedIn({ ...options, account: "icon" });
    assert.equal(look(page, "blinkit"), state);
    assert.deepEqual(pressed, expected);
  });

test("Blinkit: a placeholder without words is no list of their own", () => {
  const { page, pressed } = signedIn({
    results: "",
    own: row("empty", "", "", 200),
    ownLate: alone,
    account: "My Account",
  });
  assert.equal(look(page, "blinkit"), "manual");
  assert.deepEqual(pressed, []);
});

test("Blinkit: the old place in the header may be a neighbour with a longer name", () => {
  const { page, pressed } = signedIn({
    results: result,
    own: "",
    shown: `DLF Phase 5 Market, ${DETAIL}`,
  });
  assert.equal(look(page, "blinkit"), "synced");
  assert.deepEqual(pressed, ["result"]);
});

test("Blinkit: under a heading of saved addresses that stays above the results, nothing is pressed", () => {
  const { page, pressed } = signedIn({
    results: result,
    own: `<div><div ${box(10, 160, 370, 30)}>Your saved addresses</div>${row("saved", "Karol Bagh", "New Delhi, Delhi, India", 200)}</div>`,
  });
  assert.equal(look(page, "blinkit"), "manual");
  assert.deepEqual(pressed, []);
});

test("Blinkit: a button on a saved address that is left after our row is not pressed", () => {
  const { page, pressed } = signedIn({
    results: result,
    own: "",
    left: `<div ${box(10, 200, 370, 100)}><p ${box(10, 200, 370, 30)}>Asha, Flat 3, Karol Bagh</p><button type="button" data-deliver ${box(10, 240, 200, 40)}>Deliver here</button></div>`,
  });
  assert.equal(look(page, "blinkit"), "manual");
  assert.deepEqual(pressed, ["result"]);
});
