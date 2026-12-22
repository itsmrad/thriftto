// Generated, don't edit. Run: node packages/core/scripts/themes.ts
export type ThemeId = "current";

export type ColourName =
  | "bg"
  | "card"
  | "tile"
  | "press"
  | "line"
  | "ctl"
  | "ink"
  | "ink2"
  | "brand"
  | "onbrand"
  | "soft"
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
  "current": {
    "light": {
      "bg": "#FFFFFF",
      "card": "#FFFFFF",
      "tile": "#F4F4F2",
      "press": "#ECECEA",
      "line": "#E6E6E3",
      "ctl": "#85898C",
      "ink": "#1B1D1F",
      "ink2": "#5C6165",
      "brand": "#00696F",
      "onbrand": "#FFFFFF",
      "soft": "#E2F1F0",
      "warn": "#8F5200",
      "warnbg": "#FDF1DD",
      "bad": "#B3261E",
      "badbg": "#FCEBE9",
      "tint1": "#E9F2DF",
      "tint2": "#FBE9D8",
      "tint3": "#DDEEF0",
      "tint4": "#FAE5E0",
      "scrim": "rgba(15,20,20,.42)",
      "shade": "rgba(20,25,25,.09)",
      "shade2": "rgba(20,25,25,.12)",
      "land": "#EFEFEA",
      "block": "#E7E7E0",
      "road": "#FFFFFF",
      "main": "#FFFFFF",
      "case": "#D9D9D1",
      "park": "#D3E6C6",
      "water": "#BFDDE6",
      "maptext": "#5A5F62",
      "lift": "0px 1px 2px rgba(20,25,25,.09), 0px 6px 20px rgba(20,25,25,.12)"
    },
    "dark": {
      "bg": "#121415",
      "card": "#1D2021",
      "tile": "#272B2C",
      "press": "#303536",
      "line": "#2E3334",
      "ctl": "#73797C",
      "ink": "#F3F4F4",
      "ink2": "#A5ABAE",
      "brand": "#5CCFCB",
      "onbrand": "#04292A",
      "soft": "#17383A",
      "warn": "#F0BD6A",
      "warnbg": "#35291A",
      "bad": "#FF9C92",
      "badbg": "#3C211F",
      "tint1": "#27331F",
      "tint2": "#3A2B20",
      "tint3": "#1C3437",
      "tint4": "#3B2623",
      "scrim": "rgba(0,0,0,.6)",
      "shade": "rgba(0,0,0,.4)",
      "shade2": "rgba(0,0,0,.45)",
      "land": "#1D2122",
      "block": "#23282A",
      "road": "#343B3D",
      "main": "#465053",
      "case": "#181B1C",
      "park": "#24382A",
      "water": "#17333D",
      "maptext": "#929A9C",
      "lift": "0px 1px 2px rgba(0,0,0,.4), 0px 6px 20px rgba(0,0,0,.45)"
    }
  }
};
