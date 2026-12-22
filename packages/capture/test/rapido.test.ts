import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import {
  type RapidoAnswer,
  type RapidoTrip,
  rapidoQuotes,
  readRapidoPage,
} from "../dist/rides/rapido.js";

const trip: RapidoTrip = {
  pickup: { name: "Koramangala", city: "Bengaluru" },
  drop: { name: "Indiranagar", city: "Bengaluru" },
};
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

function card(inner: string) {
  return file("fares").replace(
    '<div class="card-wrap selected"><div class="card-header-wrap"><div class="card-content item-selected">Bike Direct</div></div><div>₹ 77 - ₹ 90</div></div>',
    `<div class="card-wrap selected"><div class="card-header-wrap"><div class="card-content item-selected">Bike Direct</div></div>${inner}</div>`,
  );
}

test("saved fare page: ranges, places, Logout is not a login", () => {
  const data = ok(read(file("fares")));
  assert.equal(data.pickup, "Koramangala, Bengaluru, Karnataka, India");
  assert.equal(data.drop, "Indiranagar, Bengaluru, Karnataka, India");
  assert.deepEqual(
    data.vehicles.map((row) => [row.name, row.fare, row.etaMin]),
    [
      ["Cab XL", { kind: "range", from: 19700, to: 24000 }, null],
      ["Bike Direct", { kind: "range", from: 7700, to: 9000 }, null],
      ["Auto", { kind: "range", from: 15700, to: 17800 }, null],
      ["Cab Non AC", { kind: "range", from: 12600, to: 15300 }, null],
      ["Cab Premium", { kind: "range", from: 16400, to: 20100 }, null],
    ],
  );
  assert.equal(rapidoQuotes(read(file("fares")), trip).length, 5);
  assert.equal("bookable" in (data.vehicles[0] ?? {}), false);
});

test("service unavailable is changed, not closed", () => {
  assert.deepEqual(read(file("closed")), {
    state: "changed",
    code: "noService",
  });
  assert.deepEqual(rapidoQuotes(read(file("closed")), trip), []);
});

test("sign-in, mobile number and code pages ask the user; menu words do not", () => {
  assert.deepEqual(read(file("signin")), {
    state: "needs-user",
    why: "sign-in",
  });
  assert.deepEqual(read("<html><body>Enter your mobile number</body></html>"), {
    state: "needs-user",
    why: "sign-in",
  });
  assert.deepEqual(
    read("<html><body>Log in to Rapido Enter verification code</body></html>"),
    { state: "needs-user", why: "sign-in" },
  );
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

test("place match needs the same name and city", () => {
  const fares = file("fares");
  const quotes = (html: string, next: RapidoTrip = trip) =>
    rapidoQuotes(read(html), next);

  const otherCity = fares
    .replaceAll("Bengaluru", "Kochi")
    .replaceAll("Karnataka", "Kerala");
  assert.equal(read(otherCity).state, "ok");
  assert.deepEqual(quotes(otherCity), []);

  const short = fares
    .replace(
      'value="Koramangala, Bengaluru, Karnataka, India"',
      'value="Koramangala"',
    )
    .replace(
      'value="Indiranagar, Bengaluru, Karnataka, India"',
      'value="Indiranagar"',
    );
  assert.equal(read(short).state, "ok");
  assert.deepEqual(quotes(short), []);

  assert.equal(
    quotes(fares, {
      pickup: { name: "Koramangala", city: "Bangalore" },
      drop: { name: "Indiranagar", city: "Bangalore" },
    }).length,
    5,
  );

  assert.deepEqual(
    quotes(fares, {
      pickup: { name: "Indiranagar", city: "Bengaluru" },
      drop: { name: "Koramangala", city: "Bengaluru" },
    }),
    [],
  );

  assert.deepEqual(
    quotes(fares, {
      pickup: { name: "Koramangala Village", city: "Bengaluru" },
      drop: { name: "Indiranagar", city: "Bengaluru" },
    }),
    [],
  );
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

test("an emptied live field does not fall back to the value attribute", () => {
  const doc = parse(file("fares"));
  const pickup = doc.querySelector('input[name="pickup"]') as HTMLInputElement;
  pickup.setAttribute("value", "Koramangala, Bengaluru, Karnataka, India");
  Object.defineProperty(pickup, "value", {
    configurable: true,
    get: () => "",
  });
  assert.deepEqual(readRapidoPage(doc), {
    state: "changed",
    code: "emptyPlaces",
  });
});

test("half ranges, glued card text, promos and split amounts give no fare", () => {
  const cases: [string, FareQuoteFare][] = [
    ["<div>₹ 77 - ₹ </div>", null],
    ["<div>₹ 77 - 90</div>", null],
    ['<div class="old">₹ 97 - ₹ 120</div><div>₹ 77 - ₹ 90</div>', null],
    ["<div>₹ 77 - ₹ 90</div><div>5 mins</div>", null],
    ["<div>₹ 77</div><div>4 mins</div>", null],
    [
      '<div class="eta-indication">5 mins</div><div>₹ 77 - ₹ 90</div>',
      { kind: "range", from: 7700, to: 9000 },
    ],
    ["<div>₹ 20 off</div>", null],
    ["<div>₹ 77.90</div>", null],
    ["<div><s>₹ 77 - ₹ 90</s></div>", null],
    ["<div>₹ 12/km</div>", null],
    [
      "<div>₹ 77 - <span>₹ 90</span></div>",
      { kind: "range", from: 7700, to: 9000 },
    ],
    ["<div><span>₹ 77</span> - ₹ </div>", null],
    ["<div><span>₹ 77</span> - <span>90</span></div>", null],
    ["<div><span>₹ 77</span><span>.90</span></div>", null],
    ["<div><span>₹ 20</span> off</div>", null],
    ["<div>₹ 20</div><div>off</div>", null],
    ["<div>Save up to <span>₹ 50</span></div>", null],
    ["<div><b>₹ 30</b> cashback</div>", null],
    ["<div>Starting <span>₹ 30</span></div>", null],
    ["<div>₹ 77,90</div>", null],
    ["<div>₹ 7,7</div>", null],
    ["<div hidden>₹ 77 - ₹ 90</div>", null],
    ['<div style="display:none">₹ 77 - ₹ 90</div>', null],
  ];
  for (const [inner, fare] of cases) {
    const answer = read(card(inner));
    if (fare) {
      const bike = ok(answer).vehicles.find(
        (row) => row.name === "Bike Direct",
      );
      assert.deepEqual(bike?.fare, fare, inner);
    } else {
      assert.equal(answer.state, "ok", inner);
      if (answer.state === "ok") {
        const bike = answer.data.vehicles.find(
          (row) => row.name === "Bike Direct",
        );
        assert.equal(bike?.fare, null, inner);
        assert.equal(
          rapidoQuotes(answer, trip).some((row) => row.name === "Bike Direct"),
          false,
          inner,
        );
      }
    }
  }
  const promo = file("fares").replace(
    '<div class="cash-payment">Cash</div>',
    '<div class="card-wrap"><div class="card-content">Save up to ₹50</div></div><div class="cash-payment">Cash</div>',
  );
  assert.equal(ok(read(promo)).vehicles.length, 5);
  const withEta = read(
    card('<div class="eta-indication">5 mins</div><div>₹ 77 - ₹ 90</div>'),
  );
  assert.equal(
    ok(withEta).vehicles.find((row) => row.name === "Bike Direct")?.etaMin,
    5,
  );
});

type FareQuoteFare =
  | { kind: "exact"; paise: number }
  | { kind: "range"; from: number; to: number }
  | null;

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
