import { readShopLink } from "@thriftto/core/links";
import type { ShopSource } from "./run.ts";

const id = (href: string) => {
  const link = readShopLink(href);
  return link.status === "product" && link.store === "myntra"
    ? link.productId
    : undefined;
};

/**
 * NOT PROVEN: only a category page was seen, never a search by typed words.
 * The one place that knows this address.
 */
function search(words: string) {
  const asked = words.trim();
  const slug = asked.toLowerCase().replace(/\s+/g, "-");
  return `https://www.myntra.com/${encodeURIComponent(slug)}?rawQuery=${encodeURIComponent(asked)}`;
}

const myntra: ShopSource = {
  id: "myntra",
  mode: "shopping",
  site: "myntra",
  hosts: ["www.myntra.com", "myntra.com"],
  frames: [],
  pictures: ["assets.myntassets.com"],
  name: "Myntra",
  search,
  product: (productId) => `https://www.myntra.com/${productId}`,
  shows(asked, href) {
    const [from, to] = [new URL(asked), new URL(href)];
    // Myntra moves a product to its long address. A list stays where it was.
    return id(asked)
      ? id(asked) === id(href)
      : from.pathname === to.pathname &&
          from.searchParams.toString() === to.searchParams.toString();
  },
};

export default myntra;
