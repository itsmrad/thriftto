import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { RideAnswer } from "../dist/rides/answer.js";
import { readRapido } from "../dist/rides/rapido.js";
import {
  card,
  DROP,
  FULL,
  farePage,
  header,
  NO_SERVICE_PAGE,
  OLD_CASES,
  OTHERS,
  PICKUP,
  PRICE,
  pageWith,
  parse,
  type Shown,
  TARGET,
  WAITING,
} from "./ride-page.ts";

const read = (html: string) => readRapido(parse(html));
const code = (html: string) => {
  const answer = read(html);
  return answer.state === "changed" ? answer.code : answer.state;
};

/** Every fare the page gave for a vehicle, in rupees. */
function faresOf(answer: RideAnswer, vehicle: string): Shown[] {
  if (answer.state !== "ok") return [];
  return answer.data.fares
    .filter((row) => row.vehicle === vehicle && row.fare)
    .map((row) => row.fare && [row.fare.from / 100, row.fare.to / 100]);
}

/** The target gives the fare a person sees, or none; the other vehicles keep theirs, or none. */
function neverWrong(answer: RideAnswer, shown: Shown, what: string) {
  for (const fare of faresOf(answer, TARGET))
    assert.deepEqual(fare, shown, what);
  for (const [name, , theirs] of OTHERS)
    for (const fare of faresOf(answer, name))
      assert.deepEqual(fare, theirs, `${name} beside ${what}`);
  if (answer.state === "ok")
    for (const row of answer.data.fares)
      if (![TARGET, ...OTHERS.map(([name]) => name)].includes(row.vehicle))
        assert.equal(row.fare, null, `${row.vehicle} beside ${what}`);
}

test("reads every vehicle's range from a whole page", () => {
  assert.deepEqual(read(FULL), {
    state: "ok",
    data: {
      pickup: PICKUP,
      drop: DROP,
      fares: [
        ["1", "Big Cab", 131000, 138500],
        ["2", TARGET, 6400, 8300],
        ["3", "Auto", 14300, 16900],
      ].map(([id, vehicle, from, to]) => ({
        id: `r${id}`,
        vehicle,
        fare: { from, to },
        waitMin: null,
      })),
    },
  });
});

test("no card that ever gave a wrong fare gives one", () => {
  for (const [html, shown] of OLD_CASES)
    neverWrong(read(pageWith(html)), shown, html);
});

test("a doubtful fare stays on the list without an amount, and spoils no other", () => {
  for (const html of [
    card(TARGET, "<div>₹ 64</div><div>4</div>"),
    card(TARGET, "<div>₹ 20 off</div>"),
    card(TARGET, ""),
    `<div class="card-wrap">${header(TARGET)}<div>₹ 97</div></div><div class="tag">Pay ₹ 64</div>`,
  ]) {
    const answer = read(pageWith(html));
    assert.equal(answer.state, "ok", html);
    if (answer.state !== "ok") continue;
    assert.deepEqual(
      answer.data.fares.map((row) => [row.vehicle, row.fare !== null]),
      [
        ["Big Cab", true],
        [TARGET, false],
        ["Auto", true],
      ],
      html,
    );
  }
  assert.equal(
    code(farePage(card(TARGET, "<div>₹ 20 off</div>"))),
    "noFares",
    "none readable",
  );
});

const INSERTS = [
  "2",
  ".5",
  ",000",
  "off",
  "₹",
  "₹ 20",
  " ",
  "\u200b",
  "\u00ad",
  "\u202e",
  "<b></b>",
  "<b>2</b>",
  "<b>4 mins</b>",
  "<b>₹ 20</b>",
  '<b class="eta-indication">4 mins</b>',
  '<b class="card-header-wrap">2</b>',
  "<b hidden>2</b>",
  '<b style="display:none">2</b>',
  "<br>",
  "<!--2-->",
];

test("nothing put at any place in a price makes another fare out of it", () => {
  let reads = 0;
  for (const [text, shown] of [
    ["₹ 64", [64, 64]],
    ["₹ 1,234", [1234, 1234]],
    [PRICE, [64, 83]],
  ] as [string, Shown][])
    for (let i = 0; i <= text.length; i++)
      for (const insert of INSERTS) {
        const next = text.slice(0, i) + insert + text.slice(i);
        const answer = read(pageWith(card(TARGET, `<div>${next}</div>`)));
        reads++;
        // A digit typed into the one text is that page's own, other amount.
        if (/^[2.,]/.test(insert)) {
          const plain = next.match(/^₹ (\d[\d,]*)(?: - ₹ (\d[\d,]*))?$/);
          const [from, to] = [plain?.[1], plain?.[2] ?? plain?.[1]].map((n) =>
            Number(n?.replaceAll(",", "")),
          );
          neverWrong(answer, plain ? [from ?? 0, to ?? 0] : null, next);
        } else neverWrong(answer, shown, next);
      }
  assert.equal(reads, 25 * INSERTS.length);
});

test("text cut in pieces, or with a piece taken out, is no fare", () => {
  for (let i = 1; i < PRICE.length; i++) {
    const doc = parse(FULL);
    const price = doc.querySelectorAll(".card-wrap > div:last-child")[1];
    assert.ok(price);
    price.replaceChildren(PRICE.slice(0, i), PRICE.slice(i));
    assert.deepEqual(faresOf(readRapido(doc), TARGET), [], `${i}`);
    const gone = doc.createElement("b");
    price.replaceChildren(PRICE.slice(0, i), gone, "2", PRICE.slice(i));
    gone.remove();
    assert.deepEqual(faresOf(readRapido(doc), TARGET), [], `${i} removed`);
  }
});

test("an amount in any other part of a card leaves its fare unread", () => {
  const count = parse(FULL)
    .querySelectorAll(".card-wrap")[1]
    ?.querySelectorAll("*").length;
  assert.ok(count);
  for (const amount of ["₹ 20", "₹20", "Rs 20", "20", "₹ 64 - ₹ 83"])
    for (let i = -1; i <= count; i++)
      for (const where of [
        "beforebegin",
        "afterbegin",
        "beforeend",
        "afterend",
      ] as const)
        for (const html of [amount, `<div>${amount}</div>`]) {
          const doc = parse(FULL);
          const bike = doc.querySelectorAll(".card-wrap")[1];
          assert.ok(bike);
          const parts = [
            bike,
            ...bike.querySelectorAll("*"),
            bike.nextElementSibling as Element,
          ];
          const at = parts[i + 1];
          if (!at || at.tagName === "IMG") continue;
          at.insertAdjacentHTML(where, html);
          assert.deepEqual(
            faresOf(readRapido(doc), TARGET),
            [],
            `${html} ${where} ${at.className}`,
          );
        }
});

test("hidden, struck or turned text is no fare, wherever that is said", () => {
  for (const [name, value] of [
    ["hidden", ""],
    ["style", "display: none"],
    ["style", "visibility:hidden"],
    ["style", "opacity:0"],
    ["style", "text-decoration: line-through"],
    ["style", "font-size:0"],
    ["dir", "rtl"],
  ] as const) {
    const doc = parse(FULL);
    const price = doc.querySelectorAll(".card-wrap > div:last-child")[1];
    for (let el = price; el; el = el.parentElement ?? undefined) {
      const before = el.getAttribute(name);
      el.setAttribute(name, value);
      assert.deepEqual(
        faresOf(readRapido(doc), TARGET),
        [],
        `${name}=${value} on ${el.tagName} ${el.className}`,
      );
      if (before === null) el.removeAttribute(name);
      else el.setAttribute(name, before);
    }
    assert.deepEqual(faresOf(readRapido(doc), TARGET), [[64, 83]]);
  }
});

test("a mark of the page gone or there twice: no fares, with a reason", () => {
  for (const [from, to] of [
    ['name="pickup"', 'name="from"'],
    ['name="drop"', 'name="to"'],
    [`value="${PICKUP}"`, 'value=""'],
    [`value="${DROP}"`, ""],
    ["Select service", "Choose"],
    ['class="select-service"', ""],
    ["Continue Booking", "Go"],
    ['class="next-button"', ""],
    ["fare-estimate-wrapper", ""],
    ["</body>", `<div class="fare-estimate-wrapper"></div></body>`],
    ["</body>", `${card("Coins", "<div>₹ 25</div>")}</body>`],
    ["</body>", `<input name="pickup" value="Elsewhere"></body>`],
    [
      '<div class="select-service">',
      '<p>Fares are ₹ 20 more now</p><div class="select-service">',
    ],
  ] as const) {
    const html = FULL.replace(from, to);
    assert.notEqual(html, FULL);
    const answer = read(html);
    assert.equal(answer.state, "changed", from);
    assert.match(answer.state === "changed" ? answer.code : "", /^[a-zA-Z]+$/);
  }
  assert.equal(code(FULL.replaceAll("card-wrap", "row")), "otherAmount");
});

test("waiting, no service, sign-in, a check and a refusal each say so", () => {
  assert.equal(code(WAITING), "notDrawn");
  assert.equal(code("<html><body></body></html>"), "notDrawn");
  assert.equal(code(NO_SERVICE_PAGE), "noService");
  for (const words of [
    "Enter your mobile number",
    "Enter verification code",
    "Log in to continue: enter your phone number",
  ])
    assert.deepEqual(read(FULL.replace("</body>", `<p>${words}</p></body>`)), {
      state: "needs-user",
      why: "sign-in",
    });
  for (const words of ["Verify you are human", "Solve the captcha"])
    assert.deepEqual(read(`<html><body>${words}</body></html>`), {
      state: "needs-user",
      why: "check",
    });
  const saying = (words: string) =>
    FULL.replace("</body>", `<p>${words}</p></body>`);
  assert.equal(code(saying("Too many attempts. Try later.")), "tooMany");
  assert.equal(code(saying("Too many requests")), "tooMany");
  assert.equal(code(saying("Access Denied")), "blocked");
});

test("Logout in the menu is no sign of a sign-in", () => {
  assert.match(FULL, /Logout/);
  assert.equal(read(FULL).state, "ok");
  assert.equal(read(FULL.replace("<div>Logout</div>", "")).state, "ok");
});

// The real saved page isn't in this public repo: name its folder to run this one.
const saved = process.env.THRIFTTO_SAVED_RIDES;
/** What the page shows, kept beside it: [vehicle, from, to]. */
const savedFares = `${saved}/rapido-fares.expected.json`;
/** Its own words that the reader must look for. */
const MARKS =
  /Select service|Continue Booking|no services are found for this route/g;
test("the made-up page holds no other words and no fare of the saved ones", {
  skip: !saved || !existsSync(saved),
}, () => {
  const names = readdirSync(saved ?? "").filter((name) => /rapido/.test(name));
  assert.ok(names.length > 1);
  const theirs = names
    .filter((name) => !/bundle|json$/.test(name))
    .map((name) => readFileSync(`${saved}/${name}`, "utf8"))
    .join("\n");
  const own = readFileSync(new URL("ride-page.ts", import.meta.url), "utf8");
  const texts = [
    ...(FULL + NO_SERVICE_PAGE).matchAll(/>([^<>]+)<|placeholder="([^"]+)"/g),
    ...own.matchAll(/(₹ [\d,]+ - ₹ [\d,]+)/g),
  ].map(([, text, placeholder]) =>
    (text ?? placeholder ?? "").replace(MARKS, "").trim(),
  );
  assert.ok(texts.length > 20);
  for (const text of texts)
    if (/\S\s+\S/.test(text)) assert.ok(!theirs.includes(text), text);
});
const savedPages = ["rapido-fares.html", "r5-real/fares-fares.html"].map(
  (name) => `${saved}/${name}`,
);
test("the saved real page gives its five ranges", {
  skip: !saved || ![savedFares, ...savedPages].every(existsSync),
}, () => {
  const expected = JSON.parse(readFileSync(savedFares, "utf8"));
  assert.equal(expected.length, 5);
  for (const file of savedPages) {
    const doc = parse(readFileSync(file, "utf8"));
    for (const input of doc.querySelectorAll("input"))
      if (!input.value) input.setAttribute("value", "A place, Bengaluru");
    const answer = readRapido(doc);
    assert.equal(answer.state, "ok", JSON.stringify(answer));
    if (answer.state !== "ok") continue;
    assert.deepEqual(
      answer.data.fares.map(({ vehicle, fare }) => [
        vehicle,
        fare && fare.from / 100,
        fare && fare.to / 100,
      ]),
      expected,
    );
  }
});
