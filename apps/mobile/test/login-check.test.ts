import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { loginLookScript } from "../capture.bundle.ts";
import {
  allowInWebView,
  blockedLabel,
  type Company,
  lookScript,
  readAnswers,
} from "../login-check.ts";

const RAW = process.env.RIDES_RAW;

function companyOf(name: string): Company | undefined {
  if (name.includes("uber")) return "uber";
  if (name.includes("ola")) return "ola";
  if (name.includes("rapido")) return "rapido";
}

function sampleVisibleText(sample: Record<string, unknown>) {
  const parts: string[] = [];
  for (const key of [
    "body",
    "bodyPlain",
    "visibleFromScreenshot",
    "loginWall",
    "loginLine",
    "fares",
  ]) {
    if (typeof sample[key] === "string") parts.push(sample[key]);
  }
  if (Array.isArray(sample.visibleProductsNoPrice))
    parts.push(
      sample.visibleProductsNoPrice
        .filter((item) => typeof item === "string")
        .join("\n"),
    );
  if (Array.isArray(sample.markers)) {
    for (const marker of sample.markers) {
      if (
        marker &&
        typeof marker === "object" &&
        "text" in marker &&
        typeof marker.text === "string"
      )
        parts.push(marker.text);
    }
  }
  return parts.join("\n");
}

function runLook(html: string, company: Company) {
  const { document, window } = parseHTML(
    `<html><body>${html.replaceAll("<", "&lt;")}</body></html>`,
  );
  let posted = "";
  const fakeWindow = window as typeof window & {
    ReactNativeWebView: { postMessage: (data: string) => void };
    __thrifttoLoginCompany?: Company;
    __thrifttoLoginLook?: boolean;
  };
  fakeWindow.ReactNativeWebView = {
    postMessage: (data: string) => {
      posted = data;
    },
  };
  const script = lookScript(company);
  assert.match(script, /ReactNativeWebView/);
  assert.match(script, /thriftto-login-look/);
  assert.doesNotMatch(script, /\[bytecode\]/);
  runInNewContext(script, {
    window: fakeWindow,
    document,
    location: {
      hostname:
        company === "ola"
          ? "book.olacabs.com"
          : company === "rapido"
            ? "m.rapido.bike"
            : "m.uber.com",
    },
    setInterval: () => 1,
  });
  assert.ok(posted, "bundled look script posted nothing");
  return JSON.parse(posted) as { signedIn: string; faresSeen: string };
}

test("bundled look script reads a signed-out Uber page", () => {
  assert.ok(loginLookScript.length > 40);
  assert.match(loginLookScript, /function detectPage|detectPage/);
  const answers = runLook("Uber\nLogin\nPickup location", "uber");
  assert.equal(answers.signedIn, "no");
  assert.equal(answers.faresSeen, "no");
});

test("allowInWebView keeps login hosts and blocks app and store links", () => {
  assert.equal(allowInWebView("https://m.uber.com/go/home", true), true);
  assert.equal(allowInWebView("https://auth.uber.com/v2/", true), true);
  assert.equal(
    allowInWebView("https://auth.uber.com/login/stage/phone", true),
    true,
  );
  assert.equal(allowInWebView("https://auth.uber.com/oauth/token", true), true);
  assert.equal(allowInWebView("https://accounts.olacabs.com/", true), true);
  assert.equal(allowInWebView("https://m.rapido.bike/", true), true);
  assert.equal(allowInWebView("https://accounts.google.com/", true), true);
  assert.equal(allowInWebView("https://play.google.com/store", true), false);
  assert.equal(allowInWebView("https://apps.apple.com/app/id1", true), false);
  assert.equal(allowInWebView("https://m.uber.com/looking", true), false);
  assert.equal(allowInWebView("https://m.uber.com/ul", true), false);
  assert.equal(allowInWebView("https://www.uber.com/go/reserve", true), false);
  assert.equal(allowInWebView("https://book.olacabs.com/app/launch", true), false);
  assert.equal(allowInWebView("uber://riderequest", true), false);
  assert.equal(allowInWebView("intent://scan/#Intent;end", true), false);
  assert.equal(allowInWebView("not a url", true), false);
  assert.equal(allowInWebView("blob:https://auth.uber.com/1", false), true);
  assert.equal(allowInWebView("about:srcdoc", false), true);
  assert.equal(blockedLabel("uber://riderequest"), "uber");
  assert.equal(blockedLabel("https://play.google.com/store"), "play.google.com");
  assert.equal(blockedLabel(":::"), "unknown link");
});

test("readAnswers accepts only the two fixed fields", () => {
  assert.deepEqual(readAnswers('{"signedIn":"no","faresSeen":"yes"}'), {
    signedIn: "no",
    faresSeen: "yes",
  });
  assert.equal(readAnswers('{"signedIn":"no","faresSeen":"yes","url":"x"}'), undefined);
  assert.equal(readAnswers("nope"), undefined);
});

test("signed-out samples stay signed out and only Rapido shows fares", {
  skip: !RAW || !existsSync(RAW),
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
    const answers = runLook(sampleVisibleText(sample), company);
    assert.notEqual(answers.signedIn, "yes", name);
    if (company === "rapido" && name.includes("iPhone"))
      assert.equal(answers.faresSeen, "yes", name);
    else assert.equal(answers.faresSeen, "no", name);
    if (name.includes("uber") || name.includes("second-ola"))
      assert.equal(answers.signedIn, "no", name);
  }
  assert.equal(runLook("Save up to ₹50\nHatchback\nSedan", "uber").faresSeen, "no");
  assert.equal(runLook("Bike Direct\n₹ 79 - ₹ 92", "rapido").faresSeen, "yes");
  assert.equal(
    runLook("My Rides\nLogout\nBike Direct\n₹ 79", "rapido").signedIn,
    "unknown",
  );
});
