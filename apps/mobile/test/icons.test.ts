import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const { expo } = JSON.parse(
  readFileSync(new URL("../app.json", import.meta.url), "utf8"),
);

// The App Store refuses an icon with see-through parts, so those must be opaque.
const icons = [
  { field: "icon", path: expo.icon, opaque: true },
  { field: "ios.icon.light", path: expo.ios.icon?.light, opaque: true },
  { field: "ios.icon.dark", path: expo.ios.icon?.dark, opaque: true },
  { field: "ios.icon.tinted", path: expo.ios.icon?.tinted, opaque: true },
  {
    field: "android.adaptiveIcon.foregroundImage",
    path: expo.android.adaptiveIcon?.foregroundImage,
  },
  {
    field: "android.adaptiveIcon.monochromeImage",
    path: expo.android.adaptiveIcon?.monochromeImage,
  },
];

test("every app icon in app.json is a square 1024 PNG", () => {
  for (const { field, path, opaque } of icons) {
    assert.ok(path, `${field} is not set`);
    const png = readFileSync(new URL(`../${path}`, import.meta.url));
    assert.equal(png.toString("latin1", 1, 4), "PNG", field);
    assert.equal(png.readUInt32BE(16), 1024, `${field} width`);
    assert.equal(png.readUInt32BE(20), 1024, `${field} height`);
    if (!opaque) continue;
    // Colour types 4 and 6 carry alpha; a tRNS chunk adds it to the others.
    assert.ok(![4, 6].includes(png[25] as number), `${field} has alpha`);
    assert.equal(png.includes("tRNS"), false, `${field} has transparency`);
  }
});

test("the white letter of the Android icon stands on black", () => {
  assert.equal(expo.android.adaptiveIcon?.backgroundColor, "#000000");
});
