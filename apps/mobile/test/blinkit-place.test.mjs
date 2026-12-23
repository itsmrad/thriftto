import assert from "node:assert/strict";
import test from "node:test";
import { box, look, storePage } from "./store-pages.mjs";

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
  stuck = false,
  manual = "opens",
  slow = 0,
} = {}) {
  const page = storePage("blinkit", {
    handler: "[data-none]",
    shown: { place: shown },
    head,
    extra: (asks ? popup : "") + (offers ? offer : ""),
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
        .map(([name, rest], i) => row(name, rest, 200 + i * 70))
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
    open();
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
    if (manual === "opens") open();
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
    "a box with the offer that is part of the page",
    `<div ${box(0, 0, 390, 844)}><div class="LocationBar__Other"></div>${offer.replace("Download the app now", "")}<p>Download the app now</p></div>`,
  ],
])
  test(`Continue on web in ${where} is not pressed`, () => {
    const { page, pressed } = blinkit({ asks: true });
    page.document.body.insertAdjacentHTML("beforeend", html);
    assert.equal(look(page, "blinkit"), "manual");
    assert.ok(!pressed.includes("web"));
  });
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
  ["nothing", []],
])
  test(`Blinkit: a list with ${name} gets no press`, () => {
    const { page, pressed } = blinkit({ shown: KAROL, rows });
    assert.equal(look(page, "blinkit"), "manual");
    assert.deepEqual(pressed, ["bar"]);
  });
test("Blinkit: a sector's name with something between it and the city may be another one", () => {
  const { page, pressed } = blinkit({
    shown: KAROL,
    rows: [["Sector 5", "IMT Manesar, Gurugram, Haryana, India"]],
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
  const { page } = blinkit({ slow: 1, after: KAROL });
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
const header = (shown) => {
  const { page, pressed } = blinkit({ shown });
  const state = look(page, "blinkit", { check: true, done: true });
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
