import assert from "node:assert/strict";
import test from "node:test";
import { judge, parse } from "./summarize.mjs";

const sample = `
I ReactNativeJS: [android-check] 1b store=blinkit run=1 outcome=confirmed ms=1200
I ReactNativeJS: [android-check] 1b store=blinkit run=2 outcome=confirmed ms=1100
I ReactNativeJS: [android-check] 1b store=blinkit run=3 outcome=confirmed ms=1300
`;

test("three matching confirmed runs pass", () => {
  const result = judge(parse(sample), "confirmed");
  assert.equal(result.verdict, "PASS");
});

test("a confirmed run on the old build fails the timeout expectation", () => {
  const result = judge(parse(sample), "timed_out");
  assert.equal(result.verdict, "FAIL");
});

test("missing lines are NOT RUN", () => {
  const result = judge(parse("nothing"), "confirmed");
  assert.equal(result.verdict, "NOT RUN");
});
