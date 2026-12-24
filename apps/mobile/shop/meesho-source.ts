import { readShopLink } from "@thriftto/core/links";
import type { ShopSource } from "./run.ts";

const code = (href: string) => {
  const link = readShopLink(href);
  return link.status === "product" && link.store === "meesho"
    ? link.productId
    : undefined;
};

const meesho: ShopSource = {
  id: "meesho",
  mode: "shopping",
  site: "meesho",
  hosts: ["www.meesho.com", "meesho.com"],
  frames: [],
  pictures: ["images.meesho.com"],
  name: "Meesho",
  search: (words) =>
    `https://www.meesho.com/search?q=${encodeURIComponent(words)}`,
  product: (id) => `https://www.meesho.com/s/p/${id}`,
  shows(asked, href) {
    const [from, to] = [new URL(asked), new URL(href)];
    const words = from.searchParams.get("q");
    return words === null
      ? !!code(asked) && code(asked) === code(href)
      : to.pathname === "/search" && to.searchParams.get("q") === words;
  },
};

export default meesho;
