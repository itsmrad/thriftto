import assert from "node:assert/strict";
import { test } from "node:test";
import { isProductId, productId } from "../dist/product-id.js";
import type { Provider } from "../dist/types.js";

const uuid = "abcdef01-2345-4567-89ab-cdef01234567";
const item = "TEST000001";
const minutes = "https://www.flipkart.com/test/p/itm0123456789abc";
const pid = "TESTPRODUCT00001";
const marker = "marketplace=HYPERLOCAL";

test("persisted product IDs must already be canonical for their provider", () => {
  for (const [provider, id, invalid] of [
    ["blinkit", "990001", "00990001"],
    ["zepto", uuid, uuid.toUpperCase()],
    ["instamart", item, item.toLowerCase()],
    ["amazon-now", item, `${item}/`],
    ["flipkart-minutes", pid, `pid=${pid}`],
  ] as const) {
    assert.equal(isProductId(provider, id), true);
    assert.equal(isProductId(provider, invalid), false);
    assert.equal(isProductId(provider, ""), false);
    assert.equal(isProductId(provider, `${id}\n`), false);
  }
  assert.equal(isProductId("bigbasket", item), false);
});

function reject(provider: Provider, ...urls: string[]) {
  for (const url of urls) {
    assert.throws(() => productId(provider, url), {
      name: "Error",
      message: "Invalid product URL",
    });
  }
}

test("only full HTTPS product URLs on the exact host, without credentials or URL repairs", () => {
  const path = "/prn/test/prid/990001";
  reject(
    "blinkit",
    "",
    "not a link",
    `http://blinkit.com${path}`,
    `//blinkit.com${path}`,
    `https:////blinkit.com${path}`,
    `https://blinkit.com.evil.invalid${path}`,
    `https://evilblinkit.com${path}`,
    `https://seller.blinkit.com${path}`,
    `https://blinkit.com@evil.invalid${path}`,
    `https://test:test@blinkit.com${path}`,
    `https://@blinkit.com${path}`,
    `https://blinkit.com:9000${path}`,
    `https://blinkit%2Ecom${path}`,
    `https://blinkit。com${path}`,
    `https://blin\nkit.com${path}`,
    `https://blinkit.com\\${path}`,
    `https://blinkit.com/s/..${path}`,
    `https://blinkit.com/s/%2e%2e${path}`,
    `https://blinkit.com${path}?bad=%`,
    `https://blinkit.com${path} `,
  );
});

test("Blinkit keys on decimal prid, not slug, tracking or fragment", () => {
  assert.equal(
    productId("blinkit", "https://BLINKIT.com/prn/test/prid/990001?ref=x#test"),
    "990001",
  );
  assert.equal(
    productId("blinkit", "https://www.blinkit.com/prn//prid/00990001/"),
    "990001",
  );
  reject(
    "blinkit",
    "https://blinkit.com/cn/test/cid/1/2",
    "https://blinkit.com/search?next=/prn/test/prid/990001",
    "https://blinkit.com/prn/test/prid/990001/extra",
    "https://blinkit.com/prn/test/prid/990001x",
    "https://blinkit.com/prn/test/prid/1234567890123",
    "https://blinkit.com/prn/test%2Fextra/prid/990001",
  );
});

test("Zepto keys on lowercased pvid in a product route", () => {
  assert.equal(
    productId(
      "zepto",
      `https://www.zepto.com/pn/test/pvid/${uuid.toUpperCase()}/`,
    ),
    uuid,
  );
  assert.equal(
    productId("zepto", `https://zepto.com/pn/new-name/pvid/${uuid}`),
    uuid,
  );
  reject(
    "zepto",
    `https://zepto.com/brand/test/${uuid}`,
    `https://zepto.com/pn//pvid/${uuid}`,
    `https://zepto.com/pn/test/pvid/${uuid.slice(1)}`,
    `https://zepto.com/pn/test/pvid/${uuid.replace("a", "g")}`,
    `https://zepto.com.invalid/pn/test/pvid/${uuid}`,
  );
});

test("Instamart item routes are host-specific and ignore store parameters", () => {
  assert.equal(
    productId("instamart", `https://instamart.in/item/${item}?share=true`),
    item,
  );
  assert.equal(
    productId(
      "instamart",
      `https://www.swiggy.com/instamart/item/${item}?storeId=1`,
    ),
    item,
  );
  reject(
    "instamart",
    `https://swiggy.com/item/${item}`,
    `https://instamart.in/instamart/item/${item}`,
    `https://www.swiggy.com/restaurants/item/${item}`,
    `https://instamart.in/item/${item.toLowerCase()}`,
    `https://instamart.in/item/${item}0`,
    `https://link.swiggy.com/instamart/item/${item}`,
  );
});

test("Amazon India ASIN requires the explicit amazon-now provider", () => {
  for (const path of ["dp", "test-product/dp", "gp/product"]) {
    const url = `https://www.amazon.in/${path}/${item}/?tag=test`;
    assert.equal(productId("amazon-now", url), item);
    reject("instamart", url);
    reject("bigbasket", url);
  }
  reject(
    "amazon-now",
    `https://www.amazon.com/dp/${item}`,
    `https://pay.amazon.in/dp/${item}`,
    `https://amazon.in/s?k=${item}`,
    `https://amazon.in/dp/${item}/more`,
    `https://amazon.in/dp/${item.slice(1)}`,
    `https://amazon.in/gp/cart/${item}`,
    `https://amazon.in/fresh/dp/${item}`,
  );
});

test("Minutes requires a product route, one PID and one exact HYPERLOCAL marker", () => {
  assert.equal(
    productId("flipkart-minutes", `${minutes}?lid=test&${marker}&pid=${pid}`),
    pid,
  );
  assert.equal(
    productId("flipkart-minutes", `${minutes}?pid=${pid}&${marker}#test`),
    pid,
  );
  reject(
    "flipkart-minutes",
    `https://www.flipkart.com/search?pid=${pid}&${marker}`,
    `${minutes.slice(0, -1)}?pid=${pid}&${marker}`,
    `${minutes.replace("www.", "dl.")}?pid=${pid}&${marker}`,
    `${minutes}?pid=${pid}`,
    `${minutes}?${marker}`,
    `${minutes}?pid=test&${marker}`,
    `${minutes}?pid=${pid}&marketplace=Grocery`,
    `${minutes}?pid=${pid}&marketplace=hyperlocal`,
    `${minutes}?pid=${pid}#${marker}`,
    `${minutes}?pid=${pid}&redirect=${marker}`,
    `${minutes}?pid=${pid}%26${marker}`,
    `${minutes}?pid=${pid}&${marker}&marketplace=Grocery`,
    `${minutes}?pid=${pid}&${marker}&%6darketplace=HYPERLOCAL`,
    `${minutes}?pid=${pid}&${marker}&p%69d=OTHER0001`,
    `${minutes}?pid=${pid}&pid=${pid}&${marker}`,
  );
});
