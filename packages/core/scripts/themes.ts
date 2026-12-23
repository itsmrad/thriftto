/**
 * Writes the app's and the website's tokens from ../themes/*.css and ../src/tokens.ts.
 * Run from anywhere in the repo: node packages/core/scripts/themes.ts
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  defaultTheme,
  font,
  lift,
  motion,
  radius,
  space,
  type,
} from "../src/tokens.ts";

export const NAMES = [
  ..."bg card tile press line ctl edge ink ink2 brand onbrand soft".split(" "),
  ..."pack onpack blank".split(" "),
  ..."warn warnbg bad badbg tint1 tint2 tint3 tint4 scrim shade shade2".split(
    " ",
  ),
  ..."land block road main case park water maptext".split(" "),
];

export const ROOT = join(import.meta.dirname, "../../..");
export const THEMES_DIR = join(ROOT, "packages/core/themes");
/** Generated files only: the script removes what no theme accounts for. */
export const PUBLIC_DIR = "apps/web/public/themes";

const HEADER =
  "Generated, don't edit. Run: node packages/core/scripts/themes.ts";
// Channels 0 to 255, alpha 0 to 1.
const CHANNEL = "(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)";
const COLOUR = `(#[0-9a-fA-F]{6}|rgba\\(\\s*${CHANNEL}\\s*,\\s*${CHANNEL}\\s*,\\s*${CHANNEL}\\s*,\\s*(?:0|1|0?\\.\\d+)\\s*\\))`;
const DECLARATION = new RegExp(
  `^--([a-z0-9]+)\\s*:\\s*light-dark\\(\\s*${COLOUR}\\s*,\\s*${COLOUR}\\s*\\)$`,
);

export type Scheme = Record<string, string>;
export type Theme = { light: Scheme; dark: Scheme };

export function parseTheme(file: string, css: string): Theme {
  const fail = (why: string): never => {
    throw new Error(`${file}: ${why}`);
  };
  const block = /^\s*:root\s*\{([^{}]*)\}\s*$/.exec(
    css.replace(/\/\*[\s\S]*?\*\//g, ""),
  );
  if (!block) fail("expected one :root block and nothing else");
  const found = new Map<string, [string, string]>();
  for (const text of (block?.[1] ?? "").split(";").map((s) => s.trim())) {
    if (!text) continue;
    const [, name, light, dark] = DECLARATION.exec(text) ?? [];
    if (!name || !light || !dark) fail(`unreadable: ${text}`);
    else if (!NAMES.includes(name)) fail(`unknown variable --${name}`);
    else if (found.has(name)) fail(`--${name} is there twice`);
    else found.set(name, [light, dark]);
  }
  const theme: Theme = { light: {}, dark: {} };
  for (const name of NAMES) {
    const pair = found.get(name) ?? fail(`missing variable --${name}`);
    [theme.light[name], theme.dark[name]] = pair;
  }
  for (const scheme of [theme.light, theme.dark]) {
    scheme.lift = lift
      .map((l) => `0px ${l.y}px ${l.blur}px ${scheme[l.colour]}`)
      .join(", ");
  }
  return theme;
}

export function readThemes(dir = THEMES_DIR): Record<string, Theme> {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".css"))
    .sort();
  return Object.fromEntries(
    files.map((file) => {
      const id = file.slice(0, -4);
      if (!/^[a-z][a-z0-9-]*$/.test(id))
        throw new Error(`${file}: a theme id is lower case, digits and dashes`);
      return [id, parseTheme(file, readFileSync(join(dir, file), "utf8"))];
    }),
  );
}

const vars = (entries: [string, string | number][], indent = "  ") =>
  entries.map(([k, v]) => `${indent}--${k}: ${v};\n`).join("");

const themeCss = ({ light, dark }: Theme) => `/* ${HEADER} */
:root {
  color-scheme: light dark;
${vars(Object.entries(light))}}

@media (prefers-color-scheme: dark) {
  :root {
${vars(Object.entries(dark), "    ")}  }
}
`;

const rem = (px: number) => `${px / 16}rem`;

const baseCss = () => `/* ${HEADER} */
:root {
${vars([
  ...Object.entries(space).map(([k, v]): [string, string] => [k, `${v}px`]),
  ...Object.entries(radius).map(([k, v]): [string, string] => [k, `${v}px`]),
  ["fast", `${motion.fast}ms`],
  ["mid", `${motion.mid}ms`],
  ["slow", `${motion.slow}ms`],
  ["out", `cubic-bezier(${motion.out.join(", ")})`],
  [
    "face",
    `${font}, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`,
  ],
  ...Object.entries(type).map(([k, t]): [string, string] => [
    k,
    `${t.weight} ${rem(t.size)}/${rem(t.line)} var(--face)`,
  ]),
])}}
`;

const themesTs = (themes: Record<string, Theme>) => `// ${HEADER}
export type ThemeId = ${Object.keys(themes)
  .map((id) => JSON.stringify(id))
  .join(" | ")};

export type ColourName =
${NAMES.map((name) => `  | "${name}"`).join("\n")};

/** \`lift\` is the raised shadow, ready for CSS box-shadow and React Native boxShadow. */
export type Palette = Readonly<Record<ColourName | "lift", string>>;

export const themes: Readonly<
  Record<ThemeId, Readonly<{ light: Palette; dark: Palette }>>
> = ${JSON.stringify(themes, null, 2)};
`;

/** The website doesn't depend on @thriftto/core, so it gets its own list. */
const webThemesTs = (ids: string[]) => `// ${HEADER}
export const themeIds = ${JSON.stringify(ids)} as const;
export type ThemeId = (typeof themeIds)[number];
export const defaultTheme: ThemeId = ${JSON.stringify(defaultTheme)};
`;

/** Every generated file, by path from the repo root. */
export function outputs(themes = readThemes()): Record<string, string> {
  if (!Object.hasOwn(themes, defaultTheme))
    throw new Error(`defaultTheme "${defaultTheme}" has no theme file`);
  return {
    "packages/core/src/themes.ts": themesTs(themes),
    "apps/web/src/app/tokens.css": baseCss(),
    "apps/web/src/app/themes.ts": webThemesTs(Object.keys(themes)),
    ...Object.fromEntries(
      Object.entries(themes).map(([id, theme]) => [
        `${PUBLIC_DIR}/${id}.css`,
        themeCss(theme),
      ]),
    ),
  };
}

if (import.meta.main) {
  const files = outputs();
  rmSync(join(ROOT, PUBLIC_DIR), { recursive: true, force: true });
  mkdirSync(join(ROOT, PUBLIC_DIR), { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    writeFileSync(join(ROOT, path), content);
    console.log(path);
  }
}
