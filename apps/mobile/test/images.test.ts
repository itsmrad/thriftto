import assert from "node:assert/strict";
import test from "node:test";
import { mediaUrl } from "../capture.ts";
import { parseCart } from "../cart.ts";
import { recentItem } from "../recent-item.ts";

const image = "https://cdn.grofers.com/milk.webp";
const product = { label: "Milk", pack: "500 ml" };
const photo = { ...product, provider: "blinkit", imageUrl: `${image}?w=300#x` };

test("media requires an exact provider HTTPS origin and discards query and fragment", () => {
  assert.equal(mediaUrl("blinkit", photo.imageUrl), image);
  assert.equal(mediaUrl("zepto", image), undefined);
  for (const value of [
    "https://cdn.grofers.com.example/milk.jpg",
    "https://cdn.grofers.com:8443/milk.jpg",
    "https://user@cdn.grofers.com/milk.jpg",
    "https://cdn.grofers.com/icon.svg?w=200",
    "https://[",
    "https://www.jiomart.com/cart",
    { toString: null },
  ])
    assert.equal(mediaUrl("blinkit", value), undefined);
  assert.equal(mediaUrl("jiomart", "https://www.jiomart.com/cart"), undefined);
});

test("recent items keep labels but never restore unbound or foreign photos", () => {
  assert.deepEqual(recentItem(photo), { ...photo, imageUrl: image });
  assert.deepEqual(recentItem({ ...product, imageUrl: image }), product);
  assert.deepEqual(recentItem({ ...photo, provider: "zepto" }), product);
});

test("cart restore sanitizes photos without losing pending reconciliation", () => {
  const line = {
    ...photo,
    key: "blinkit:123",
    productId: "123",
    productUrl: "https://blinkit.com/prn/milk/prid/123",
    priceInr: "30",
    quantity: 1,
    added: 0,
    uncertain: true,
  };
  const migrations: unknown[] = [];
  const migrate = (items: unknown) => migrations.push(items);
  const clean = [{ ...line, imageUrl: image }];
  assert.deepEqual(parseCart(JSON.stringify([line]), migrate), clean);
  parseCart(JSON.stringify(clean), migrate);
  parseCart(JSON.stringify([line, {}]), migrate);
  assert.deepEqual(migrations, [clean]);
  const { imageUrl, ...withoutImage } = line;
  const foreign = {
    ...line,
    imageUrl: imageUrl.replace("grofers", "zeptonow"),
  };
  assert.deepEqual(parseCart(JSON.stringify([foreign])), [withoutImage]);
});
