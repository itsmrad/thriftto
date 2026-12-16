import assert from "node:assert/strict";
import test from "node:test";

test("a PIN alone never authorizes a search, even after a previous search", async () => {
  const { pinCheck } = await import("../pin-state.ts");
  const stores = ["blinkit", "zepto"] as const;
  const check = pinCheck("110001", stores);
  assert.equal(check.consume(), false);
  check.toggle("blinkit");
  check.toggle("instamart");
  assert.equal(check.consume(), false);
  check.toggle("zepto");
  check.toggle("blinkit");
  assert.equal(check.consume(), false);
  check.toggle("blinkit");
  assert.equal(check.consume(), true);
  assert.equal(check.consume(), false);
  assert.equal(pinCheck("110001", stores).consume(), false);
  assert.equal(pinCheck("400001", stores).consume(), false);
});

test("a store confirmation requires a valid PIN and at least one store", async () => {
  const { pinCheck } = await import("../pin-state.ts");
  assert.equal(pinCheck("110001", []).consume(), false);
  const check = pinCheck("012345", ["blinkit"]);
  check.toggle("blinkit");
  assert.equal(check.consume(), false);
});

test("a PIN switch cannot carry over confirmed or uncertain store adds", async () => {
  const { canSwitchPin } = await import("../pin-state.ts");
  const clean = { added: 0 };
  assert.equal(canSwitchPin([clean]), true);
  assert.equal(canSwitchPin([clean, { added: 1 }]), false);
  assert.equal(canSwitchPin([clean, { added: 0, uncertain: true }]), false);
});
