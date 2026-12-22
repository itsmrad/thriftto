/* What the site says about each mode, the same on home and /app. A mode "works" only once it
   is proven; until then groceries are being tested and the rest are on their way. */
const coming = "On its way";
// Said wherever Instamart is named as a store the app searches. Remove once it works.
export const instamart = "Instamart isn’t working yet.";

export const modes = {
  groceries: {
    name: "Groceries",
    status: "In the app, still being tested",
    count: "7 stores, still being tested",
    short: "Blinkit, Zepto and 5 more stores",
    where:
      "Blinkit, Zepto, Instamart, BigBasket, JioMart, Flipkart Minutes and Amazon Now.",
    site: "These pages show no grocery prices. Sharing them from the app isn’t built yet.",
    app: `In the app, still being tested. It searches the stores for your delivery location and adds items to the cart of the store you choose. ${instamart}`,
  },
  food: {
    name: "Food delivery",
    status: coming,
    count: coming,
    short: "Swiggy, Zomato and 3 more",
    where: "Swiggy, Zomato, Toing, Bistro and Swish.",
    site: "No dish prices. They change by address and by the hour.",
    app: "On its way: the same dish across apps, with fees and delivery time.",
  },
  shopping: {
    name: "Shopping",
    status: coming,
    count: coming,
    short: "Amazon, Flipkart, Meesho, Myntra",
    where: "Amazon, Flipkart, Meesho and Myntra.",
    site: "No prices. Price history is planned, and sharing isn’t built yet.",
    app: "On its way: each store’s price, delivery dates and price alerts.",
  },
  rides: {
    name: "Rides",
    status: coming,
    count: coming,
    short: "Uber, Ola and Rapido",
    where: "Uber, Ola and Rapido.",
    site: "No fares. They change from one minute to the next.",
    app: "On its way: fares for one trip side by side. You’ll sign in and book on the company’s own page inside thriftto.",
  },
} as const;

export type Mode = keyof typeof modes;
