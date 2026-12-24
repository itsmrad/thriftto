import type { Offer } from "@thriftto/core/shop";
import type { ShopRead } from "./run.ts";

/** ₹1,23,499 or ₹99.50 */
export function rupees(paise: number) {
  const [whole = "", part] = (paise / 100)
    .toFixed(paise % 100 ? 2 : 0)
    .split(".");
  const grouped = whole.replace(/(\d)(?=(\d{2})+\d$)/g, "$1,");
  return `₹${grouped}${part ? `.${part}` : ""}`;
}

export const priceText = (offer: Offer) =>
  offer.pricePaise !== null
    ? rupees(offer.pricePaise)
    : offer.inStock === false
      ? "Out of stock"
      : "No price shown";

/** The shop's own words, with the PIN they are for. */
export function deliveryText({ delivery }: Offer) {
  if (!delivery) return;
  const charge =
    delivery.chargePaise === null
      ? undefined
      : delivery.chargePaise
        ? `${rupees(delivery.chargePaise)} delivery`
        : "Free delivery";
  const words = delivery.dateText ?? charge;
  if (!words) return;
  return delivery.pin ? `${words}, PIN ${delivery.pin}` : words;
}

/** Neither a fault nor a pause of the shop. */
export const waitText = (name: string) =>
  `${name} is read when your grocery search is done.`;

/** The next whole minute: in the one it ends in, the pause still holds. */
function clock(retryAt: string) {
  const at = new Date(Math.ceil(Date.parse(retryAt) / 60_000) * 60_000);
  return `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** Said when a shop gave no result. `open`: the user has something to do on its page. */
export function problem(
  read: Exclude<ShopRead, { state: "ok" }> | { state: "no-search" },
  name: string,
): { title: string; text: string; open?: true } {
  switch (read.state) {
    case "no-search":
      return {
        title: `${name} can’t be searched for this`,
        text: `Open ${name} and search there, or try other words.`,
        open: true,
      };
    case "empty":
      return {
        title: `${name} found nothing`,
        text: "Try other or fewer words.",
      };
    case "needs-user":
      return read.why === "check"
        ? {
            title: `${name} wants a quick check from you`,
            text: `Open its page and finish the check. “Try again” works from ${clock(read.retryAt)}.`,
            open: true,
          }
        : {
            title: `${name} asks you to sign in`,
            text: "Open its page and sign in there, then try again.",
            open: true,
          };
    case "blocked":
      return {
        title: `${name} refused this request`,
        text: `thriftto won’t ask again before ${clock(read.retryAt)}.`,
        open: true,
      };
    case "changed":
      return {
        title: `We can’t read ${name}’s page`,
        text: "It may have changed, so nothing from it is shown.",
        open: true,
      };
    case "unreached":
      if (read.why === "groceries")
        return {
          title: `${name} was not read`,
          text: "Your grocery searches came first each time. Try again when they are done.",
        };
      return read.why === "offline"
        ? {
            title: "You’re offline",
            text: `${name} was not checked.`,
          }
        : {
            title: `${name} didn’t answer in time`,
            text: "Try again in a moment.",
          };
  }
}
