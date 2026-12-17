import assert from "node:assert/strict";
import test from "node:test";
import { contrast, space, themes, type } from "../tokens.ts";

test("both themes meet WCAG AA for text and controls on every ground", () => {
  for (const [name, p] of Object.entries(themes)) {
    for (const ground of [p.ink, p.surface, p.raised]) {
      assert.ok(contrast(p.ivory, ground) >= 7, `${name} text`);
      assert.ok(contrast(p.muted, ground) >= 4.5, `${name} muted`);
      assert.ok(contrast(p.green, ground) >= 4.5, `${name} green`);
    }
    assert.ok(contrast(p.green, p.greenSoft) >= 4.5, `${name} ADD label`);
    assert.ok(contrast(p.onGreen, p.green) >= 4.5, `${name} filled label`);
    assert.ok(contrast(p.ivory, p.surface) >= 7, `${name} pack chip`);
  }
});

test("spacing sits on the 4-pt grid and every line height is a whole step", () => {
  for (const value of Object.values(space)) assert.equal(value % 4, 0);
  for (const ramp of Object.values(type)) {
    assert.equal(ramp.lineHeight % 2, 0);
    assert.ok(ramp.lineHeight >= ramp.fontSize);
  }
  assert.deepEqual(
    [...new Set(Object.values(type).map((r) => r.fontSize))].sort(
      (a, b) => a - b,
    ),
    [11, 12, 13, 15, 17, 18, 20, 24],
  );
  assert.deepEqual(
    [...new Set(Object.values(type).map((r) => r.fontWeight))].sort(),
    ["400", "600", "700"],
  );
});
