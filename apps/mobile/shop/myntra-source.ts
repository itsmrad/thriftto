import { readShopLink } from "@thriftto/core/links";
import type { ShopSource } from "./run.ts";

const id = (href: string) => {
  const link = readShopLink(href);
  return link.status === "product" && link.store === "myntra"
    ? link.productId
    : undefined;
};

// Myntra's own pages live where a one-word search would go. Compared without
// spaces or punctuation, so "log out" is "logout".
const PAGES = new Set(
  (
    "about aboutus account address addresses bag careers cart checkout contact " +
    "contactus coupons faqs giftcard giftcards help insider login logout " +
    "mynsiderpage myntrainsider myorders offers orders payment payments " +
    "privacypolicy profile register returns settings shop signin signout " +
    "signup sitemap studio tac termsofuse user wallet wishlist"
  ).split(" "),
);

/**
 * The address of a search typed into the shop's own box, seen once for two plain
 * words. NOT PROVEN: opening it directly, one word, punctuation.
 * Nothing: these words would open another page, so no address is asked.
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
  // No letter: the home page, or a product's address (5 to 10 digits).
  if (!/\p{L}/u.test(path) || PAGES.has(path.replaceAll("-", ""))) return;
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
