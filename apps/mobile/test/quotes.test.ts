import assert from "node:assert/strict";
import "./known-fees.ts";
import test from "node:test";
import { FEE_CONFIG, feeLines, feesFor } from "../basket/fees.ts";
import { PROVIDERS, type ReviewItem, STORES } from "../capture.ts";
import {
  alternative,
  quoteAge,
  rankedPacks,
  support,
  unitPrice,
} from "../quotes.ts";
import { groupByPack } from "../search.ts";

const now = new Date("2026-12-15T10:00:00Z");
const item: ReviewItem = {
  id: "a",
  label: "Milk",
  variant: "Toned",
  provider: "blinkit",
  storeId: "web",
  sku: "milk",
  productId: "a",
  productUrl: "https://blinkit.com/prn/milk/prid/101",
  pack: "500 ml",
  priceInr: "30",
  observedAt: now.toISOString(),
  needsSkuMapping: true,
  available: true,
};

test("unit prices normalise compatible sizes, not mixed bundles or missing quantities", () => {
  assert.equal(unitPrice("2 × 200 g", 4000)?.label, "₹10.00/100 g");
  assert.equal(unitPrice("0.5 kg", 3500)?.label, "₹7.00/100 g");
  assert.equal(unitPrice("1 L x 2", 11000)?.label, "₹5.50/100 ml");
  assert.equal(unitPrice("Pack of 6", 7200)?.label, "₹12.00/piece");
  assert.equal(unitPrice("12 pcs", 9600)?.label, "₹8.00/piece");
  for (const pack of ["0 g", "500g + 2 pcs", "a bag", "1.5 pcs", "1x2x3ml"])
    assert.equal(unitPrice(pack, 100), undefined);
});

test("cross-pack comparison is opt-in, sorted by rate, and excludes stale, unavailable and incompatible offers", () => {
  const litre = { ...item, id: "b", pack: "1 l", priceInr: "52" };
  const packs = groupByPack([item, litre], []);
  assert.equal(packs[0]?.items[0]?.id, "a");
  assert.deepEqual(
    rankedPacks(packs, now, []).map((row) => row.item.id),
    ["b", "a"],
  );
  for (const change of [
    { available: false },
    { observedAt: "invalid" },
    { pack: "500 g" },
  ])
    assert.deepEqual(
      rankedPacks(groupByPack([item, { ...litre, ...change }], []), now, []),
      [],
    );
  const unavailable = { ...item, available: false };
  assert.equal(
    alternative(groupByPack([unavailable, litre], []), unavailable, now, []),
    litre,
  );
  for (const change of [
    { label: "Other milk" },
    { variant: "Skimmed" },
    { pin: "110001" },
    { available: false },
    { observedAt: "invalid" },
  ])
    assert.equal(
      alternative(
        groupByPack([{ ...litre, ...change }], []),
        unavailable,
        now,
        [],
      ),
      undefined,
    );
});

test("quote age uses the thirty-minute boundary and treats unknown times as stale", () => {
  assert.equal(quoteAge("2026-12-15T09:56:00Z", now).label, "Seen 4 min ago");
  assert.equal(quoteAge("2026-12-15T09:30:00Z", now).stale, false);
  for (const time of [
    undefined,
    "invalid",
    "2026-12-15T09:29:59Z",
    "2026-12-15T10:01:00Z",
  ])
    assert.equal(quoteAge(time, now).stale, true);
});

test("store fee components preserve unknowns and support links carry no user data", () => {
  for (const provider of PROVIDERS) {
    const url = new URL(support[provider]);
    assert.equal(url.origin, `https://${STORES[provider].host}`);
    assert.equal(url.search, "");
    const rule = FEE_CONFIG.stores[provider];
    for (const amount of [5000, 9900, 19900]) {
      const lines = feeLines(rule, amount);
      assert.equal(lines.other.state, "unknown");
      const known = [lines.delivery, lines.handling, lines.smallCart];
      assert.ok(known.every((line) => line.state === "estimated"));
      assert.equal(
        known.reduce((sum, line) => sum + (line.paise ?? NaN), 0),
        feesFor(rule, amount),
      );
    }
    const missing = { ...rule, handlingPaise: null };
    assert.equal(feeLines(missing, 5000).handling.paise, null);
    assert.equal(feesFor(missing, 5000), null);
  }
});

test("unit-price ranking and substitutes leave out unconfirmed stores", () => {
  const litre: ReviewItem = {
    ...item,
    id: "b",
    provider: "zepto",
    pack: "1 l",
    priceInr: "52",
  };
  const packs = groupByPack([item, litre], []);
  assert.equal(rankedPacks(packs, now, []).length, 2);
  assert.deepEqual(rankedPacks(packs, now, [litre.provider]), []);
  const gone = { ...item, available: false };
  const options = groupByPack([gone, litre], []);
  assert.equal(alternative(options, gone, now, [])?.id, litre.id);
  assert.equal(alternative(options, gone, now, [litre.provider]), undefined);
});
