import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  type Company,
  detectPage,
  sampleVisibleText,
} from "../login-check.ts";

const RAW = "/home/ubuntu/code/orchestration/thriftto/research/rides-raw";

function companyOf(name: string): Company | undefined {
  if (name.includes("uber")) return "uber";
  if (name.includes("ola")) return "ola";
  if (name.includes("rapido")) return "rapido";
}

test("signed-out samples stay signed out and only Rapido shows fares", {
  skip: !existsSync(RAW),
}, () => {
  const files = readdirSync(RAW).filter(
    (name) =>
      name.startsWith("signed-out-") &&
      name.endsWith(".json") &&
      companyOf(name),
  );
  assert.ok(files.length > 0);
  for (const name of files) {
    const sample = JSON.parse(readFileSync(join(RAW, name), "utf8")) as Record<
      string,
      unknown
    >;
    const company = companyOf(name);
    assert.ok(company);
    const answers = detectPage(sampleVisibleText(sample), company);
    assert.notEqual(answers.signedIn, "yes", name);
    if (company === "rapido" && name.includes("iPhone"))
      assert.equal(answers.faresSeen, "yes", name);
    else assert.equal(answers.faresSeen, "no", name);
    if (name.includes("uber") || name.includes("second-ola"))
      assert.equal(answers.signedIn, "no", name);
  }
  assert.equal(
    detectPage("Save up to ₹50\nHatchback\nSedan", "uber").faresSeen,
    "no",
  );
  assert.equal(
    detectPage("Bike Direct\n₹ 79 - ₹ 92", "rapido").faresSeen,
    "yes",
  );
  assert.equal(
    detectPage("My Rides\nLogout\nBike Direct\n₹ 79", "rapido").signedIn,
    "unknown",
  );
});
