import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import {
  type RapidoAnswer,
  rapidoQuotes,
  readRapidoPage,
} from "../dist/rides/rapido.js";

const trip = { pickup: "Koramangala", drop: "Indiranagar" };
const file = (name: string) =>
  readFileSync(
    new URL(`./fixtures/rapido-${name}.html`, import.meta.url),
    "utf8",
  );
const parse = (html: string) => parseHTML(html).document as unknown as Document;
const read = (html: string) => readRapidoPage(parse(html));

function ok(answer: RapidoAnswer) {
  assert.equal(answer.state, "ok", JSON.stringify(answer));
  if (answer.state !== "ok") throw new Error("expected ok");
  return answer.data;
}

test("saved fare page: ranges, places, Logout is not a login", () => {
  const data = ok(read(file("fares")));
  assert.equal(data.pickup, "Koramangala, Bengaluru, Karnataka, India");
  assert.equal(data.drop, "Indiranagar, Bengaluru, Karnataka, India");
  assert.deepEqual(
    data.vehicles.map((row) => [row.name, row.fare, row.etaMin, row.bookable]),
    [
      ["Cab XL", { kind: "range", from: 19700, to: 24000 }, null, true],
      ["Bike Direct", { kind: "range", from: 7700, to: 9000 }, null, true],
      ["Auto", { kind: "range", from: 15700, to: 17800 }, null, true],
      ["Cab Non AC", { kind: "range", from: 12600, to: 15300 }, null, true],
      ["Cab Premium", { kind: "range", from: 16400, to: 20100 }, null, true],
    ],
  );
  assert.equal(rapidoQuotes(read(file("fares")), trip).length, 5);
});

test("no service is closed, and Logout still is not a login", () => {
  assert.deepEqual(read(file("closed")), { state: "closed", opensAt: null });
  assert.deepEqual(rapidoQuotes(read(file("closed")), trip), []);
});

test("sign-in sheet asks the user; menu words alone do not", () => {
  assert.deepEqual(read(file("signin")), {
    state: "needs-user",
    why: "sign-in",
  });
  const menu = file("fares");
  assert.match(menu, /Logout/);
  assert.match(menu, /My Rides/);
  assert.equal(read(menu).state, "ok");
});

test("changed page and a wrong trip give no fare", () => {
  assert.deepEqual(read(file("changed")), {
    state: "changed",
    code: "noSelect",
  });
  const other = file("fares").replace(
    "Koramangala, Bengaluru, Karnataka, India",
    "Koramangala Village, Bengaluru, Karnataka, India",
  );
  const answer = read(other);
  assert.equal(answer.state, "ok");
  assert.deepEqual(rapidoQuotes(answer, trip), []);
});

test("remove or rename each marker: no price", () => {
  const full = file("fares");
  const cuts = [
    full.replace('name="pickup"', 'name="from"'),
    full.replace('placeholder="Enter your pickup"', 'placeholder="Pickup"'),
    full.replace('name="drop"', 'name="to"'),
    full.replace(
      'placeholder="Where are you going?"',
      'placeholder="Destination"',
    ),
    full.replace("Select service", "Choose ride"),
    full.replace('class="select-service"', 'class="choose-ride"'),
    full.replace("Continue Booking", "Book now"),
    full.replace('class="next-button"', 'class="go-button"'),
    full.replaceAll("card-wrap", "ride-row"),
    full.replaceAll("card-content", "ride-name"),
    full.replace(
      'value="Koramangala, Bengaluru, Karnataka, India"',
      'value=""',
    ),
    full.replace(
      'value="Indiranagar, Bengaluru, Karnataka, India"',
      'value=""',
    ),
    full.replaceAll("₹", "Rs"),
  ];
  for (const html of cuts) {
    const answer = read(html);
    assert.notEqual(answer.state, "ok", html.slice(0, 80));
    assert.deepEqual(rapidoQuotes(answer, trip), []);
  }
});

test("struck-out prices, promos and per-km rates are never fares", () => {
  const full = file("fares");
  const struck = full.replace(
    "<div>₹ 77 - ₹ 90</div>",
    "<div><s>₹ 77 - ₹ 90</s></div>",
  );
  const struckAnswer = read(struck);
  assert.equal(struckAnswer.state, "ok");
  if (struckAnswer.state === "ok") {
    const bike = struckAnswer.data.vehicles.find(
      (row) => row.name === "Bike Direct",
    );
    assert.equal(bike?.fare, null);
  }
  const promo = full.replace(
    '<div class="cash-payment">Cash</div>',
    '<div class="card-wrap"><div class="card-content">Save up to ₹50</div></div><div class="cash-payment">Cash</div>',
  );
  assert.equal(ok(read(promo)).vehicles.length, 5);
  const perKm = full.replace("<div>₹ 77 - ₹ 90</div>", "<div>₹ 12/km</div>");
  const perKmAnswer = read(perKm);
  assert.equal(perKmAnswer.state, "ok");
  if (perKmAnswer.state === "ok") {
    const bike = perKmAnswer.data.vehicles.find(
      (row) => row.name === "Bike Direct",
    );
    assert.equal(bike?.fare, null);
    assert.equal(
      rapidoQuotes(perKmAnswer, trip).some((row) => row.name === "Bike Direct"),
      false,
    );
  }
});

test("via app keeps the fare and is not bookable here", () => {
  const html = file("fares").replace(
    "<div>₹ 197 - ₹ 240</div>",
    "<div>₹ 197 - ₹ 240 via app</div>",
  );
  const cab = ok(read(html)).vehicles.find((row) => row.name === "Cab XL");
  assert.deepEqual(cab?.fare, { kind: "range", from: 19700, to: 24000 });
  assert.equal(cab?.bookable, false);
});

test("fixtures hold no leftover ids, tokens, cookies, coordinates or personal data", () => {
  const dir = new URL("./fixtures/", import.meta.url);
  for (const name of readdirSync(dir).filter((n) => n.startsWith("rapido-"))) {
    const text = readFileSync(new URL(name, dir), "utf8");
    assert.doesNotMatch(text, /\b[6-9]\d{9}\b/);
    assert.doesNotMatch(
      text,
      /token|cookie|authorization|localStorage|sessionStorage/i,
    );
    assert.doesNotMatch(text, /\b(?:lat|lng|latitude|longitude)\b/i);
    assert.doesNotMatch(text, /\b\d{1,2}\.\d{3,}\b/);
    assert.doesNotMatch(text, /\bid="/i);
    assert.doesNotMatch(text, /_ngcontent|_nghost|deviceId|clevertap/i);
    assert.doesNotMatch(text, /storage\.googleapis\.com|[a-f0-9]{32}/i);
    assert.doesNotMatch(text, /\b\d{1,4}\s+\w+\s+(street|road)\b/i);
  }
});
