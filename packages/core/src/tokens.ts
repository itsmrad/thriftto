/**
 * Everything about the look that isn't a colour, the same in every theme. Sizes in px, times in ms.
 * After a change here or in ../themes/, run: node packages/core/scripts/themes.ts
 */
import type { ThemeId } from "./themes.js";

export const defaultTheme = "current" satisfies ThemeId;

export const font = "Figtree";

export const type = {
  display: { size: 28, line: 32, weight: 700 },
  title: { size: 22, line: 27, weight: 700 },
  head: { size: 18, line: 24, weight: 700 },
  body: { size: 16, line: 23, weight: 400 },
  strong: { size: 16, line: 22, weight: 600 },
  label: { size: 14, line: 19, weight: 600 },
  small: { size: 14, line: 19, weight: 400 },
  micro: { size: 12, line: 16, weight: 400 },
} as const;

export const space = {
  s1: 4,
  s2: 8,
  s3: 12,
  s4: 16,
  s5: 24,
  s6: 32,
} as const;

export const radius = { r1: 12, r2: 16, r3: 24, pill: 99 } as const;

export const motion = {
  fast: 160,
  mid: 280,
  slow: 460,
  /** cubic-bezier control points */
  out: [0.22, 1, 0.36, 1],
} as const;

/** The raised shadow. Each layer takes its colour from the theme. */
export const lift = [
  { y: 1, blur: 2, colour: "shade" },
  { y: 6, blur: 20, colour: "shade2" },
] as const;
