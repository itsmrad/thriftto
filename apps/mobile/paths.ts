const SENSITIVE = new Set([
  "cart",
  "viewcart",
  "basket",
  "checkout",
  "payment",
  "payments",
  "pay",
  "address",
  "addresses",
  "order",
  "orders",
  "wallet",
  "buy",
]);

/** Cart, checkout, payment, order and address pages: thriftto never captures or loads them in the background. */
export function sensitivePath(href: string) {
  const url = URL.parse(href);
  if (!url) return true;
  return url.pathname
    .toLowerCase()
    .split("/")
    .some(
      (segment) =>
        SENSITIVE.has(segment) ||
        segment.startsWith("checkout") ||
        segment.startsWith("payment"),
    );
}
