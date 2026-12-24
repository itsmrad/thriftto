/** One design system for the shopping screens: spacing, type, radii, elevation and colour. */

import { type Palette as Plain, themes as shared } from "@thriftto/core/themes";
import {
  motion as pace,
  radius as corner,
  space as step,
} from "@thriftto/core/tokens";

export const motion = {
  ...pace,
  /** A button's answer to a finger. */
  press: 120,
} as const;

export const space = {
  xs: step.s1,
  s: step.s2,
  m: step.s3,
  l: step.s4,
  xl: step.s5,
  xxl: step.s6,
} as const;

/** One family, three weights: regular for reading, semibold for labels, bold for prices and titles. */
export const weights = {
  regular: "400",
  semibold: "600",
  bold: "700",
} as const;

const ramp = (
  fontSize: number,
  lineHeight: number,
  fontWeight: (typeof weights)[keyof typeof weights],
) => ({ fontSize, lineHeight, fontWeight });

export const type = {
  micro: ramp(11, 14, "400"),
  caption: ramp(12, 16, "400"),
  meta: ramp(13, 18, "400"),
  label: ramp(13, 18, "600"),
  body: ramp(15, 20, "400"),
  bodyStrong: ramp(15, 20, "600"),
  price: ramp(18, 22, "700"),
  title: ramp(17, 22, "700"),
  heading: ramp(20, 26, "700"),
  display: ramp(24, 30, "700"),
} as const;

export const numerals = { fontVariant: ["tabular-nums" as const] };

export const radius = {
  /** Inside a corner of m or l. */
  s: 8,
  m: corner.r1,
  l: corner.r2,
  xl: corner.r3,
  pill: corner.pill,
} as const;

export const elevation = {
  sheet: "0px 12px 32px #0000004D",
  raised: "0px 2px 8px #0000001F",
} as const;

/** Text never scales past this in dense grid cells; layout heights use the same cap. */
export const GRID_TEXT_SCALE = 1.5;

/** The app's names for the shared colours of packages/core/themes/plain.css. */
const names = (p: Plain) => ({
  ink: p.bg,
  surface: p.card,
  raised: p.tile,
  border: p.line,
  ivory: p.ink,
  muted: p.ink2,
  placeholder: p.ink2,
  outline: p.ctl,
  mint: p.brand,
  warning: p.bad,
  amber: p.warn,
  tinted: p.soft,
  tile: p.tile,
  tileBorder: p.line,
  band: p.soft,
  green: p.brand,
  greenSoft: p.bg,
  onGreen: p.onbrand,
  glass: p.card,
  pack: p.pack,
  onpack: p.onpack,
  blank: p.blank,
  edge: p.edge,
  press: p.press,
  /** Ink at 8 %, seen on every ground. */
  hint: `${p.ink}14`,
  /** Ink at 25 %. */
  selection: `${p.ink}40`,
});

export const themes = {
  dark: names(shared.plain.dark),
  light: names(shared.plain.light),
};

export type Palette = (typeof themes)["dark"];

/** WCAG relative-luminance contrast ratio of two #RRGGBB colours. */
export function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
