import type { ShopSource } from "./run.ts";

/** Look kit only: Flipkart has no reader yet, so its script gives no offer. */
const flipkart: ShopSource = {
  id: "flipkart",
  mode: "shopping",
  site: "flipkart",
  hosts: ["www.flipkart.com", "flipkart.com", "m.flipkart.com"],
  frames: [],
  pictures: [],
  name: "Flipkart",
  search: (words) =>
    `https://www.flipkart.com/search?q=${encodeURIComponent(words)}`,
  product: (pid) => `https://www.flipkart.com/product/p/itm?pid=${pid}`,
  shows: () => false,
};

export default flipkart;
