import assert from "node:assert/strict";
import { test } from "node:test";
import type { ListingKey, Offer } from "@thriftto/core/shop";
import { GAP_MS, KEPT_POINTS } from "../history/history.ts";
import {
  CHECK_EVERY_MS,
  KEPT_LISTINGS,
  type ProductRead,
  priceHistory,
  type Storage,
  WATCH_LIMIT,
} from "../history/tracker.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.parse("2026-01-01T06:00:00.000Z");
const INDEX = "thriftto.prices";

/** AsyncStorage in a Map. `writes` counts down to the point where the app is
 *  killed or the storage is full: from there nothing is written. */
function disk() {
  const map = new Map<string, string>();
  const state = { writes: Number.POSITIVE_INFINITY, unreadable: false };
  const write = () => {
    if (state.writes-- <= 0) throw new Error("database or disk is full");
  };
  const read = () => {
    if (state.unreadable) throw new Error("could not read");
  };
  const storage: Storage = {
    async getItem(key) {
      read();
      return map.get(key) ?? null;
    },
    async setItem(key, value) {
      write();
      map.set(key, value);
    },
    async multiGet(keys) {
      read();
      return keys.map((key) => [key, map.get(key) ?? null] as const);
    },
    async multiSet(pairs) {
      write();
      for (const [key, value] of pairs) map.set(key, value);
    },
    async multiRemove(keys) {
      write();
      for (const key of keys) map.delete(key);
    },
    async getAllKeys() {
      read();
      return [...map.keys()];
    },
  };
  return { map, state, storage };
}

const key = (id = "B0AAAAAAAA", variantKey = ""): ListingKey => ({
  store: "amazon",
  storeProductId: id,
  variantKey,
});
const slot = (k: ListingKey) =>
  `thriftto.price:${JSON.stringify([k.store, k.storeProductId, k.variantKey])}`;

function offer(at: number, changes: Partial<Offer> = {}): Offer {
  return {
    key: key(),
    url: "https://www.amazon.in/dp/B0AAAAAAAA",
    title: "Steel kettle 1 l",
    variantText: null,
    variants: null,
    imageUrl: "https://m.media-amazon.com/images/I/kettle.jpg",
    attributes: {
      brand: null,
      model: null,
      modelNumber: null,
      gtin: null,
      ramGb: null,
      storageGb: null,
      colour: null,
      size: null,
      pack: null,
      condition: null,
      bundle: null,
    },
    packText: null,
    pricePaise: 100_000,
    audience: "everyone",
    mrpPaise: null,
    inStock: true,
    seller: null,
    rating: null,
    delivery: null,
    extras: null,
    sponsored: null,
    withOffers: null,
    place: null,
    seen: {
      at: new Date(at).toISOString(),
      by: "this-phone",
      page: "product",
      method: "dom",
    },
    ...changes,
  };
}

/** A tracker over a disk, with a phone clock that each sighting moves on. */
function setup(on = disk()) {
  const clock = { now: T0 };
  const tracker = priceHistory(on.storage, () => clock.now);
  const at = (time: number, changes?: Partial<Offer>) => {
    clock.now = time;
    return offer(time, changes);
  };
  return {
    ...on,
    clock,
    tracker,
    at,
    see: (time: number, changes?: Partial<Offer>) =>
      tracker.save([at(time, changes)]),
    async story(of = key()) {
      const story = await tracker.read(of);
      assert.ok(story);
      return story;
    },
    async points(of = key()) {
      return (await this.story(of)).points.map((p) => [
        Date.parse(p.fromAt) - T0,
        Date.parse(p.toAt) - T0,
        p.pricePaise,
      ]);
    },
    async one() {
      const [item] = (await tracker.watched()) ?? [];
      assert.ok(item);
      return item;
    },
  };
}

const found = (...offers: Offer[]): ProductRead => ({
  state: "ok",
  data: { offers },
});

test("an unchanged price moves the end of its point, over gaps of 48 hours", async () => {
  const h = setup();
  await h.see(T0);
  // Twice in one minute, then the same price two days later.
  await h.see(T0 + 30_000);
  await h.see(T0 + 30_000 + GAP_MS);
  assert.deepEqual(await h.points(), [[0, 30_000 + GAP_MS, 100_000]]);
  assert.equal((await h.story()).days, 2);
  await h.see(T0 + 30_001 + 2 * GAP_MS);
  const story = await h.story();
  assert.deepEqual(
    story.points.map((p) => p.gapBefore),
    [false, true],
  );
});

test("one paisa is a new point; an unknown stock is not", async () => {
  const h = setup();
  await h.see(T0);
  await h.see(T0 + 1000, { pricePaise: 99_999 });
  await h.see(T0 + 2000, { pricePaise: 99_999, inStock: null });
  await h.see(T0 + 3000, { pricePaise: 99_999 });
  assert.deepEqual(await h.points(), [
    [0, 0, 100_000],
    [1000, 3000, 99_999],
  ]);
  await h.see(T0 + 4000, { pricePaise: 99_999, inStock: false });
  assert.equal((await h.points()).length, 3);
});

test("only a price everyone pays, really read, is kept, for shops alone", async () => {
  const h = setup();
  const offers = { withOffers: { paise: 100, text: "with offers" } };
  for (const changes of [
    { audience: "member" as const },
    { pricePaise: null, ...offers },
    { pricePaise: 0 },
    { pricePaise: 67.5 },
    { key: { ...key(), store: "blinkit" as const } },
    { place: { pin: "560001", storeId: "s" } },
    { key: key("B".repeat(120)) },
  ])
    assert.equal(await h.see(T0, changes), 0);
  assert.equal(h.map.size, 0);
  assert.equal(await h.see(T0, offers), 1);
  // A picture address too long to keep is left out.
  const long = `https://m.media-amazon.com/${"i".repeat(300)}`;
  await h.see(T0, { key: key("B"), imageUrl: long });
  assert.ok(!JSON.stringify([...h.map]).includes(long));
  assert.equal((await h.story()).lowest?.pricePaise, 100_000);
});

test("lowest is there from the first price; thin until 14 days and 8 sightings", async () => {
  const h = setup();
  await h.see(T0, { pricePaise: 90_000 });
  let story = await h.story();
  assert.deepEqual(story.lowest, {
    pricePaise: 90_000,
    at: new Date(T0).toISOString(),
  });
  assert.equal(story.words, "Only 1 day of prices so far");
  assert.equal(story.trackingSince, new Date(T0).toISOString());
  for (let d = 1; d < 6; d++) await h.see(T0 + d * DAY);
  await h.see(T0 + 20 * DAY);
  assert.equal((await h.story()).thin, true, "8 days are needed");
  // Sold out is never the lowest.
  await h.see(T0 + 21 * DAY, { pricePaise: 1, inStock: false });
  story = await h.story();
  assert.equal(story.thin, false);
  assert.equal(story.words, null);
  assert.equal(story.lowest?.pricePaise, 90_000);

  const short = setup();
  for (let d = 0; d < 14; d++) await short.see(T0 + d * DAY);
  assert.equal((await short.story()).thin, true, "14 days are needed");
  await short.see(T0 + 14 * DAY);
  assert.equal((await short.story()).thin, false);
});

test("the oldest points go at the cap, and the story says so", async () => {
  const h = setup();
  for (let i = 0; i <= KEPT_POINTS; i++)
    await h.see(T0 + i * 1000, { pricePaise: 1000 + i });
  const story = await h.story();
  assert.equal(story.points.length, KEPT_POINTS);
  assert.equal(story.cut, true);
  assert.equal(story.trackingSince, new Date(T0 + 1000).toISOString());
  assert.equal(story.lowest?.pricePaise, 1001);
});

test("a clock set back or forward does not bend the line", async () => {
  const h = setup();
  await h.see(T0);
  await h.see(T0 + HOUR);
  const line = [[0, HOUR, 100_000]];
  // Late, and dated after the phone's own clock.
  assert.equal(await h.tracker.save([offer(T0, { pricePaise: 1 })]), 0);
  assert.equal(
    await h.tracker.save([offer(T0 + 2 * DAY, { pricePaise: 1 })]),
    0,
  );
  assert.deepEqual(await h.points(), line);
  // A fast clock saved a point; with the clock right again it is not shown,
  // and the next sighting removes it.
  await h.see(T0 + 365 * DAY, { pricePaise: 1 });
  h.clock.now = T0 + 2 * HOUR;
  assert.deepEqual(await h.points(), line);
  await h.see(T0 + 2 * HOUR);
  h.clock.now = T0 + 400 * DAY;
  assert.deepEqual(await h.points(), [[0, 2 * HOUR, 100_000]]);
});

test("each variant has its own line", async () => {
  const h = setup();
  await h.see(T0);
  await h.see(T0, { key: key("B0AAAAAAAA", "red"), pricePaise: 1 });
  assert.deepEqual(await h.points(), [[0, 0, 100_000]]);
  assert.deepEqual(await h.points(key("B0AAAAAAAA", "red")), [[0, 0, 1]]);
});

test("the PIN is never written", async () => {
  const h = setup();
  const delivery = {
    pin: "560001",
    chargePaise: null,
    dateText: "Tomorrow to 560001",
    etaMinutes: null,
  };
  assert.equal(await h.see(T0, { delivery, title: "Kettle 560001" }), 0);
  await h.see(T0, {
    delivery,
    imageUrl: "https://m.media-amazon.com/560001.jpg",
  });
  assert.ok(!JSON.stringify([...h.map]).includes("560001"));
});

test("the watch list takes 10, refuses the 11th and survives a restart", async () => {
  const h = setup();
  const of = (n: number) => h.at(T0 + n, { key: key(`B${n}`) });
  for (let n = 0; n < WATCH_LIMIT; n++)
    assert.equal(await h.tracker.watch(of(n)), "watched");
  assert.equal(await h.tracker.watch(of(10)), "full");
  // One already there is not an 11th.
  assert.equal(await h.tracker.watch(of(3), 5), "watched");
  const again = priceHistory(h.storage, () => h.clock.now);
  const list = await again.watched();
  assert.equal(list?.length, WATCH_LIMIT);
  assert.equal(list?.[0]?.key.storeProductId, "B9");
  assert.equal(
    list?.find((w) => w.key.storeProductId === "B3")?.targetPaise,
    5,
  );
  assert.equal(await again.unwatch(key("B3")), true);
  assert.equal(await again.watch(of(10)), "watched");
  // Without a price it can be watched all the same.
  await again.unwatch(key("B4"));
  const none = h.at(T0 + 20, { key: key("B11"), pricePaise: null });
  assert.equal(await again.watch(none), "watched");
  assert.equal((await again.watched())?.[0]?.current, null);
  await again.watch(h.at(T0 + 30, { key: key("B11"), title: "x".repeat(300) }));
  assert.equal((await again.watched())?.[0]?.title.length, 150);
});

test("a fall gives one notice, and another only after a rise", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  let time = T0;
  const check = async (pricePaise: number, changes?: Partial<Offer>) => {
    time += DAY;
    const sighting = h.at(time, { pricePaise, ...changes });
    const fallen = await h.tracker.checkWatched(async () => found(sighting));
    return fallen.map((w) => w.fall);
  };
  assert.deepEqual(await check(100_000), []);
  // Sold out, unknown stock and "for members" raise nothing.
  assert.deepEqual(await check(1, { inStock: false }), []);
  assert.deepEqual(await check(2, { inStock: null }), []);
  assert.deepEqual(await check(3, { audience: "member" }), []);
  assert.equal((await h.one()).fall, null);
  assert.deepEqual(await check(90_000), [
    { was: { paise: 100_000, at: T0 + DAY }, paise: 90_000, at: T0 + 5 * DAY },
  ]);
  // Further down is the same fall, from the same price.
  assert.deepEqual(await check(80_000), []);
  const standing = (await h.one()).fall;
  assert.equal(standing?.paise, 80_000);
  assert.equal(standing?.was?.paise, 100_000);
  assert.deepEqual(await check(95_000), []);
  assert.equal((await h.one()).fall, null);
  assert.equal((await check(94_999))[0]?.was?.paise, 95_000);
});

test("a fall a search saw first, or saw without stock, is still told", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  await h.see(T0 + DAY, { pricePaise: 90_000, inStock: null });
  assert.equal((await h.one()).fall, null);
  await h.see(T0 + 2 * DAY, { pricePaise: 90_000 });
  assert.equal((await h.one()).fall?.was?.paise, 100_000);
  // Sold out since: the notice is not shown.
  await h.see(T0 + 3 * DAY, { pricePaise: null, inStock: false });
  const item = await h.one();
  assert.equal(item.fall, null);
  assert.equal(item.soldOutAt, new Date(T0 + 3 * DAY).toISOString());
  // Nor once a lower price of unknown stock is the latest.
  await h.see(T0 + 4 * DAY, { pricePaise: 90_000 });
  await h.see(T0 + 5 * DAY, { pricePaise: 80_000, inStock: null });
  assert.equal((await h.one()).fall, null);
});

test("watching anew forgets the old notice and the old price", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  await h.see(T0 + DAY, { pricePaise: 90_000 });
  await h.tracker.unwatch(key());
  await h.see(T0 + 2 * DAY, { pricePaise: 80_000 });
  await h.tracker.watch(h.at(T0 + 3 * DAY, { pricePaise: 80_000 }));
  assert.equal((await h.one()).fall, null);
  await h.see(T0 + 4 * DAY, { pricePaise: 80_000 });
  assert.equal((await h.one()).fall, null);
});

test("an old sighting raises nothing", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  h.clock.now = T0 + DAY;
  await h.tracker.save([offer(T0 + HOUR, { pricePaise: 1 })]);
  assert.equal((await h.one()).fall, null);
});

test("a target already met is told once", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0), 100_000);
  const check = (time: number) => {
    const sighting = h.at(time);
    return h.tracker.checkWatched(async () => found(sighting));
  };
  const [first] = await check(T0 + DAY);
  assert.deepEqual(first?.fall, {
    was: null,
    paise: 100_000,
    at: T0 + DAY,
    targetAt: T0 + DAY,
  });
  assert.deepEqual(await check(T0 + 2 * DAY), []);
  // A rise that stays under the target is not a second fall to it.
  await h.see(T0 + 2 * DAY + 1, { pricePaise: 99_000 });
  await h.see(T0 + 2 * DAY + 2, { pricePaise: 99_500 });
  assert.equal((await h.one()).fall, null);
  await h.see(T0 + 3 * DAY, { pricePaise: 120_000 });
  await h.see(T0 + 4 * DAY, { pricePaise: 120_000 });
  // Back at the target is a fall like any other.
  assert.equal((await check(T0 + 5 * DAY))[0]?.fall?.was?.paise, 120_000);
});

test("a standing fall that reaches the target is told once more", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0), 50_000);
  let time = T0;
  const check = async (pricePaise: number) => {
    time += DAY;
    const sighting = h.at(time, { pricePaise });
    const fallen = await h.tracker.checkWatched(async () => found(sighting));
    return fallen.map((w) => [w.fall?.was?.paise, w.fall?.paise]);
  };
  assert.deepEqual(await check(90_000), [[100_000, 90_000]]);
  assert.deepEqual(await check(60_000), [], "further, not at the target");
  assert.deepEqual(await check(48_000), [[100_000, 48_000]]);
  assert.deepEqual(await check(47_000), [], "told already");
  assert.deepEqual(await check(47_000), []);
  // A lower target, set while the same fall stands, has a notice of its own.
  await h.tracker.watch(h.at(time, { pricePaise: 47_000 }), 40_000);
  assert.deepEqual(await check(45_000), []);
  assert.deepEqual(await check(39_000), [[100_000, 39_000]]);
  assert.deepEqual(await check(38_000), []);
});

test("watching again does not ask for the target's notice again", async () => {
  const h = setup();
  const low = { pricePaise: 90_000 };
  await h.tracker.watch(h.at(T0, low), 100_000);
  await h.see(T0 + DAY, low);
  assert.notEqual((await h.one()).fall, null);
  await h.tracker.watch(h.at(T0 + 2 * DAY, low));
  // A rise that stays under the target.
  await h.see(T0 + 3 * DAY, { pricePaise: 95_000 });
  assert.equal((await h.one()).fall, null);
});

const signedIn = { audience: null };

test("signing in or out is never a fall, and lines never mix", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0, { pricePaise: 100_000 }));
  let time = T0;
  const check = async (pricePaise: number, changes?: Partial<Offer>) => {
    time += DAY;
    const sighting = h.at(time, { pricePaise, ...changes });
    const fallen = await h.tracker.checkWatched(async () => found(sighting));
    return fallen.map((w) => [w.signedIn, w.fall?.was?.paise, w.fall?.paise]);
  };
  // Guest 1000, then signed in 900.
  assert.deepEqual(await check(90_000, signedIn), []);
  let story = await h.story();
  assert.equal(story.signedIn, true);
  assert.equal(story.lowest?.pricePaise, 90_000);
  assert.equal(story.trackingSince, new Date(T0 + DAY).toISOString());
  assert.equal(story.points.length, 1);
  assert.deepEqual(await check(85_000, signedIn), [[true, 90_000, 85_000]]);
  // Signed out again: the guest line as it was, with no fall of its own.
  assert.deepEqual(await check(100_000), []);
  story = await h.story();
  assert.equal(story.signedIn, false);
  assert.equal(story.lowest?.pricePaise, 100_000);
  assert.equal((await h.one()).fall, null);
  assert.deepEqual(await check(95_000), [[false, 100_000, 95_000]]);
  // Back and forth between two standing falls is no news.
  assert.deepEqual(await check(85_000, signedIn), []);
  assert.deepEqual(await check(95_000), []);
});

test("a target is told once, whichever line meets it", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0), 100_000);
  await h.see(T0 + DAY);
  assert.notEqual((await h.one()).fall, null);
  await h.see(T0 + 2 * DAY, signedIn);
  const item = await h.one();
  assert.equal(item.signedIn, true);
  assert.equal(item.fall, null);
});

test("the point cap counts both lines, and the oldest goes first", async () => {
  const h = setup();
  for (let i = 0; i < KEPT_POINTS + 5; i++)
    await h.see(T0 + i * 1000, {
      pricePaise: 1000 + i,
      audience: i >= 1 && i <= 10 ? "everyone" : null,
    });
  const { lines } = JSON.parse(h.map.get(slot(key())) ?? "");
  assert.equal(lines.everyone.points.length, 6);
  assert.equal(lines["signed-in"].points.length, KEPT_POINTS - 6);
});

test("sold out has no price and so no audience: the history stays", async () => {
  const h = setup();
  // What the reader gives for a sold-out page, signed in or not.
  const gone = { pricePaise: null, inStock: false, ...signedIn };
  await h.see(T0);
  await h.see(T0 + DAY, gone);
  let story = await h.story();
  assert.equal(story.signedIn, false);
  assert.equal(story.lowest?.pricePaise, 100_000);
  assert.equal(story.soldOutAt, new Date(T0 + DAY).toISOString());
  // A product never seen with a price is not a signed-in one.
  await h.see(T0 + DAY, { ...gone, key: key("B") });
  assert.equal((await h.story(key("B"))).signedIn, false);
  // A signed-in history stays the signed-in one.
  await h.see(T0 + 2 * DAY, { pricePaise: 90_000, ...signedIn });
  await h.see(T0 + 3 * DAY, gone);
  story = await h.story();
  assert.equal(story.signedIn, true);
  assert.equal(story.lowest?.pricePaise, 90_000);
});

test("no product is looked at again within 6 hours", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  let reads = 0;
  const read = async () => {
    reads++;
    return found(offer(h.clock.now));
  };
  h.clock.now = T0 + HOUR;
  // Two openings at once are one round.
  await Promise.all([
    h.tracker.checkWatched(read),
    h.tracker.checkWatched(read),
  ]);
  assert.equal(reads, 1);
  h.clock.now += CHECK_EVERY_MS - 1;
  await h.tracker.checkWatched(read);
  assert.equal(reads, 1);
  h.clock.now += 1;
  await h.tracker.checkWatched(read);
  assert.equal(reads, 2);
  // A clock set back does not stop the checks.
  h.clock.now = T0 - DAY;
  await h.tracker.checkWatched(read);
  assert.equal(reads, 3);
});

async function three() {
  const h = setup();
  for (const [i, id] of ["A", "B", "C"].entries())
    await h.tracker.watch(h.at(T0 + i, { key: key(id) }));
  h.clock.now = T0 + DAY;
  const asked: string[] = [];
  const round = (answer: (id: string) => ProductRead) =>
    h.tracker.checkWatched(async (k) => {
      asked.push(k.storeProductId);
      return answer(k.storeProductId);
    });
  const looks = async () =>
    Object.fromEntries(
      ((await h.tracker.watched()) ?? []).map((w) => [
        w.key.storeProductId,
        w.check?.state,
      ]),
    );
  const good = (id: string) =>
    found(offer(h.clock.now, { key: key(id), pricePaise: 1 }));
  return { ...h, asked, round, looks, good };
}

test("a check, sign-in, refusal, changed page or timeout stops the shop", async () => {
  for (const stop of [
    { state: "needs-user" },
    { state: "blocked" },
    { state: "changed" },
    { state: "unreached", why: "timeout" },
  ] as const) {
    const h = await three();
    await h.round((id) => (id === "B" ? stop : h.good(id)));
    assert.deepEqual(h.asked, ["C", "B"], stop.state);
    assert.deepEqual(await h.looks(), { C: "ok", B: "failed", A: undefined });
    // The failed look changed no price.
    assert.equal((await h.story(key("B"))).current?.pricePaise, 100_000);
    // The one left out goes first next time.
    h.asked.length = 0;
    h.clock.now += CHECK_EVERY_MS;
    await h.round(h.good);
    assert.equal(h.asked[0], "A");
  }
});

test("a shop that refused rests for 6 hours, whoever starts the round", async () => {
  for (const state of ["needs-user", "blocked", "changed"] as const)
    for (const count of [2, 4]) {
      const h = setup();
      const myntra = { ...key("M"), store: "myntra" as const };
      await h.tracker.watch(h.at(T0));
      for (let i = 1; i < count; i++)
        await h.tracker.watch(h.at(T0 + i, { key: key(`B${i}`) }));
      h.clock.now = T0 + DAY;
      const asked: string[] = [];
      const round = () =>
        h.tracker.checkWatched(async (k) => {
          asked.push(k.store);
          return k.store === "amazon"
            ? { state }
            : found(offer(h.clock.now, { key: k }));
        });
      await round();
      assert.deepEqual(asked, ["amazon"]);
      await round();
      assert.deepEqual(asked, ["amazon"], `${state}, ${count} products`);
      // No mark for those left out; another shop is still asked.
      const marks = async () =>
        (await h.tracker.watched())?.filter((w) => w.check).length;
      assert.equal(await marks(), 1);
      await h.tracker.watch(h.at(T0 + DAY + 1, { key: myntra }));
      await round();
      assert.deepEqual(asked, ["amazon", "myntra"]);
      assert.equal(await marks(), 2);
      h.clock.now = T0 + DAY + CHECK_EVERY_MS - 1;
      await round();
      assert.equal(asked.length, 2);
      h.clock.now += 1;
      await round();
      assert.deepEqual(asked, ["amazon", "myntra", "amazon"]);
      // A clock set back doesn't keep the shop closed.
      h.clock.now = T0 - DAY;
      await round();
      assert.equal(asked.filter((s) => s === "amazon").length, 3);
    }
});

test("offline ends the round and marks nothing", async () => {
  const h = await three();
  await h.round(() => ({ state: "unreached", why: "offline" }));
  assert.deepEqual(h.asked, ["C"]);
  assert.deepEqual(await h.looks(), {
    C: undefined,
    B: undefined,
    A: undefined,
  });
});

test("a look waits for its turn before its mark, and one cut short ends the round", async () => {
  const h = await three();
  const turn = Promise.withResolvers<void>();
  const asked: string[] = [];
  const round = h.tracker.checkWatched(
    async (k) => {
      asked.push(k.storeProductId);
      return { state: "unreached", why: "groceries" };
    },
    () => turn.promise,
  );
  await new Promise((later) => setImmediate(later));
  // Closed while it waits, the app has lost no look.
  assert.deepEqual(await h.looks(), {
    C: undefined,
    B: undefined,
    A: undefined,
  });
  assert.deepEqual(asked, []);
  turn.resolve();
  await round;
  assert.deepEqual(asked, ["C"]);
  assert.deepEqual(await h.looks(), {
    C: "cut-short",
    B: undefined,
    A: undefined,
  });
  // It counts as a look, and its shop has refused nothing.
  asked.length = 0;
  await h.round(h.good);
  assert.deepEqual(h.asked, ["B", "A"]);
});

test("a read that breaks keeps its mark and stops that shop alone", async () => {
  const h = setup();
  const myntra = { ...key("M"), store: "myntra" as const };
  // Newest first: Amazon's two come before Myntra's.
  for (const [i, k] of [myntra, key("B"), key("A")].entries())
    await h.tracker.watch(h.at(T0 + i, { key: k }));
  h.clock.now = T0 + DAY;
  const asked: string[] = [];
  const read = async (k: ListingKey) => {
    asked.push(k.storeProductId);
    if (k.store === "amazon") throw new Error("the page broke");
    return found(offer(h.clock.now, { key: k }));
  };
  await h.tracker.checkWatched(read);
  assert.deepEqual(asked, ["A", "M"]);
  // Opened again at once: only the one not asked yet is loaded.
  await h.tracker.checkWatched(read);
  assert.deepEqual(asked, ["A", "M", "B"]);
  await h.tracker.checkWatched(read);
  assert.equal(asked.length, 3);
});

test("a price is kept only for the listing and variant asked for", async () => {
  const h = await three();
  await h.round((id) =>
    found(offer(h.clock.now, { key: key(id, "other"), pricePaise: 1 })),
  );
  assert.deepEqual(await h.looks(), { C: "failed", B: "failed", A: "failed" });
  assert.equal((await h.story(key("C"))).current?.pricePaise, 100_000);
  assert.equal((await h.story(key("C", "other"))).current, null);
  // An empty page is one product's trouble; sold out is a good look.
  h.clock.now += CHECK_EVERY_MS;
  await h.round((id) =>
    id === "C"
      ? { state: "empty" }
      : found(
          offer(h.clock.now, {
            key: key(id),
            pricePaise: null,
            inStock: false,
          }),
        ),
  );
  assert.deepEqual(await h.looks(), { C: "failed", B: "ok", A: "ok" });
});

/** A watched kettle, due for a look, and a reader that counts its loads. */
async function due(h = setup()) {
  await h.tracker.watch(h.at(T0));
  h.clock.now = T0 + DAY;
  const loads = { count: 0 };
  const read = async (): Promise<ProductRead> => {
    loads.count++;
    return { state: "blocked" };
  };
  return { ...h, loads, read };
}

test("a look that can't be marked loads no page", async () => {
  const h = await due();
  h.state.writes = 0;
  await h.tracker.checkWatched(h.read);
  await h.tracker.checkWatched(h.read);
  assert.equal(h.loads.count, 0);
});

test("unwatched and watched again, a product keeps its 6 hours", async () => {
  // After a refusal and after a good look.
  for (const answer of [{ state: "blocked" } as const, undefined]) {
    const h = await due();
    const read = async () => {
      await h.read();
      return answer ?? found(offer(h.clock.now));
    };
    await h.tracker.checkWatched(read);
    const mark = (await h.one()).check;
    for (const wait of [1, CHECK_EVERY_MS - 2]) {
      h.clock.now += wait;
      await h.tracker.unwatch(key());
      await h.tracker.watch(offer(h.clock.now));
      await h.tracker.checkWatched(read);
    }
    assert.equal(h.loads.count, 1);
    assert.deepEqual((await h.one()).check, mark);
    h.clock.now += 1;
    await h.tracker.checkWatched(read);
    assert.equal(h.loads.count, 2);
  }
});

test("a product unwatched during a round is not loaded", async () => {
  const h = await three();
  await h.tracker.checkWatched(async (k) => {
    h.asked.push(k.storeProductId);
    await h.tracker.unwatch(key("B"));
    return h.good(k.storeProductId);
  });
  assert.deepEqual(h.asked, ["C", "A"]);
});

test("a look that has not ended is no failed one", async () => {
  const h = await due();
  const state = async (tracker = h.tracker) =>
    (await tracker.watched())?.[0]?.check?.state;
  const loading = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<ProductRead>();
  const round = h.tracker.checkWatched(() => {
    loading.resolve();
    return answer.promise;
  });
  await loading.promise;
  assert.equal(await state(), "checking");
  // The app is closed here and opened again: nothing is being read any more.
  const reopened = priceHistory(h.storage, () => h.clock.now);
  assert.equal(await state(reopened), "cut-short");
  answer.resolve({ state: "blocked" });
  await round;
  assert.equal(await state(), "failed");
  assert.equal(await state(reopened), "failed");
});

test("a screen hears each change, and why a look gave nothing", async () => {
  for (const [answer, why, status] of [
    [{ state: "blocked" }, "blocked", "idle"],
    [{ state: "needs-user" }, "needs-user", "idle"],
    [found(), "empty", "idle"],
    [{ state: "unreached", why: "timeout" }, "unreached", "idle"],
    [{ state: "unreached", why: "offline" }, undefined, "offline"],
  ] as [ProductRead, string | undefined, string][]) {
    const h = await due();
    const heard: string[] = [];
    const stop = h.tracker.subscribe(() => heard.push(h.tracker.status()));
    await h.tracker.checkWatched(async () => answer);
    // Marked, answered, over.
    assert.deepEqual(heard, ["checking", "checking", status]);
    assert.equal((await h.one()).check?.why, why);
    stop();
    await h.tracker.unwatch(key());
    assert.equal(heard.length, 3);
  }
});

test("a listener that breaks costs no save and no other listener", async () => {
  const h = setup();
  let heard = 0;
  h.tracker.subscribe(() => {
    throw new Error("a screen broke");
  });
  h.tracker.subscribe(() => heard++);
  assert.equal(await h.see(T0), 1);
  assert.equal(await h.tracker.watch(h.at(T0 + 1)), "watched");
  assert.equal(await h.tracker.unwatch(key()), true);
  assert.equal(heard, 3);
});

test("a mark that could not be saved does not read as checking", async () => {
  const h = await due();
  // Closed in the middle of the kettle's look.
  await new Promise<void>((loading) => {
    void h.tracker.checkWatched(() => {
      loading();
      return new Promise<ProductRead>(() => {});
    });
  });
  // Another product is looked at later, so the kettle is first the next day.
  const later = priceHistory(h.storage, () => h.clock.now);
  await later.watch(h.at(T0 + DAY + HOUR, { key: key("B") }));
  await later.checkWatched(async () => found());
  h.clock.now += DAY;
  let list: ReturnType<typeof h.tracker.watched> | undefined;
  const reopened = priceHistory(
    {
      ...h.storage,
      async setItem(name, value) {
        if (list) return h.storage.setItem(name, value);
        // The first mark fails; a screen asks at that moment.
        list = reopened.watched();
        throw new Error("database or disk is full");
      },
    },
    () => h.clock.now,
  );
  await reopened.checkWatched(h.read);
  const kettle = (await list)?.find((w) => w.key.storeProductId !== "B");
  assert.equal(kettle?.check?.state, "cut-short");
});

test("an app closed during a read does not load it again", async () => {
  const h = await due();
  await new Promise<void>((loading) => {
    void h.tracker.checkWatched(() => {
      loading();
      return new Promise<ProductRead>(() => {});
    });
  });
  const reopened = priceHistory(h.storage, () => h.clock.now);
  await reopened.checkWatched(h.read);
  assert.equal(h.loads.count, 0);
});

test("a refusal that can't be saved does not load the page again", async () => {
  const h = await due();
  await h.tracker.checkWatched(async () => {
    h.state.writes = 0;
    return { state: "blocked" };
  });
  h.state.writes = Number.POSITIVE_INFINITY;
  await h.tracker.checkWatched(h.read);
  assert.equal(h.loads.count, 0);
});

test("offline leaves the older mark as it was", async () => {
  const h = await due();
  await h.tracker.checkWatched(h.read);
  const mark = (await h.tracker.watched())?.[0]?.check;
  h.clock.now += DAY;
  await h.tracker.checkWatched(async () => ({
    state: "unreached",
    why: "offline",
  }));
  assert.deepEqual((await h.tracker.watched())?.[0]?.check, mark);
});

const soldOut = { pricePaise: null, inStock: false, audience: null };
const iso = (time: number) => new Date(time).toISOString();

test("nothing older than a sold-out mark undoes it", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0), 90_000);
  await h.see(T0 + DAY, soldOut);
  // Fresh and under the target, but seen before the page said sold out.
  for (const time of [T0 + DAY - 1000, T0 + DAY])
    await h.tracker.save([offer(time, { pricePaise: 80_000 })]);
  await h.tracker.save([offer(T0 + HOUR, soldOut)]);
  const story = await h.story();
  assert.equal(story.soldOutAt, iso(T0 + DAY));
  assert.equal(story.current?.inStock, false);
  assert.deepEqual(await h.points(), [[0, 0, 100_000]]);
  assert.equal((await h.tracker.watched())?.[0]?.fall, null);
});

test("a page that doesn't say never brings a sold-out product back", async () => {
  const h = setup();
  const low = { pricePaise: 90_000 };
  await h.tracker.watch(h.at(T0));
  await h.see(T0 + 1, low);
  assert.notEqual((await h.one()).fall, null);
  await h.see(T0 + HOUR, soldOut);
  for (const time of [T0 + 2 * HOUR, T0 + 3 * HOUR]) {
    await h.see(time, { ...low, inStock: null });
    assert.equal((await h.story()).current?.inStock, null);
    assert.equal((await h.tracker.watched())?.[0]?.fall, null);
  }
  await h.see(T0 + 4 * HOUR, low);
  const story = await h.story();
  assert.equal(story.current?.inStock, true);
  assert.equal(story.soldOutAt, null);
  // Nor on the line that was not the one marked.
  const other = key("B");
  await h.see(T0 + 5 * HOUR, { key: other, audience: null });
  await h.see(T0 + 6 * HOUR, { key: other });
  await h.see(T0 + 7 * HOUR, { ...soldOut, key: other });
  await h.see(T0 + 8 * HOUR, { key: other, audience: null, inStock: null });
  assert.equal((await h.story(other)).current?.inStock, null);
});

test("a fall ends when the other line is sold out", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  await h.see(T0 + 1000, { pricePaise: 90_000 });
  await h.see(T0 + HOUR, signedIn);
  await h.see(T0 + 2 * HOUR, soldOut);
  await h.see(T0 + 3 * HOUR, { pricePaise: 90_000, inStock: null });
  assert.equal((await h.one()).fall, null);
});

test("sold out ends a fall, however the page says it", async () => {
  const quiet = { pricePaise: null, inStock: false, audience: null };
  for (const gone of [
    quiet,
    { pricePaise: 90_000, inStock: false },
    { pricePaise: 95_000, inStock: false, audience: null },
  ]) {
    const h = setup();
    await h.tracker.watch(h.at(T0));
    let time = T0;
    const check = async (changes: Partial<Offer>) => {
      time += DAY;
      const sighting = h.at(time, changes);
      const fallen = await h.tracker.checkWatched(async () => found(sighting));
      return fallen.map((w) => [w.fall?.was?.paise, w.fall?.paise]);
    };
    const told = [[100_000, 90_000]];
    assert.deepEqual(await check({ pricePaise: 90_000 }), told);
    assert.deepEqual(await check(gone), []);
    // Back at the same price: no news, and the old notice stays away.
    assert.deepEqual(await check({ pricePaise: 90_000 }), []);
    assert.equal((await h.one()).fall, null);
    assert.deepEqual(await check(gone), []);
    // Back for less: one new notice.
    assert.deepEqual(await check({ pricePaise: 70_000 }), [[90_000, 70_000]]);
    assert.deepEqual(await check({ pricePaise: 70_000 }), []);
  }
});

test("a stretch in stock ends where the product was sold out", async () => {
  const h = setup();
  await h.see(T0);
  await h.see(T0 + HOUR, soldOut);
  await h.see(T0 + 2 * HOUR);
  assert.deepEqual(await h.points(), [
    [0, 0, 100_000],
    [2 * HOUR, 2 * HOUR, 100_000],
  ]);
});

test("a restock on one line does not mend the other's stretch", async () => {
  // Said without a price, and with one on the other line.
  for (const gone of [soldOut, { inStock: false }]) {
    const h = setup();
    await h.see(T0, signedIn);
    await h.see(T0 + HOUR);
    await h.see(T0 + 2 * HOUR, gone);
    await h.see(T0 + 3 * HOUR);
    await h.see(T0 + 4 * HOUR, signedIn);
    // Once broken, it goes on as before.
    await h.see(T0 + 5 * HOUR, signedIn);
    assert.deepEqual(await h.points(), [
      [0, 0, 100_000],
      [4 * HOUR, 5 * HOUR, 100_000],
    ]);
  }
});

test("a sighting older than the other line's does not use up the target", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0), 90_000);
  await h.see(T0 + HOUR + 1000, signedIn);
  // Under the target, but late: the signed-in price is the newer one.
  await h.tracker.save([offer(T0 + HOUR, { pricePaise: 80_000 })]);
  assert.equal((await h.one()).fall, null);
  // Seen now, it is news.
  const now = h.at(T0 + 2 * HOUR, { pricePaise: 80_000 });
  const fallen = await h.tracker.checkWatched(async () => found(now));
  assert.equal(fallen[0]?.fall?.paise, 80_000);
});

test("a sold-out mark from a fast clock is ignored", async () => {
  const h = setup();
  await h.see(T0 + 400 * DAY, { audience: null });
  await h.see(T0 + 400 * DAY + 1, soldOut);
  h.clock.now = T0 + DAY;
  await h.tracker.save([offer(T0 + DAY)]);
  let story = await h.story();
  assert.equal(story.signedIn, false);
  assert.equal(story.current?.inStock, true);
  // On its own line too.
  await h.see(T0 + 2 * DAY, { audience: null });
  story = await h.story();
  assert.equal(story.soldOutAt, null);
  assert.equal(story.current?.inStock, true);
});

test("a price from a fast clock does not block a sold-out mark", async () => {
  const h = setup();
  await h.see(T0);
  await h.see(T0 + 400 * DAY);
  await h.see(T0 + DAY, soldOut);
  const story = await h.story();
  assert.equal(story.soldOutAt, iso(T0 + DAY));
  assert.equal(story.current?.inStock, false);
});

test("what a fast clock saved never comes back when that time arrives", async () => {
  // A price two days ahead, on either line, then really sold out.
  for (const audience of ["everyone", null] as const) {
    const h = setup();
    await h.see(T0);
    await h.see(T0 + 2 * DAY, { audience });
    await h.see(T0 + HOUR, soldOut);
    h.clock.now = T0 + 3 * DAY;
    const story = await h.story();
    assert.equal(story.current?.inStock, false);
    assert.equal(story.soldOutAt, iso(T0 + HOUR));
    assert.deepEqual(await h.points(), [[0, 0, 100_000]]);
  }
  // A sold-out mark two days ahead, then really in stock.
  const h = setup();
  await h.see(T0, signedIn);
  await h.see(T0 + 2 * DAY, soldOut);
  await h.see(T0 + HOUR);
  h.clock.now = T0 + 3 * DAY;
  const story = await h.story();
  assert.equal(story.soldOutAt, null);
  assert.equal(story.signedIn, false);
  assert.equal(story.current?.inStock, true);
});

test("a fall is never measured from a day that has not come", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  await h.see(T0 + 400 * DAY, { pricePaise: 120_000 });
  await h.see(T0 + DAY, { pricePaise: 80_000 });
  const fall = { was: { paise: 100_000, at: T0 }, paise: 80_000, at: T0 + DAY };
  assert.deepEqual((await h.one()).fall, fall);
  // Nor does one dated ahead outlive the product being sold out.
  await h.see(T0 + 400 * DAY, { pricePaise: 70_000 });
  await h.see(T0 + 2 * DAY, soldOut);
  await h.see(T0 + 3 * DAY, { pricePaise: 70_000, inStock: null });
  assert.equal((await h.one()).fall, null);
});

test("two saves at once both reach the index", async () => {
  const h = setup();
  await Promise.all([h.see(T0), h.see(T0, { key: key("B") })]);
  assert.equal(JSON.parse(h.map.get(INDEX) ?? "").rows.length, 2);
});

test("killed between two writes: nothing is wrong and nothing is left over", async () => {
  for (let writes = 0; writes < 2; writes++) {
    const h = setup();
    await h.see(T0);
    h.state.writes = writes;
    assert.equal(await h.see(T0 + HOUR, { key: key("B") }), 0);
    await h.see(T0 + HOUR, { pricePaise: 1 });
    h.state.writes = Number.POSITIVE_INFINITY;
    assert.deepEqual(await h.points(), [[0, 0, 100_000]]);
    const index = JSON.parse(h.map.get(INDEX) ?? "null");
    for (const stored of h.map.keys())
      assert.ok(
        stored === INDEX ||
          index.rows.some(
            (row: [string]) => `thriftto.price:${row[0]}` === stored,
          ),
        stored,
      );
  }
  const h = setup();
  h.state.writes = 1;
  assert.equal(await h.tracker.watch(h.at(T0)), "failed");
  h.state.writes = Number.POSITIVE_INFINITY;
  assert.deepEqual(await h.tracker.watched(), []);
  // Nor for a listing that was already kept.
  await h.see(T0);
  h.state.writes = 1;
  assert.equal(await h.tracker.watch(h.at(T0 + HOUR)), "failed");
  h.state.writes = Number.POSITIVE_INFINITY;
  assert.deepEqual(await h.tracker.watched(), []);
});

test("full or unreadable storage costs no crash and no price", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  h.state.writes = 0;
  assert.equal(await h.see(T0 + HOUR, { pricePaise: 1 }), 0);
  assert.equal(await h.tracker.unwatch(key()), false);
  assert.deepEqual(await h.points(), [[0, 0, 100_000]]);
  h.state.writes = Number.POSITIVE_INFINITY;
  h.state.unreadable = true;
  assert.equal(await h.see(T0 + HOUR, { pricePaise: 1 }), 0);
  assert.equal(await h.tracker.read(key()), null);
  assert.equal(await h.tracker.watched(), null);
  assert.deepEqual(await h.tracker.checkWatched(async () => found()), []);
  h.state.unreadable = false;
  assert.deepEqual(await h.points(), [[0, 0, 100_000]]);
});

test("a broken value loses that product alone; a broken index loses none", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0));
  await h.tracker.watch(h.at(T0, { key: key("B") }));
  const good = h.map.get(slot(key())) as string;
  for (const bad of [
    "{",
    "null",
    good.replace("100000", "-1"),
    good.replace("100000", '"1"'),
    good.replace("B0AAAAAAAA", "B0ZZZZZZZZ"),
  ]) {
    h.map.set(slot(key()), bad);
    assert.deepEqual(await h.points(), [], bad);
    assert.equal((await h.points(key("B"))).length, 1);
    assert.equal((await h.tracker.watched())?.length, 1);
  }
  h.map.set(slot(key()), good);
  for (const bad of ["{", '{"v":1}']) {
    h.map.set(INDEX, bad);
    assert.equal((await h.tracker.watched())?.length, 2);
  }
  h.map.delete(INDEX);
  await h.see(T0 + HOUR);
  assert.equal((await h.tracker.watched())?.length, 2);
  assert.equal(JSON.parse(h.map.get(INDEX) as string).rows.length, 2);
});

test("what a newer app saved is left as it is", async () => {
  const h = setup();
  await h.see(T0);
  const newer = '{"v":2,"more":true}';
  h.map.set(slot(key()), newer);
  assert.equal(await h.see(T0 + HOUR), 0);
  assert.equal(await h.tracker.watch(h.at(T0 + HOUR)), "failed");
  assert.equal(await h.tracker.unwatch(key()), false);
  assert.equal(await h.tracker.read(key()), null);
  // Over the cap it stays too.
  const many = Array.from({ length: KEPT_LISTINGS }, (_, i) =>
    h.at(T0 + 2 * HOUR, { key: key(`n${i}`) }),
  );
  await h.tracker.save(many);
  assert.equal(h.map.get(slot(key())), newer);

  h.map.set(INDEX, '{"v":2}');
  const before = JSON.stringify([...h.map]);
  assert.equal(await h.see(T0 + 3 * HOUR, { key: key("B") }), 0);
  assert.equal(await h.tracker.watched(), null);
  assert.equal(await h.tracker.read(key("n1")), null);
  assert.equal(JSON.stringify([...h.map]), before);
});

test("the cap keeps the watched and the most recently seen", async () => {
  const h = setup();
  await h.tracker.watch(h.at(T0, { key: key("watched") }));
  await h.see(T0 + 1, { key: key("old") });
  const many = Array.from({ length: KEPT_LISTINGS - 1 }, (_, i) =>
    h.at(T0 + 2, { key: key(`n${i}`) }),
  );
  await h.tracker.save(many);
  assert.equal(h.map.size, KEPT_LISTINGS + 1);
  assert.equal(JSON.parse(h.map.get(INDEX) ?? "").rows.length, KEPT_LISTINGS);
  assert.equal((await h.points(key("old"))).length, 0);
  assert.equal((await h.points(key("watched"))).length, 1);
});

test("at its very largest, history stays under 1 MB", async () => {
  const h = setup();
  const wide = "क".repeat(300);
  const keys = Array.from({ length: KEPT_LISTINGS + 5 }, (_, i) =>
    key(`B${String(i).padStart(9, "0")}`, "v".repeat(73)),
  );
  const top = Number.MAX_SAFE_INTEGER - 1;
  const sightings = (round: number) =>
    keys.map((k) =>
      h.at(T0 + round * 1000, {
        key: k,
        // Both lines of each product.
        audience: round % 4 < 2 ? "everyone" : null,
        title: wide,
        imageUrl: `https://m.media-amazon.com/${"i".repeat(273)}`,
        pricePaise: top + (round % 2),
      }),
    );
  for (let round = 0; round <= KEPT_POINTS; round++)
    await h.tracker.save(sightings(round));
  const last = sightings(KEPT_POINTS + 1);
  let watched = 0;
  for (const sighting of last.slice(-WATCH_LIMIT))
    if (
      (await h.tracker.watch(sighting, Number.MAX_SAFE_INTEGER)) === "watched"
    )
      watched++;
  assert.equal(watched, WATCH_LIMIT);
  await h.tracker.checkWatched(async (k) =>
    found(offer(h.clock.now + 1, { key: k, pricePaise: 1 })),
  );
  assert.equal(h.map.size, KEPT_LISTINGS + 1);
  let bytes = 0;
  for (const [k, v] of h.map) bytes += Buffer.byteLength(k + v);
  assert.ok(bytes < 1_000_000, `${bytes} bytes`);
  // And the values really are as large as they get.
  assert.ok(bytes > 700_000, `${bytes} bytes`);
});
