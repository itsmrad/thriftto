/** One design system for the shopping screens: spacing, type, radii, elevation and colour. */

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;

const ramp = (
  fontSize: number,
  lineHeight: number,
  fontWeight: "400" | "500" | "600" | "700" | "800",
) => ({ fontSize, lineHeight, fontWeight });

export const type = {
  caption: ramp(12, 16, "500"),
  meta: ramp(13, 18, "400"),
  label: ramp(13, 18, "600"),
  body: ramp(15, 20, "400"),
  bodyStrong: ramp(15, 20, "600"),
  title: ramp(17, 22, "700"),
  price: ramp(20, 24, "800"),
  heading: ramp(24, 28, "800"),
  display: ramp(28, 34, "800"),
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
    ink: "#0B0D0C",
    surface: "#171A19",
    raised: "#1F2321",
    border: "#2C3330",
    ivory: "#F2F4F3",
    muted: "#A9B3AE",
    placeholder: "#8F9A95",
    outline: "#5E6B65",
    mint: "#5BD88E",
    warning: "#FFB4A1",
    tinted: "#173323",
    tile: "#F2F4F3",
    tileBorder: "#F2F4F3",
    green: "#4CD681",
    greenSoft: "#11261A",
    onGreen: "#05180C",
    glass: "#0B0D0CB3",
    hint: "#FFFFFF17",
  },
  light: {
    ink: "#F4F6F5",
    surface: "#FFFFFF",
    raised: "#F4F6F5",
    border: "#E1E6E3",
    ivory: "#111714",
    muted: "#56625D",
    placeholder: "#66726D",
    outline: "#8A9892",
    mint: "#0A7A1C",
    warning: "#B3261E",
    tinted: "#E7F5EA",
    tile: "#FFFFFF",
    tileBorder: "#E1E6E3",
    green: "#0A7A1C",
    greenSoft: "#EEF8F0",
    onGreen: "#FFFFFF",
    glass: "#FFFFFFB3",
    hint: "#0000000F",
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
