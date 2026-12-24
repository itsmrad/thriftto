import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  NAMES,
  outputs,
  PUBLIC_DIR,
  parseTheme,
  ROOT,
  readThemes,
  type Scheme,
  THEMES_DIR,
} from "../scripts/themes.ts";

const themes = readThemes();
const plain = readFileSync(join(THEMES_DIR, "plain.css"), "utf8");

test("generated files are up to date: node packages/core/scripts/themes.ts", () => {
  const files = outputs(themes);
  for (const [path, content] of Object.entries(files)) {
    // A boolean, so a failure doesn't print two whole files.
    assert.ok(
      readFileSync(join(ROOT, path), "utf8") === content,
      `${path} is stale`,
    );
    assert.ok(!content.includes("light-dark("), path);
  }
  assert.deepEqual(
    readdirSync(join(ROOT, PUBLIC_DIR)).sort(),
    Object.keys(themes).map((id) => `${id}.css`),
  );
});

test("every theme has the same names", () => {
  for (const [id, { light, dark }] of Object.entries(themes)) {
    for (const scheme of [light, dark])
      assert.deepEqual(Object.keys(scheme), [...NAMES, "lift"], id);
  }
});

test("a broken theme file is refused, naming the variable", () => {
  const broken = (from: string | RegExp, to: string, why: RegExp) => {
    const css = plain.replace(from, to);
    assert.notEqual(css, plain);
    assert.throws(() => parseTheme("x.css", css), why);
  };
  broken(/--ink2:[^;]*;/, "", /x\.css: missing variable --ink2$/);
  broken("--ink2:", "--ink3:", /unknown variable --ink3$/);
  broken("--ink2:", "--ink:", /--ink is there twice$/);
  broken("#5E5E5E", "#5E5E5", /unreadable: --ink2/);
  broken("#5E5E5E", "teal", /unreadable: --ink2/);
  broken("#B0B0B0)", "#B0B0B0)) ", /unreadable: --ink2/);
  broken(/$/, ":root{}", /one :root block/);
  const scrim = "rgba(0,0,0,.45)";
  for (const bad of [
    "rgba(256,20,20,.42)",
    "rgba(15,999,20,.42)",
    "rgba(15,20,-1,.42)",
    "rgba(15,20,20,1.5)",
    "rgba(15,20,20,-.1)",
  ])
    broken(scrim, bad, /unreadable: --scrim/);
  parseTheme("x.css", plain.replace(scrim, "rgba(255,0,249,1)"));
});

/** WCAG contrast of two opaque #RRGGBB colours. */
function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    assert.match(hex, /^#[0-9a-f]{6}$/i, "a checked colour has to be opaque");
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Each of `fores` on each of `backs`. */
const on = (fores: string, backs: string, least = 4.5) =>
  fores
    .split(" ")
    .flatMap((fore) =>
      backs
        .split(" ")
        .map((back): [string, string, number] => [fore, back, least]),
    );

const PAIRS = [
  ...on("ink ink2", "bg card tile press soft tint1 tint2 tint3 tint4"),
  ...on("brand", "bg card soft"),
  ...on("onbrand", "brand"),
  ...on("warn", "bg card warnbg"),
  ...on("bad", "bg card badbg"),
  ...on("maptext", "land block park water"),
  ...on("brand", "tile"),
  ...on("onpack", "pack"),
  ...on("warn bad", "tile soft"),
  ...on("ctl", "bg card tile soft pack", 3),
];

test("contrast in every theme, light and dark", () => {
  const failing: string[] = [];
  for (const [id, theme] of Object.entries(themes)) {
    for (const [mode, scheme] of Object.entries(theme) as [string, Scheme][]) {
      for (const [fore, back, least] of PAIRS) {
        const ratio = contrast(scheme[fore] ?? "", scheme[back] ?? "");
        if (ratio < least)
          failing.push(
            `${id} ${mode}: ${fore} on ${back} is ${ratio.toFixed(2)}, needs ${least}`,
          );
      }
    }
  }
  assert.deepEqual(failing, []);
});
