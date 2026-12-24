import assert from "node:assert/strict";
import { test } from "node:test";
import { readOla } from "../dist/rides/ola.js";
import {
  DROP,
  dialog,
  GREY,
  NO_SERVICE_BLOCK,
  olaPage,
  PICKUP,
  parse,
  ROWS,
  row,
  slot,
} from "./ola-page.ts";

const read = (page?: Parameters<typeof olaPage>[0]) =>
  readOla(parse(olaPage(page)));
const said = (answer: ReturnType<typeof readOla>) =>
  answer.state === "changed"
    ? answer.code
    : answer.state === "needs-user"
      ? answer.why
      : answer.state;

/** The bike's fare in rupees beside an auto that always has one. */
function bike(price: string) {
  const answer = read({ rows: row("Auto", slot("₹142")) + row("Bike", price) });
  assert.equal(answer.state, "ok", price);
  if (answer.state !== "ok") return;
  const [auto, found] = answer.data.fares;
  assert.deepEqual(auto?.fare, { from: 14200, to: 14200 }, price);
  assert.equal(found?.vehicle, "Bike");
  return found?.fare && [found.fare.from / 100, found.fare.to / 100];
}

test("reads vehicle, fare or range, wait and the page's two places from under the sheet", () => {
  assert.deepEqual(read(), {
    state: "ok",
    data: {
      pickup: PICKUP,
      drop: DROP,
      fares: [
        {
          id: "r1",
          vehicle: "Auto",
          fare: { from: 14200, to: 14200 },
          waitMin: 3,
        },
        {
          id: "r2",
          vehicle: "Bike",
          fare: { from: 6400, to: 8300 },
          waitMin: 1,
        },
        {
          id: "r3",
          vehicle: "Prime Sedan",
          fare: { from: 131000, to: 131000 },
          waitMin: null,
        },
      ],
    },
  });
});

test("only a slot that is in full one amount or one range is a fare", () => {
  for (const [words, fare] of [
    ["₹64", [64, 64]],
    [" ₹ 64 ", [64, 64]],
    ["₹64-83", [64, 83]],
    ["₹64 – ₹83", [64, 83]],
    ["₹1,064 - ₹1,183", [1064, 1183]],
    ["", null],
    ["From ₹64", null],
    ["₹64 onwards", null],
    ["₹64+", null],
    ["₹64*", null],
    ["₹64/km", null],
    ["₹20 off", null],
    ["₹64.50", null],
    ["₹6,4", null],
    ["₹064", null],
    ["₹64 -", null],
    ["₹64 83", null],
    ["₹83 - ₹64", null],
    ["₹64 - ₹83 - ₹99", null],
    ["₹7", null],
    ["₹20,001", null],
    ["₹६४", null],
    ["₹&#x202E;64", null],
    ["Rs 64", null],
    ["64", null],
    ["Surge", null],
  ] as const)
    assert.deepEqual(bike(slot(words)), fare, words);
});

test("an old, struck, hidden or joined amount is never the fare", () => {
  for (const price of [
    slot("<s>₹97</s>₹64"),
    slot("<s>₹97</s>"),
    slot("<del>₹97</del> ₹64"),
    slot('<span style="text-decoration:line-through">₹97</span>'),
    slot("₹6<b>4</b>"),
    slot("₹64<!-- -->4"),
    slot("₹64").replace("<span>₹", "<span hidden>₹"),
    slot("₹64").replace("<span>₹", '<span style="opacity:0">₹'),
    slot("₹64").replace("<span>₹", '<span dir="rtl">₹'),
    `<s>${slot("₹97")}</s>`,
    `<div style="text-decoration:line-through">${slot("₹97")}</div>`,
    // The slot itself with another part, a loose digit, or there twice.
    slot("₹97").replace("</span><span", "</span><span>₹64</span><span"),
    slot("₹64").replace("</span><span", "</span>4<span"),
    slot("₹64") + slot("₹83"),
    slot("₹64").replace("price", "price line-thru").replace("<span>", "<s>"),
    "<span>₹64</span>",
    "",
  ])
    assert.equal(bike(price), null, price);
  assert.equal(
    bike(
      slot("₹97").replace(
        'price">',
        'price" style="text-decoration:line-through">',
      ),
    ),
    null,
  );
});

test("one vehicle there twice, or without a readable name, has no fare", () => {
  const answer = read({
    rows:
      row("Auto", slot("₹142")) +
      row("Bike", slot("₹64")) +
      row("Bike", slot("₹83")) +
      row("₹20 off", slot("₹97")),
  });
  assert.equal(answer.state, "ok");
  if (answer.state === "ok")
    assert.deepEqual(
      answer.data.fares.map(({ vehicle, fare }) => [vehicle, !!fare]),
      [
        ["Auto", true],
        ["Bike", false],
        ["Bike", false],
        ["Unnamed ride", false],
      ],
    );
});

test("signed out is the header's own word, once the page knows and only without a price", () => {
  const rows = row("Auto") + row("Bike");
  assert.equal(said(read({ who: "out", rows })), "sign-in");
  // The list asks for a log-in before the page knows who is there.
  assert.equal(said(read({ who: "asking", rows })), "notDrawn");
  assert.equal(said(read({ who: "out" })), "ok");
});

test("nothing is said while rows or prices are still grey", () => {
  assert.equal(said(read({ rows: GREY })), "notDrawn");
  assert.equal(said(read({ rows: "" })), "notDrawn");
  assert.equal(
    said(read({ rows: ROWS + row("Mini", slot("₹97", true)) })),
    "notDrawn",
  );
  assert.equal(said(read({ who: "out", rows: GREY })), "notDrawn");
  assert.equal(
    said(readOla(parse("<html><body><ola-app></ola-app></body></html>"))),
    "notDrawn",
  );
});

test("no service, a check, a refusal and too many attempts each have their own answer", () => {
  assert.equal(said(read({ error: NO_SERVICE_BLOCK })), "noService");
  for (const [words, answer] of [
    ["Access Denied", "blocked"],
    ["Too many requests", "tooMany"],
    ["Verify you are human", "check"],
  ] as const) {
    assert.equal(
      said(readOla(parse(`<html><body><h1>${words}</h1></body></html>`))),
      answer,
    );
    assert.equal(said(read({ more: dialog(words) })), answer);
    assert.equal(said(read({ more: dialog(words, true) })), "ok");
  }
});

test("a page that isn't as expected gives no fare", () => {
  assert.equal(said(read({ when: "LATER" })), "notNow");
  assert.equal(said(read({ home: " hidden" })), "hidden");
  assert.equal(said(read({ pickup: "" })), "emptyPlaces");
  assert.equal(said(read({ drop: "Fern &#x202E;Park" })), "emptyPlaces");
  assert.equal(
    said(readOla(parse(olaPage().replaceAll("ola-location-input", "x-input")))),
    "noPlaces",
  );
  assert.equal(said(read({ more: "<ola-cabs></ola-cabs>" })), "twoLists");
});

test("a signed-in list without a fare says only counts and our own word for why", () => {
  for (const [rows, code] of [
    [row("Auto") + row("Bike"), "noFares-rows2-slots2-filled0-empty"],
    [
      row("Auto", slot("Lime 7")) + row("Bike"),
      "noFares-rows2-slots2-filled1-words",
    ],
    [row("Auto", ""), "noFares-rows1-slots0-filled0-noSlot"],
    [row("Auto", slot("<s>₹97</s>")), "noFares-rows1-slots1-filled1-parts"],
    [
      row("Auto", `<s>${slot("₹97")}</s>`),
      "noFares-rows1-slots1-filled1-otherSlot",
    ],
    [row("Auto", slot("₹7")), "noFares-rows1-slots1-filled1-range"],
    [
      row("Auto", slot("₹64")) + row("Auto", slot("₹83")),
      "noFares-rows2-slots2-filled2-twice",
    ],
  ] as const)
    assert.equal(said(read({ rows })), code);
});
