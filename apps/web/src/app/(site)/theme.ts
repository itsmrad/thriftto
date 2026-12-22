import { defaultTheme, themeIds } from "../themes.ts";

/** The theme to load. Only the preview (THRIFTTO_PREVIEW=1) lets a visitor pick one. */
export function pickTheme(
  picked: string | undefined,
  ids: readonly string[] = themeIds,
): string {
  return process.env.THRIFTTO_PREVIEW === "1" && picked && ids.includes(picked)
    ? picked
    : defaultTheme;
}
