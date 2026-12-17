/** One design system for the shopping screens: spacing, type, radii, elevation and colour. */

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;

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

export const radius = { s: 8, m: 12, l: 16, xl: 24, pill: 999 } as const;

export const elevation = {
  sheet: "0px 12px 32px #0000004D",
  raised: "0px 2px 8px #0000001F",
} as const;

/** Text never scales past this in dense grid cells; layout heights use the same cap. */
export const GRID_TEXT_SCALE = 1.5;

export const themes = {
  dark: {
    ink: "#17161B",
    surface: "#212027",
    raised: "#302F36",
    border: "#3F3F48",
    ivory: "#F3F3F4",
    muted: "#A1A1A8",
    placeholder: "#8E8E95",
    outline: "#6B6B72",
    mint: "#3DCB6C",
    warning: "#FFB4A1",
    amber: "#F2B544",
    tinted: "#13281B",
    tile: "#212027",
    tileBorder: "#212027",
    band: "#29303D",
    green: "#3DCB6C",
    greenSoft: "#17161B",
    onGreen: "#04150A",
    glass: "#17161BB3",
    hint: "#FFFFFF14",
  },
  light: {
    ink: "#FFFFFF",
    surface: "#FFFFFF",
    raised: "#F2F3F5",
    border: "#E3E3E6",
    ivory: "#141416",
    muted: "#5E5E66",
    placeholder: "#6B6B73",
    outline: "#8B8B93",
    mint: "#0B7A2A",
    warning: "#B3261E",
    amber: "#B26B00",
    tinted: "#E8F5EC",
    tile: "#FFFFFF",
    tileBorder: "#E3E3E6",
    band: "#F2F4F8",
    green: "#0B7A2A",
    greenSoft: "#FFFFFF",
    onGreen: "#FFFFFF",
    glass: "#FFFFFFB3",
    hint: "#0000000D",
  },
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
