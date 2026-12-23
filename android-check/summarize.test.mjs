import assert from "node:assert/strict";
import test from "node:test";
import {
  crash,
  hidden,
  judge,
  late,
  parse,
  refused,
} from "./summarize.mjs";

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

test("a fixture check passes only if it acted and nothing was lost", () => {
  const pushed = "PUSHED same-location https://blinkit.com/\n".repeat(3);
  const ok = `${runs("confirmed", "found")}\n${pushed}`;
  assert.equal(verdict(ok, "push"), "PASS");
  assert.equal(verdict(runs("confirmed", "found"), "push"), "NOT RUN");
  assert.equal(
    verdict(`${runs("timed_out", "not_run")}\n${pushed}`, "push"),
    "FAIL",
  );
  assert.equal(
    verdict(`${ok}\n${"LOAD https://blinkit.com/\n".repeat(4)}`, "push"),
    "FAIL",
  );
  assert.equal(
    verdict(`${ok}\nAPP later store=blinkit run=1 retry`, "push"),
    "FAIL",
  );
});

test("a crash with no line afterwards means the app closed", () => {
  assert.equal(crash("APP crash run=1 crashing")[0], "3a FAIL");
  const three = [1, 2, 3]
    .map(
      (run) =>
        `APP crash run=${run} crashing\nAPP crash run=${run} reported=3 back=3 backMs=900`,
    )
    .join("\n");
  assert.equal(crash(three)[0], "3a PASS");
  assert.equal(
    hidden("APP hidden run=1 before=8 covered=10 ms=10000")[0],
    "4 FAIL",
  );
});

test("a late search reply is a pass only if the search lived to refuse it", () => {
  const of = (text) => late(parse(text), text, ["blinkit"]).verdict;
  const asked = "PUSHED late-search https://blinkit.com/s asked differs=code\n";
  assert.match(of(`${runs("confirmed", "found")}\n${asked.repeat(3)}`), /^PASS/);
  assert.match(of(runs("confirmed", "attention_error")), /^REFUSED, search had ended/);
  assert.match(of(runs("confirmed", "attention_login")), /^FAIL/);
  assert.match(of(runs("confirmed", "found")), /^NOT RUN/);
});

test("an old answer counts as refused only if it met a live question", () => {
  const of = (text) => refused(parse(text), text, ["blinkit"]).verdict;
  const sent = "PUSHED stale-search https://blinkit.com/s asked\n".repeat(3);
  assert.match(of(`${runs("confirmed", "found")}\n${sent}`), /^PASS/);
  assert.match(of(runs("confirmed", "attention_error")), /^NOT TESTED/);
  assert.match(of(`${runs("attention_login", "not_run")}\n${sent}`), /^FAIL/);
});
