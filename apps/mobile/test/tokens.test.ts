import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { themes as shared } from "@thriftto/core/themes";
import * as core from "@thriftto/core/tokens";
import { contrast, radius, space, themes, type } from "../tokens.ts";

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

test("every colour except error and warning is a pure grey", () => {
  for (const mode of ["light", "dark"] as const)
    for (const [name, value] of Object.entries(themes[mode])) {
      if (name === "warning" || name === "amber") continue;
      assert.match(value, /^#([0-9A-F]{2})\1\1(14|40)?$/, `${mode} ${name}`);
    }
});

test("the palette is plain's", () => {
  const source = {
    ink: "bg",
    surface: "card",
    raised: "tile",
    border: "line",
    tileBorder: "line",
    ivory: "ink",
    muted: "ink2",
    placeholder: "ink2",
    outline: "ctl",
    glass: "card",
    warning: "bad",
    amber: "warn",
    tinted: "soft",
    band: "soft",
    tile: "tile",
    mint: "brand",
    green: "brand",
    onGreen: "onbrand",
    greenSoft: "bg",
    pack: "pack",
    onpack: "onpack",
    blank: "blank",
    edge: "edge",
    press: "press",
  } as const;
  for (const mode of ["light", "dark"] as const) {
    const plain = shared.plain[mode];
    const { selection, hint, ...colours } = themes[mode];
    assert.deepEqual(
      colours,
      Object.fromEntries(
        Object.entries(source).map(([name, from]) => [name, plain[from]]),
      ),
    );
    assert.equal(selection, `${plain.ink}40`);
    assert.equal(hint, `${plain.ink}14`);
    assert.ok(contrast(colours.onGreen, colours.amber) >= 4.5, `${mode} sign`);
  }
  assert.equal(themes.light.selection, "#00000040");
  assert.equal(themes.dark.selection, "#FFFFFF40");
});

test("spacing and radii come from core", () => {
  assert.deepEqual(Object.values(space), Object.values(core.space));
  const { s, ...rest } = radius;
  assert.equal(s, 8);
  assert.deepEqual(Object.values(rest), Object.values(core.radius));
});

test("selected text stays readable and the cursor stays strong", () => {
  const all = ["App", "Assistant", "MapPicker", "Shop", "rides/PlaceField"].map(
    (name) => {
      const source = readFileSync(
        new URL(`../${name}.tsx`, import.meta.url),
        "utf8",
      );
      const count = (text: string) => source.split(text).length - 1;
      const inputs = count("<TextInput\n");
      assert.equal(count("selectionColor={c.selection}"), inputs, name);
      // Android would take both from the see-through selection.
      assert.equal(count("cursorColor={c.ivory}"), inputs, name);
      assert.equal(count("selectionHandleColor={c.ivory}"), inputs, name);
      return inputs;
    },
  );
  assert.deepEqual(all, [3, 1, 3, 3, 1]);
});
