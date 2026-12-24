import assert from "node:assert/strict";
import test from "node:test";
import type { Offer } from "@thriftto/core/shop";
import {
  beside,
  byPrice,
  type Card,
  difference,
  lowest,
  oneList,
  sameOn,
} from "../shop/compare.ts";
import { empty, NOW, offer, ok, shops } from "./shop-offers.ts";

const names = (cards: readonly Card[]) =>
  cards
    .map((card) =>
      card
        .map(({ key }) => key.store.slice(0, 2) + key.storeProductId)
        .join("="),
    )
    .join(" ");
const many = (store: Parameters<typeof offer>[0], ...ids: string[]) =>
  ids.map((id) => offer(store, id));
const ago = (minutes: number): Offer["seen"] => ({
  ...offer("amazon").seen,
  at: new Date(NOW.getTime() - minutes * 60_000).toISOString(),
});
const amazon = many("amazon", "1", "2", "3");
const flipkart = many("flipkart", "1", "2");
const myntra = many("myntra", "1", "2");

test("the switch for the same product is off", () => {
  assert.equal(sameOn, false);
});

test("shops take turns, each in its own order", () => {
  const list = oneList([], [amazon, flipkart, myntra], 0, false);
  assert.equal(names(list), "am1 fl1 my1 am2 fl2 my2 am3");
});

test("a late shop shifts nothing the user has seen", () => {
  const first = oneList([], [amazon, [], []], 0, false);
  assert.equal(names(first), "am1 am2 am3");
  const late = oneList(first, [amazon, flipkart, myntra], 2, false);
  assert.equal(names(late), "am1 am2 fl1 my1 am3 fl2 my2");
  const all = oneList(first, [amazon, flipkart, myntra], 3, false);
  assert.equal(names(all), "am1 am2 am3 fl1 my1 fl2 my2");
});

test("a shop that fails, is asked again or finds less takes nothing away", () => {
  const list = oneList([], [amazon, flipkart], 0, false);
  assert.equal(names(oneList(list, [amazon, []], 9, false)), names(list));
  assert.equal(oneList(list, [amazon, []], 1, false).length, 5);
  // The new price stands where the old one stood.
  const cheaper = offer("flipkart", "1", { pricePaise: 9_000 });
  const again = oneList(list, [amazon, [cheaper]], 9, false);
  assert.equal(names(again), names(list));
  assert.equal(again[1]?.[0], cheaper);
});

test("an ad keeps its mark and is not first for being one", () => {
  const ad = offer("amazon", "ad", { sponsored: true });
  const list = oneList([], [[ad, ...amazon], flipkart], 0, false);
  assert.equal(names(list), "am1 fl1 amad fl2 am2 am3");
  assert.equal(list[2]?.[0].sponsored, true);
  assert.equal(names(oneList([], [[ad], flipkart], 0, false)), "fl1 amad fl2");
  assert.equal(names(oneList([], [[ad]], 0, false)), "amad");
});

test("the same product is one card only while the switch is on", () => {
  const answers = [amazon.slice(0, 1), flipkart.slice(0, 1)];
  assert.equal(names(oneList([], answers, 0)), "am1 fl1");
  assert.equal(names(oneList([], answers, 0, true)), "am1=fl1");
  // A shop's own two listings are never one.
  assert.equal(names(oneList([], [amazon], 0, true)), "am1 am2 am3");
  // A late shop adds its price to the card that stands.
  const first = oneList([], [amazon], 0, true);
  const late = oneList(first, [amazon, flipkart], 3, true);
  assert.equal(names(late), "am1=fl1 am2=fl2 am3");
});

// 100, 180 and 340: a price more than twice another's is a doubt.
const a = offer("amazon", "1", { pricePaise: 10_000 });
const b = offer("flipkart", "1", { pricePaise: 18_000 });
const c = offer("myntra", "1", { pricePaise: 34_000 });

test("a card needs every pair in it to be the same", () => {
  assert.equal(names(oneList([], [[b], [c]], 0, true)), "fl1=my1");
  assert.equal(names(oneList([], [[a], [b], [c]], 0, true)), "am1=fl1 my1");
  assert.equal(names([beside(a, [b, c], shops, true).same]), "am1=fl1");
});

test("a new read that ends the match splits the card", () => {
  const list = oneList([], [[a], [b]], 0, true);
  const dear = offer("flipkart", "1", { pricePaise: 90_000 });
  assert.equal(names(oneList(list, [[a], [dear]], 1, true)), "am1 fl1");
});

test("similar and unsure are never folded and say why", () => {
  const more = offer("flipkart", "1", {
    title: "Zentra Nova 5 5G (Blue, 256 GB) (8 GB RAM)",
    attributes: { storageGb: 256 },
  });
  const vague = offer("myntra", "1", {
    title: "Zentra Nova 5 5G (128 GB) (8 GB RAM)",
    attributes: { colour: null },
  });
  const list = oneList([], [[a], [more], [vague]], 0, true);
  assert.equal(names(list), "am1 fl1 my1");
  const { same, similar } = beside(a, [more, vague], shops, true);
  assert.deepEqual(same, [a]);
  assert.deepEqual(
    similar.map(({ shop, found }) => [
      shop.name,
      found && [found.match.verdict, difference(found.match)],
    ]),
    [
      ["Flipkart", ["similar", "Different: storage"]],
      ["Meesho", undefined],
      ["Myntra", ["unsure", "Not known: colour"]],
    ],
  );
  const far = beside(a, [c], shops, true).similar[2]?.found;
  assert.equal(far && difference(far.match), "The prices are far apart");
});

test("with the switch off the opened product stands alone, the rest is similar", () => {
  const { same, similar } = beside(a, [a, b, c], shops);
  assert.deepEqual(same, [a]);
  assert.deepEqual(
    similar.map(({ found }) => found?.offer),
    [b, undefined, c],
  );
});

test("a shop's likeliest listing stands for it, an accessory last", () => {
  const cover = offer("flipkart", "9", {
    title: "Back Cover for Zentra Nova 5 5G",
    attributes: { brand: "Kavro", model: null, ramGb: null, storageGb: null },
  });
  assert.equal(beside(a, [cover], shops).similar[0]?.found?.offer, cover);
  assert.equal(beside(a, [cover, b], shops).similar[0]?.found?.offer, b);
});

const asked = [shops[0], shops[1], shops[3]];
const said = { amazon: ok(), flipkart: ok(), myntra: ok() };
/** Three shops with the same phone, Myntra's the cheapest unless it is told otherwise. */
const phones = (extra: Parameters<typeof offer>[2] = {}) => [
  offer("amazon", "1", { pricePaise: 12_000 }),
  offer("flipkart", "1", { pricePaise: 11_000 }),
  offer("myntra", "1", { pricePaise: 9_000, ...extra }),
];
const order = (card: readonly Offer[]) =>
  byPrice(card, NOW).map(({ key }) => key.store);

test("lowest first, and lowest says of how many shops", () => {
  assert.deepEqual(order(phones()), ["myntra", "flipkart", "amazon"]);
  assert.equal(
    lowest(phones(), asked, said, NOW),
    "Lowest of the 3 shops that answered. Delivery cost not known",
  );
  // A shop that answered without this phone counts as having answered.
  assert.equal(
    lowest(phones(), shops, { ...said, meesho: empty }, NOW),
    "Lowest of 3 of the 4 shops that answered. Delivery cost not known",
  );
  assert.equal(lowest(phones().slice(0, 1), asked, said, NOW), undefined);
});

test("nothing is lowest while a shop is still being asked", () => {
  assert.equal(lowest(phones(), shops, said, NOW), undefined);
  const waits = { ...said, amazon: undefined };
  assert.equal(lowest(phones(), asked, waits, NOW), undefined);
});

for (const [name, extra] of [
  ["sold out", { inStock: false }],
  ["only for members", { audience: "member" }],
  ["only for one account", { audience: "personal" }],
  ["for nobody knows whom", { audience: null }],
  ["more than 30 minutes old", { seen: ago(31) }],
  [
    "only with offers",
    { pricePaise: null, withOffers: { paise: 9_000, text: "with a card" } },
  ],
] as const)
  test(`a price ${name} is never the lowest`, () => {
    const card = phones(extra);
    assert.deepEqual(order(card), ["flipkart", "amazon", "myntra"]);
    assert.equal(
      lowest(card, asked, said, NOW),
      "Lowest of 2 of the 3 shops that answered. Delivery cost not known",
    );
    assert.equal(lowest(card.slice(1), asked, said, NOW), undefined);
  });

test("delivery: its cost is said to be extra, or nothing when it is free", () => {
  const charged = (chargePaise: number) =>
    lowest(
      phones().map((one) => ({
        ...one,
        delivery: { pin: null, chargePaise, dateText: null, etaMinutes: null },
      })),
      asked,
      said,
      NOW,
    );
  assert.equal(charged(0), "Lowest of the 3 shops that answered");
  assert.equal(
    charged(4_000),
    "Lowest of the 3 shops that answered. Delivery costs extra",
  );
});

test("no pair is judged twice", () => {
  let reads = 0;
  const opened = {
    ...a,
    get title() {
      reads++;
      return a.title;
    },
  };
  beside(opened, [b, c], shops);
  const once = reads;
  assert.ok(once > 0);
  beside(opened, [b, c], shops);
  beside(opened, [c, b], shops, true);
  assert.equal(reads, once);
});
