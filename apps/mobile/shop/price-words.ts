import type { ShopStore } from "@thriftto/core/shop";
import type { Story, Watched } from "../history/index.ts";
import { recent } from "../history/tracker.ts";
import { rupees } from "./words.ts";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export const SHOPS: Record<ShopStore, string> = {
  amazon: "Amazon",
  flipkart: "Flipkart",
  meesho: "Meesho",
  myntra: "Myntra",
};

type Time = string | number;

/** 3 Jan, with the year when it is not this one. */
export function dayText(time: Time, now: Date) {
  const at = new Date(time);
  const day = `${at.getDate()} ${MONTHS[at.getMonth()]}`;
  return at.getFullYear() === now.getFullYear()
    ? day
    : `${day} ${at.getFullYear()}`;
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** "at 9:05" today, "on 3 Jan" before. */
export function when(time: Time, now: Date) {
  const at = new Date(time);
  return sameDay(at, now)
    ? `at ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`
    : `on ${dayText(time, now)}`;
}

type Stock = Pick<Story, "current" | "soldOutAt">;

/** When it was last seen sold out, if that is the last thing known. The mark
 *  alone doesn't say so: a later page may have shown a price. */
export function soldOut({ current, soldOutAt }: Stock): string | undefined {
  if (current && current.inStock !== false) return;
  const times = [soldOutAt, current?.at].filter((at) => !!at) as string[];
  return times.sort().at(-1);
}

/** The latest price or the sell-out, with its time. */
export function seenText(item: Stock, now: Date) {
  const gone = soldOut(item);
  if (gone) return `Sold out, seen ${when(gone, now)}`;
  return item.current
    ? `Seen ${when(item.current.at, now)}`
    : "No price seen yet";
}

/** The reader doesn't know whose price it is. That is no sign of a sign-in:
 *  some shops' pages never say, to a guest either. */
export const NOT_EVERYONES = "This price may not be the same for everyone";

/** The notice of a fall in price. */
export function fallText(item: Watched, now: Date): string | undefined {
  const { fall, targetPaise } = item;
  if (!fall) return;
  const parts = [];
  if (targetPaise !== null && fall.paise <= targetPaise)
    parts.push(`At or under your price of ${rupees(targetPaise)}`);
  if (fall.was)
    parts.push(
      `${rupees(fall.was.paise - fall.paise)} less than ${when(fall.was.at, now)}`,
    );
  if (!parts.length) return;
  const text = parts.join(", ");
  return item.signedIn ? `${text}. ${NOT_EVERYONES}` : text;
}

type Check = NonNullable<Watched["check"]>;

function whyText(why: Check["why"], shop: string) {
  return {
    empty: `${shop} showed no price for it.`,
    "needs-user": `${shop} wants a quick check or a sign-in on its page.`,
    blocked: `${shop} refused.`,
    changed: `We can’t read ${shop}’s page.`,
    unreached: `${shop} didn’t answer.`,
  }[why ?? "unreached"];
}

/** How the last look on opening went. `rest` is the look, at any product, after
 *  which the shop is left alone. */
export function checkText(item: Watched, now: Date, rest?: Check): string {
  const { check, key } = item;
  const text = lookText(item, now);
  if (!rest || (check && recent(check.at, now.getTime()))) return text;
  const why = whyText(rest.why, SHOPS[key.store as ShopStore]);
  return `${text.replace(/\.$/, "")}. No check for now: ${why}`;
}

function lookText({ check, key }: Watched, now: Date): string {
  if (!check) return "Not checked yet";
  const shop = SHOPS[key.store as ShopStore];
  const at = when(check.at, now);
  switch (check.state) {
    case "checking":
      return "Checking";
    case "cut-short":
      return `The check ${at} was cut short`;
    case "ok":
      return `Checked ${at}`;
    case "failed":
      return `Couldn’t check ${at}. ${whyText(check.why, shop)}`;
  }
}

/** The lines above the chart: the lowest price, since when, and how thin it is. */
export function storyText(story: Story, now: Date): string[] {
  const { lowest, trackingSince, days, words, cut, apart, signedIn } = story;
  if (!trackingSince) return [];
  const since = dayText(trackingSince, now);
  return [
    lowest &&
      `Lowest seen: ${rupees(lowest.pricePaise)} on ${dayText(lowest.at, now)}`,
    // Thin: no word on whether a price is good.
    `Tracking since ${since}${words ? `. ${words}` : `, seen on ${days} days`}`,
    cut && `Prices before ${since} were dropped to save space`,
    // The page doesn't always prove a sign-in, so none is claimed.
    apart &&
      (signedIn
        ? "Prices for everyone aren’t counted here."
        : "Prices that may not be the same for everyone aren’t counted here."),
  ].filter((line): line is string => !!line);
}
