import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { bridge, canInspect, visibleDecision } from "../bridge.ts";
import { searchUrl } from "../search.ts";

test("H2/H3: authenticated operation progress does not consume the final result", () => {
  const op = bridge("run", url, "sku");
  op.commit(url);
  const message = (status: string) =>
    JSON.stringify({
      operation: "run",
      href: url,
      product: "sku",
      data: JSON.stringify({ type: "thriftto-cart", status }),
    });
  assert.ok(op.accept(url, message("progress")));
  assert.ok(op.accept(url, message("added")));
  assert.equal(op.accept(url, message("added")), undefined);
});

const url = searchUrl("instamart", "milk");
const source = (name: string) =>
  readFileSync(new URL(`../${name}.tsx`, import.meta.url), "utf8");

test("H3: only a matching live operation and document can settle once", () => {
  const op = bridge("first", url, "item");
  const next = bridge("second", url, "item");
  assert.equal(op.accept(url, "{}"), undefined);
  assert.equal(op.commit(url), true);
  assert.equal(next.commit(url), true);
  const data = JSON.stringify({
    operation: "first",
    href: url,
    product: "item",
    data: "report",
  });
  assert.equal(next.accept(url, data), undefined);
  assert.equal(op.accept(url, data.replace("item", "other")), undefined);
  assert.equal(op.accept(url, data.replace("milk", "bread")), undefined);
  assert.equal(
    op.accept("https://www.swiggy.com/restaurants", data),
    undefined,
  );
  assert.equal(op.accept(url, data), "report");
  assert.equal(op.accept(url, data), undefined);
  next.invalidate();
  assert.equal(next.accept(url, data.replace("first", "second")), undefined);
});
test("H4: Android origin-only and iOS full URL require a verified top-level commit", () => {
  for (const sender of [
    "https://www.swiggy.com",
    "https://www.swiggy.com/",
    url,
  ]) {
    const op = bridge("run", url);
    const data = JSON.stringify({ operation: "run", href: url, data: "ok" });
    assert.equal(op.accept(sender, data), undefined);
    assert.ok(op.commit(url));
    assert.equal(op.accept("https://swiggy.com", data), undefined);
    assert.equal(op.accept(sender, data), "ok");
  }
  assert.equal(bridge("x", url).commit("https://www.swiggy.com"), false);
});
test("H3/H6: injection is main-frame only and bound to the committed URL", () => {
  const op = bridge("run", url);
  assert.ok(op.commit(url));
  const script = op.script('window.ReactNativeWebView.postMessage("ok");');
  const messages: string[] = [];
  const window = {
    ReactNativeWebView: { postMessage: (data: string) => messages.push(data) },
  };
  for (const [top, href] of [
    [{}, url],
    [window, `${url}#checkout`],
    [window, url],
  ]) {
    runInNewContext(script, { window, top, location: { href }, document: {} });
  }
  assert.equal(messages.length, 1);
  assert.equal(op.accept(url, messages[0] ?? ""), "ok");
});
test("M9: all schemes reach navigation policy; hidden and manual inspection is allowlisted", () => {
  for (const scheme of [
    "intent:store",
    "upi:pay",
    "custom://open",
    "javascript:void(0)",
  ]) {
    assert.equal(visibleDecision(scheme, true), "block");
    assert.equal(visibleDecision(scheme, false), "block");
  }
  assert.equal(visibleDecision("https://example.org", true), "external");
  for (const file of ["Stores", "Shop"])
    assert.match(source(file), /originWhitelist: \["\*"\]/);
  assert.ok(canInspect(url));
  for (const path of [
    "/",
    "/restaurants",
    "/instamart/account",
    "/instamart/cart.html",
    "/instamart/search#/checkout",
  ]) {
    assert.equal(canInspect(`https://www.swiggy.com${path}`), false);
  }
});
