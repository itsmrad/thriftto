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
}) {
  const page = storePage("blinkit", {
    handler: "[data-none]",
    shown: { place: KAROL },
    head: ({ place }) =>
      `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div class="LocationBar__Title-sc-2" ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" data-line ${box(10, 28, 170, 20)}>${place}</div></div>${account && `<div class="ProfileButton__Text-sc-1" ${box(300, 10, 80, 30)}>${account}</div>`}`,
  });
  const { document } = page;
  const pressed = [];
  document.querySelector("#bar").addEventListener("click", () => {
    if (document.querySelector("[data-sheet]")) return;
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="ReactModalPortal" data-sheet><div class="LocationDropDown__LocationModal-sc-1" role="dialog" aria-modal="true" ${box(0, 60, 390, 780)}><input type="text" name="select-locality" class="LocationSearchBox__InputSelect-sc-3" placeholder="search delivery location" ${box(10, 110, 370, 40)}>${own}<div data-list ${box(10, 300, 370, 400)}></div></div></div>`,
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
    const hit = target.closest("[data-saved],[data-result]");
    if (!hit) return;
    pressed.push(hit.matches("[data-saved]") ? "saved address" : "result");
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
for (const [account, own, state, expected] of [
  ["My Account", "", "manual", []],
  [
    "My Account",
    row("saved", "Karol Bagh", "New Delhi, Delhi, India", 200),
    "synced",
    ["result"],
  ],
  ["Login", "", "synced", ["result"]],
])
  test(`Blinkit with "${account}" and ${own ? "a list of their own" : "no list"} before the typing: a new row ${expected.length ? "is pressed" : "is left to the user"}`, () => {
    const { page, pressed } = signedIn({ results: result, own, account });
    assert.equal(look(page, "blinkit"), state);
    assert.deepEqual(pressed, expected);
  });
