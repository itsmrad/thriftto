import { z } from "zod";
import { type IsoTime, text } from "./shop.js";

export type Mode = "groceries" | "shopping" | "rides" | "food";

/** Sources on one site share a login, so they share a pause and a page slot. */
export const SOURCES = {
  blinkit: { mode: "groceries", site: "blinkit" },
  zepto: { mode: "groceries", site: "zepto" },
  instamart: { mode: "groceries", site: "swiggy" },
  bigbasket: { mode: "groceries", site: "bigbasket" },
  "amazon-now": { mode: "groceries", site: "amazon" },
  "flipkart-minutes": { mode: "groceries", site: "flipkart" },
  jiomart: { mode: "groceries", site: "jiomart" },
  amazon: { mode: "shopping", site: "amazon" },
  flipkart: { mode: "shopping", site: "flipkart" },
  meesho: { mode: "shopping", site: "meesho" },
  myntra: { mode: "shopping", site: "myntra" },
  uber: { mode: "rides", site: "uber" },
  ola: { mode: "rides", site: "ola" },
  rapido: { mode: "rides", site: "rapido" },
  swiggy: { mode: "food", site: "swiggy" },
  zomato: { mode: "food", site: "zomato" },
} as const satisfies Record<string, { mode: Mode; site: string }>;

export type SourceId = keyof typeof SOURCES;
export type Site = (typeof SOURCES)[SourceId]["site"];

/** The plain-data part of an adapter. Its readers and steps live in the app. */
export type Adapter = {
  id: SourceId;
  mode: Mode;
  site: Site;
  /** Hosts the page itself may show. */
  hosts: readonly string[];
  /** Hosts allowed inside frames of that page. */
  frames: readonly string[];
  /** Bank and payment hosts the page itself may show, only while the user pays. */
  pay?: readonly string[];
};

/** The plain-data part of one page load. */
export type PageRequest = {
  source: SourceId;
  url: string;
  keep: "once" | "warm" | "held";
  timeoutMs: number;
};

const code = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);

/** What a page script may say about its page. The app adds every time itself. */
export function pageAnswerSchema<T extends z.ZodType>(data: T) {
  return z.discriminatedUnion("state", [
    z.strictObject({ state: z.literal("ok"), data }),
    /** Only when the page itself says there is nothing. */
    z.strictObject({ state: z.literal("empty") }),
    z.strictObject({
      state: z.literal("needs-user"),
      why: z.enum(["sign-in", "location", "check", "choice"]),
    }),
    z.strictObject({ state: z.literal("blocked") }),
    /** The page was not understood, so it gives no price. */
    z.strictObject({ state: z.literal("changed"), code }),
    z.strictObject({
      state: z.literal("closed"),
      opensAt: text(64).nullable(),
    }),
  ]);
}

export type PageAnswer<T> = z.infer<
  ReturnType<typeof pageAnswerSchema<z.ZodType<T>>>
>;

/** The one result of a page load, as the screens get it. */
export type Read<T> =
  | { state: "ok"; data: T; at: IsoTime }
  | { state: "empty"; at: IsoTime }
  | {
      state: "needs-user";
      why: "sign-in" | "location" | "check" | "choice";
    }
  | { state: "blocked"; retryAt: IsoTime }
  | { state: "changed"; code: string }
  | { state: "closed"; opensAt: string | null }
  | { state: "offline" }
  | { state: "timeout" }
  | { state: "off" };
