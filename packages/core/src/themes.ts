// Generated, don't edit. Run: node packages/core/scripts/themes.ts
export type ThemeId = "plain";

export type ColourName =
  | "bg"
  | "card"
  | "tile"
  | "press"
  | "line"
  | "ctl"
  | "edge"
  | "ink"
  | "ink2"
  | "brand"
  | "onbrand"
  | "soft"
  | "pack"
  | "onpack"
  | "blank"
  | "warn"
  | "warnbg"
  | "bad"
  | "badbg"
  | "tint1"
  | "tint2"
  | "tint3"
  | "tint4"
  | "scrim"
  | "shade"
  | "shade2"
  | "land"
  | "block"
  | "road"
  | "main"
  | "case"
  | "park"
  | "water"
  | "maptext";

/** `lift` is the raised shadow, ready for CSS box-shadow and React Native boxShadow. */
export type Palette = Readonly<Record<ColourName | "lift", string>>;

export const themes: Readonly<
  Record<ThemeId, Readonly<{ light: Palette; dark: Palette }>>
> = {
  "plain": {
    "light": {
      "bg": "#FFFFFF",
      "card": "#FFFFFF",
      "tile": "#F5F5F5",
      "press": "#E8E8E8",
      "line": "#E6E6E6",
      "ctl": "#7A7A7A",
      "edge": "#EDEDED",
      "ink": "#000000",
      "ink2": "#5E5E5E",
      "brand": "#000000",
      "onbrand": "#FFFFFF",
      "soft": "#F2F2F2",
      "pack": "#FFFFFF",
      "onpack": "#000000",
      "blank": "#BDBDBD",
      "warn": "#8A5000",
      "warnbg": "#FFF6E6",
      "bad": "#B3261E",
      "badbg": "#FDEFED",
      "tint1": "#F5F5F5",
      "tint2": "#F5F5F5",
      "tint3": "#F5F5F5",
      "tint4": "#F5F5F5",
      "scrim": "rgba(0,0,0,.45)",
      "shade": "rgba(0,0,0,.08)",
      "shade2": "rgba(0,0,0,.10)",
      "land": "#F3F3F1",
      "block": "#EBEBE8",
      "road": "#FFFFFF",
      "main": "#FFFFFF",
      "case": "#D8D8D5",
      "park": "#DBE8D4",
      "water": "#CDE1EA",
      "maptext": "#5A5A5A",
      "lift": "0px 1px 2px rgba(0,0,0,.08), 0px 6px 20px rgba(0,0,0,.10)"
    },
    "dark": {
      "bg": "#000000",
      "card": "#141414",
      "tile": "#1C1C1C",
      "press": "#2C2C2C",
      "line": "#2A2A2A",
      "ctl": "#808080",
      "edge": "#2E2E2E",
      "ink": "#FFFFFF",
      "ink2": "#B0B0B0",
      "brand": "#FFFFFF",
      "onbrand": "#000000",
      "soft": "#1F1F1F",
      "pack": "#FFFFFF",
      "onpack": "#000000",
      "blank": "#5A5A5A",
      "warn": "#F0BE70",
      "warnbg": "#2A2010",
      "bad": "#FF9C92",
      "badbg": "#321A17",
      "tint1": "#1C1C1C",
      "tint2": "#1C1C1C",
      "tint3": "#1C1C1C",
      "tint4": "#1C1C1C",
      "scrim": "rgba(0,0,0,.7)",
      "shade": "rgba(0,0,0,0)",
      "shade2": "rgba(0,0,0,0)",
      "land": "#0F1011",
      "block": "#17191A",
      "road": "#2A2D2F",
      "main": "#3A3E41",
      "case": "#050505",
      "park": "#14241A",
      "water": "#0F222B",
      "maptext": "#A8A8A8",
      "lift": "0px 1px 2px rgba(0,0,0,0), 0px 6px 20px rgba(0,0,0,0)"
    }
  }
};
