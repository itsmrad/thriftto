import assert from "node:assert/strict";
import test from "node:test";
import { judge, parse } from "./summarize.mjs";

const runs = (location, search, ms = 1200) =>
  [1, 2, 3]
    .map(
      (run) =>
        `APP result store=blinkit run=${run} location=${location} ms=${ms} search=${search} total=${ms}`,
    )
    .join("\n");
const verdict = (text, kind) => judge(parse(text), kind, ["blinkit"]).verdict;

test("location results are judged by what each build should do", () => {
  assert.equal(verdict(runs("confirmed", "found"), "confirmed"), "PASS");
  assert.equal(verdict(runs("confirmed", "found", 25000), "confirmed"), "FAIL");
  assert.equal(verdict(runs("confirmed", "found"), "timed_out"), "FAIL");
  assert.equal(verdict(runs("timed_out", "not_run"), "timed_out"), "PASS");
  assert.equal(verdict("", "confirmed"), "NOT RUN");
});

test("an address change passes only if it happened and nothing was lost", () => {
  const pushed = "PUSHED same-location https://blinkit.com/\n".repeat(3);
  const ok = `${runs("confirmed", "found")}\n${pushed}`;
  assert.equal(verdict(ok, "push"), "PASS");
  assert.equal(verdict(runs("confirmed", "found"), "push"), "NOT RUN");
  assert.equal(verdict(`${runs("timed_out", "not_run")}\n${pushed}`, "push"), "FAIL");
  assert.equal(
    verdict(`${ok}\n${"LOAD https://blinkit.com/\n".repeat(4)}`, "push"),
    "FAIL",
  );
});
