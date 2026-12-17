import assert from "node:assert/strict";
import test from "node:test";
import { mediaUrl } from "../capture.ts";
import { parseCart } from "../cart.ts";
import { recentItem } from "../recent-item.ts";

const image = "https://cdn.grofers.com/milk.webp";
const product = { label: "Milk", pack: "500 ml" };
const photo = { ...product, provider: "blinkit", imageUrl: `${image}?w=300#x` };

test("JioMart accepts resized catalog photos only on its catalog CDN", () => {
  const cdn = "https://cdn1.jiomartjcp.com";
  const path = "/v2/catalog-cloud/jiomar/t.resize(w:250)/images/othe/milk.jpg";
  assert.equal(mediaUrl("jiomart", `${cdn}${path}?x=1`), cdn + path);
  for (const url of [
    `${cdn}/images/milk.jpg`,
    `${cdn}/v2/catalog-cloud/jiomar/cart`,
    `https://www.jiomart.com${path}`,
    `${cdn}.example${path}`,
  ])
    assert.equal(mediaUrl("jiomart", url), undefined);
});

test("new store CDNs only accept catalog paths on the exact host", () => {
  for (const [store, url] of [
    [
      "instamart",
      "https://instamart-media-assets.swiggy.com/swiggy/image/upload/milk.png",
    ],
    [
      "flipkart-minutes",
      "https://rukminim3.flixcart.com/image/240/320/milk.png",
    ],
  ] as const) {
    assert.equal(mediaUrl(store, url), url);
    assert.equal(
      mediaUrl(store, url.replace(".com/", ".com.example/")),
      undefined,
    );
    assert.equal(mediaUrl(store, `${new URL(url).origin}/cart`), undefined);
  }
});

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
