import { readShopLink } from "@thriftto/core/links";
import type { ShopSource } from "./run.ts";

const pid = (href: string) => {
  const link = readShopLink(href);
  return link.status === "product" && link.store === "flipkart"
    ? link.productId
    : undefined;
};

const flipkart: ShopSource = {
  id: "flipkart",
  mode: "shopping",
  site: "flipkart",
  hosts: ["www.flipkart.com", "flipkart.com"],
  frames: [],
  pictures: ["rukminim1.flixcart.com", "rukminim2.flixcart.com"],
  name: "Flipkart",
  search: (words) =>
    `https://www.flipkart.com/search?q=${encodeURIComponent(words)}`,
  product: (id) => `https://www.flipkart.com/product/p/itm?pid=${id}`,
  shows(asked, href) {
    const [from, to] = [new URL(asked), new URL(href)];
    const words = from.searchParams.get("q");
    return words === null
      ? !!pid(asked) && pid(asked) === pid(href)
      : to.pathname === "/search" &&
          to.searchParams.getAll("q").join("\n") === words &&
          // A filter, another order, a later page or the groceries: not what was asked.
          ![...to.searchParams].some(
            ([name, value]) =>
              /^(?:p(?:\[.*)?|sort|page)$/i.test(name) ||
              (/^marketplace$/i.test(name) && !/^flipkart$/i.test(value)),
          );
  },
};

export default flipkart;
