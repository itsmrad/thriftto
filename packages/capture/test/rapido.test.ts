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

test("a place is name, city, then only state, PIN and India", () => {
  const quotes = (page: string, name = "Koramangala", city = "Bengaluru") =>
    rapidoQuotes(
      read(
        file("fares").replace("Koramangala, Bengaluru, Karnataka, India", page),
      ),
      { pickup: { name, city }, drop: trip.drop },
    ).length;

  for (const page of [
    "Koramangala, Bengaluru, Karnataka, India",
    "Koramangala, Bangalore, Karnataka, India",
    "Koramangala, Bengaluru",
    "Koramangala, Bengaluru, Karnataka 560034, India",
    "Koramangala, Bengaluru, Karnataka, 560034, India",
  ])
    assert.equal(quotes(page), 5, page);
  assert.equal(
    quotes("Koramangala, Bengaluru, Karnataka, India", undefined, "Bangalore"),
    5,
  );

  assert.equal(
    quotes(
      "Shivaji Nagar, Baramati, Pune, Maharashtra",
      "Shivaji Nagar",
      "Pune",
    ),
    0,
  );
  assert.equal(
    quotes("Shivaji Nagar, Pune, Baramati, India", "Shivaji Nagar", "Pune"),
    0,
  );
  for (const page of [
    "Koramangala, Mysuru, Karnataka, India",
    "Koramangala, Bengaluru Road, Hosur, Tamil Nadu, India",
    "Koramangala, Bengaluru Nagar, Hosur, Tamil Nadu, India",
    "Koramangala, Karnataka, India",
    "Koramangala, 5th Block, Bengaluru, Karnataka, India",
    "Koramangala, Bengaluru, Anekal, Karnataka, India",
    "Koramangala, Bengaluru, India, Karnataka",
    "Koramangala, Bengaluru, 560034, Karnataka",
    "Bengaluru, Koramangala, Karnataka, India",
  ])
    assert.equal(quotes(page), 0, page);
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
    ["<div>₹ 77 - <span>₹ 90</span></div>", null],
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
    ["<div>₹ 77</div><div>4</div>", null],
    ["<div>₹ 77 - ₹ 90</div><div>4</div>", null],
    ["<div>₹ 77<sup>90</sup></div>", null],
    ["<div>₹ 77 - ₹ 90<sup>50</sup></div>", null],
    ['<div>₹ 77 - ₹ 90</div><span aria-hidden="true">0</span>', null],
    ["<s>₹ 97 - </s>₹ 90", null],
    ['<div class="price-prior-discount">₹ 97</div>', null],
    ['<div class="d-none">₹ 97 - ₹ 120</div>', null],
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
  const badEta = read(
    card('<div class="eta-indication">1 hr 5 mins</div><div>₹ 77 - ₹ 90</div>'),
  );
  assert.equal(
    ok(badEta).vehicles.find((row) => row.name === "Bike Direct")?.etaMin,
    null,
  );
  const rangeEta = read(
    card('<div class="eta-indication">12-15 mins</div><div>₹ 77 - ₹ 90</div>'),
  );
  assert.equal(
    ok(rangeEta).vehicles.find((row) => row.name === "Bike Direct")?.etaMin,
    null,
  );
});

test("insertions at every fare boundary never change the amount", () => {
  const doc = parse(file("fares"));
  const price = doc.querySelector(".card-wrap.selected > div:last-child");
  assert.ok(price);
  const fare = () =>
    ok(readRapidoPage(doc)).vehicles.find((row) => row.name === "Bike Direct")
      ?.fare;
  const cases: [string, FareQuoteFare][] = [
    ["₹ 77", { kind: "exact", paise: 7700 }],
    ["₹ 1,234", { kind: "exact", paise: 123400 }],
    ["₹ 77 - ₹ 90", { kind: "range", from: 7700, to: 9000 }],
  ];
  const inserts = [
    "<b></b>",
    "<b>4 mins</b>",
    "<b>2</b>",
    "<b>₹</b>",
    '<b class="eta-indication">4 mins</b>',
    '<b class="card-header-wrap">2</b>',
    '<b class="eta-indication">4 mins</b>2',
    '<b class="card-header-wrap">2</b>2',
    "<br>",
    "<b hidden>2</b>",
    '<b style="display:none">2</b>',
    "<!--2-->",
    " ",
    "\n",
    "\u200b",
    "\u00ad",
  ];
  for (const [text, expected] of cases) {
    price.textContent = text;
    assert.deepEqual(fare(), expected, text);
    for (let i = text.length; i >= 0; i--) {
      const left = text.slice(0, i);
      const right = text.slice(i);
      for (const insert of inserts) {
        price.innerHTML = left + insert + right;
        const actual = fare();
        if (actual !== null)
          assert.deepEqual(actual, expected, price.innerHTML);
      }
      price.replaceChildren(left, doc.createTextNode("2"), right);
      assert.equal(fare(), null, `${text} with a separate digit at ${i}`);
      price.replaceChildren(left, right);
      assert.deepEqual(
        fare(),
        left && right ? null : expected,
        `${text} at ${i}`,
      );
    }
  }
});

test("card mutations keep the original fare or give none", () => {
  const original: FareQuoteFare = { kind: "range", from: 7700, to: 9000 };
  const price = "<div>₹ 77 - ₹ 90</div>";
  const inserts: [string, string, string][] = [
    ["digit", "4", "<span>4</span>"],
    ["word", "off", "<span>off</span>"],
    ["amount", "₹ 20", "<span>₹ 20</span>"],
    ["hidden", "<span hidden>4</span>", "<span hidden>4</span>"],
    ["sup", "<sup>4</sup>", "<sup>4</sup>"],
  ];
  const same = (fare: FareQuoteFare) =>
    fare === null ||
    (fare.kind === "range" &&
      fare.from === 7700 &&
      fare.to === 9000 &&
      original.kind === "range");
  for (const [kind, raw, node] of inserts) {
    for (const pos of [
      "before",
      "after",
      "inside-start",
      "inside-end",
    ] as const) {
      for (const spaced of [false, true]) {
        const gap = spaced ? " " : "";
        const inside = pos.startsWith("inside");
        const piece = inside && !spaced ? node : raw;
        let next = price;
        if (pos === "before") next = `${piece}${gap}${price}`;
        else if (pos === "after") next = `${price}${gap}${piece}`;
        else if (pos === "inside-start")
          next = `<div>${piece}${gap}₹ 77 - ₹ 90</div>`;
        else next = `<div>₹ 77 - ₹ 90${gap}${piece}</div>`;
        const answer = read(card(next));
        const bike =
          answer.state === "ok"
            ? answer.data.vehicles.find((row) => row.name === "Bike Direct")
            : undefined;
        const fare = bike?.fare ?? null;
        assert.equal(
          same(fare),
          true,
          `${kind} ${pos} spaced=${spaced} ${next} -> ${JSON.stringify(fare)}`,
        );
        if (fare === null) {
          assert.equal(
            rapidoQuotes(answer, trip).some(
              (row) => row.name === "Bike Direct",
            ),
            false,
            `${kind} ${pos} spaced=${spaced}`,
          );
        }
      }
    }
  }
});

test("place mutations keep the right trip or give no fare", () => {
  const fares = file("fares");
  const pickup = "Koramangala, Bengaluru, Karnataka, India";
  const drop = "Indiranagar, Bengaluru, Karnataka, India";
  const inserts = ["4", "Village", "Kochi", "₹ 20"];
  const mutate = (
    value: string,
    field: "name" | "city",
    insert: string,
    where: "before" | "after" | "inside",
    spaced: boolean,
  ) => {
    const gap = spaced ? " " : "";
    const parts = value.split(", ");
    const i = field === "name" ? 0 : 1;
    const cur = parts[i] ?? "";
    if (where === "before") parts[i] = `${insert}${gap}${cur}`;
    else if (where === "after") parts[i] = `${cur}${gap}${insert}`;
    else {
      const mid = Math.floor(cur.length / 2);
      parts[i] = `${cur.slice(0, mid)}${gap}${insert}${gap}${cur.slice(mid)}`;
    }
    return parts.join(", ");
  };
  for (const which of ["pickup", "drop"] as const) {
    const orig = which === "pickup" ? pickup : drop;
    for (const field of ["name", "city"] as const) {
      for (const insert of inserts) {
        for (const where of ["before", "after", "inside"] as const) {
          for (const spaced of [false, true]) {
            const next = mutate(orig, field, insert, where, spaced);
            const html = fares.replace(`value="${orig}"`, `value="${next}"`);
            const quotes = rapidoQuotes(read(html), trip);
            assert.equal(
              quotes.length === 0 || quotes.length === 5,
              true,
              `${which} ${field} ${insert} ${where} spaced=${spaced} ${next} -> ${quotes.length}`,
            );
            if (quotes.length === 5) {
              assert.equal(
                quotes.every((row) => row.fare),
                true,
                next,
              );
            }
          }
        }
      }
    }
  }
  for (const next of [
    {
      pickup: { name: "Koramangala4", city: "Bengaluru" },
      drop: trip.drop,
    },
    {
      pickup: { name: "Koramangala", city: "Bengaluru4" },
      drop: trip.drop,
    },
    {
      pickup: trip.pickup,
      drop: { name: "Indiranagar Village", city: "Bengaluru" },
    },
    {
      pickup: trip.pickup,
      drop: { name: "Indiranagar", city: "Kochi" },
    },
  ]) {
    assert.deepEqual(rapidoQuotes(read(fares), next), []);
  }
  assert.equal(
    rapidoQuotes(read(fares), {
      pickup: { name: "Koramangala", city: "Bangalore" },
      drop: { name: "Indiranagar", city: "Bangalore" },
    }).length,
    5,
  );
});

test("a struck or hidden card gives no fare", () => {
  const html = file("fares")
    .replace(
      '<div class="card-wrap selected">',
      '<del><div class="card-wrap selected">',
    )
    .replace(
      '<div>₹ 77 - ₹ 90</div></div><div class="tag"></div>',
      '<div>₹ 77 - ₹ 90</div></div></del><div class="tag"></div>',
    );
  const answer = read(html);
  assert.equal(answer.state, "ok");
  if (answer.state === "ok") {
    const bike = answer.data.vehicles.find((row) => row.name === "Bike Direct");
    assert.equal(bike?.fare, null);
  }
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
