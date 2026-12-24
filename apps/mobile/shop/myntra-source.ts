import { readShopLink } from "@thriftto/core/links";
import type { ShopSource } from "./run.ts";

const id = (href: string) => {
  const link = readShopLink(href);
  return link.status === "product" && link.store === "myntra"
    ? link.productId
    : undefined;
};

/**
 * The address of a search typed into the shop's own box, seen once for two plain
 * words. NOT PROVEN: opening it directly, one word, punctuation.
 */
function search(words: string) {
  const asked = words.trim();
  // Only letters (with their vowel signs) and digits go into the path.
  const path = asked
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{M}\p{N}]/gu, ""))
    .filter(Boolean)
    .join("-");
  return `https://www.myntra.com/${encodeURIComponent(path)}?rawQuery=${encodeURIComponent(asked)}`;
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
    // Myntra moves a product to its long address. A search may get another path,
    // which the reader checks against the data, but no other query.
    return id(asked)
      ? id(asked) === id(href)
      : from.searchParams.toString() === to.searchParams.toString();
  },
};

export default myntra;
