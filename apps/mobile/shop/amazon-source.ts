import { readShopLink } from "@thriftto/core/links";
import type { ShopSource } from "./run.ts";

const id = (href: string) => {
  const link = readShopLink(href);
  return link.status === "product" && link.store === "amazon"
    ? link.productId
    : undefined;
};

const amazon: ShopSource = {
  id: "amazon",
  mode: "shopping",
  site: "amazon",
  hosts: ["www.amazon.in", "amazon.in"],
  frames: [],
  name: "Amazon",
  pictures: ["m.media-amazon.com", "images-eu.ssl-images-amazon.com"],
  search: (words) => `https://www.amazon.in/s?k=${encodeURIComponent(words)}`,
  product: (asin) => `https://www.amazon.in/dp/${asin}`,
  shows(asked, href) {
    const [from, to] = [new URL(asked), new URL(href)];
    const words = from.searchParams.get("k");
    return words === null
      ? !!id(asked) && id(asked) === id(href)
      : /^(?:\/-\/[a-z]{2})?\/s(?:\/|$)/.test(to.pathname) &&
          to.searchParams.get("k") === words &&
          // One department or a grocery store has its own stock and prices.
          ![...to.searchParams.keys()].some((name) =>
            /^(?:i|fpw|almbrandid)$/i.test(name),
          );
  },
};

export default amazon;
