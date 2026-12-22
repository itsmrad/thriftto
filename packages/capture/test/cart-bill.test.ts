import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { readCartBill } from "../dist/parsers/cart-bill.js";

// Every page here is constructed. Only the labels and amounts of the two "seen" carts come from real ones.
const read = (html: string) =>
  readCartBill(
    parseHTML(`<html><body>${html}</body></html>`).document.documentElement,
  );
const row = (label: string, amount: string) =>
  `<div><span>${label}</span><span>${amount}</span></div>`;
/** A bill for items worth ₹86. */
const bill = (total: number, ...lines: string[]) =>
  read(
    row("Items total", "₹86") +
      lines.join("") +
      row("Grand total", `₹${total}`),
  );
const fees = (total: number, ...lines: string[]) => {
  const { delivery, handling, smallCart, other } = bill(total, ...lines).fees;
  return [delivery, handling, smallCart, other];
};
const UNREAD = [null, null, null, null];
const delivery = row("Delivery charge", "₹25");

test("constructed page with the labels of a seen Blinkit cart: every fee is read and unnamed fees were not charged", () => {
  assert.deepEqual(bill(113, delivery, row("Handling charge", "₹2")), {
    itemsPaise: 8600,
    fees: { delivery: 2500, handling: 200, smallCart: 0, other: 0 },
    otherLabels: [],
    minimum: { state: "unknown" },
  });
});

test("constructed page with the labels of a seen JioMart cart: no bill, and the minimum stays unclear", () => {
  const reading = read(
    `<div><p>Minimum order value ₹199</p><p>Add items worth ₹163 from groceries</p></div>
    <p>Shop for ₹163 more to get Free delivery on Quick grocery order</p>
    <p>Delivery Before 10:00 AM</p>${row("To Pay", "₹66.00")}`,
  );
  assert.equal(reading.itemsPaise, null);
  assert.deepEqual(Object.values(reading.fees), UNREAD);
  assert.deepEqual(reading.minimum, { state: "unclear", paise: 19900 });
});

test("constructed bill: FREE is a real zero and a struck-through old fee is not counted", () => {
  const handling = row("Handling charge", "₹2");
  for (const amount of [
    "FREE",
    "<s>₹30</s> <b>FREE</b>",
    "<del>₹30</del> ₹0",
    '<span class="line-through">₹30</span> FREE',
    '<span style="text-decoration: line-through"><i>₹30</i></span> ₹0',
  ])
    assert.deepEqual(
      fees(88, row("Delivery charge", amount), handling),
      [0, 200, 0, 0],
      amount,
    );
  assert.deepEqual(
    fees(111, row("Delivery charge", "<s>₹30</s> ₹25")),
    [2500, 0, 0, 0],
  );
  // Two amounts without a line through one of them: nobody knows which is charged.
  assert.deepEqual(fees(111, row("Delivery charge", "₹30 ₹25")), UNREAD);
});

test("constructed bill: a charge under an unknown label counts as other, by its name", () => {
  const reading = bill(
    131,
    delivery,
    row("Small cart fee", "₹12"),
    row("Late night surcharge", "₹5"),
    row("Rain fee", "₹3"),
  );
  assert.deepEqual(reading.fees, {
    delivery: 2500,
    handling: 0,
    smallCart: 1200,
    other: 800,
  });
  assert.deepEqual(reading.otherLabels, ["Late night surcharge", "Rain fee"]);
});

test("constructed page without a whole bill gives no fee", () => {
  for (const html of [
    "",
    row("Delivery charge", "₹25"),
    row("Items total", "₹86") + delivery,
    delivery + row("Grand total", "₹111"),
    `<div style="display:none" hidden>${row("Items total", "₹86")}</div>${delivery}${row("Grand total", "₹111")}`,
  ]) {
    const { itemsPaise, fees } = read(html);
    assert.equal(itemsPaise, null, html);
    assert.deepEqual(Object.values(fees), UNREAD, html);
  }
  // Two deliveries, each with items of its own.
  assert.equal(bill(161, delivery, row("Items total", "₹50")).itemsPaise, null);
});

test("constructed bill whose lines don't add up to the total shown gives no fee", () => {
  assert.deepEqual(fees(113, delivery), UNREAD);
  assert.deepEqual(fees(86, delivery), UNREAD);
  // Hidden from the buyer, also when only an outer element is hidden.
  assert.deepEqual(
    fees(113, delivery, `<div hidden>${row("Handling charge", "₹2")}</div>`),
    UNREAD,
  );
});

test("constructed bill: a fee named without its amount is unknown, never zero", () => {
  for (const note of [
    "<p>Delivery charge: shown at checkout</p>",
    row("Delivery charge", "—"),
    "<div>Delivery charge <b>₹5 packing</b></div>",
  ])
    assert.equal(
      fees(
        note.includes("₹5") ? 93 : 88,
        row("Handling charge", "₹2"),
        note,
      )[0],
      null,
      note,
    );
  assert.deepEqual(fees(106, row("Delivery and handling charge", "₹20")), [
    null,
    null,
    0,
    0,
  ]);
});

test("constructed bill: a member's, payment-dependent or chosen amount is no fee for everyone", () => {
  for (const label of [
    "Delivery charge for Gold members",
    "Delivery charge with UPI",
    "Delivery partner tip",
  ])
    assert.deepEqual(fees(86, row(label, "FREE")), [null, 0, 0, 0], label);
  assert.deepEqual(fees(96, row("Donation", "₹10")), [0, 0, 0, null]);
  // The reason may stand in a line of its own, and doesn't say which fee it lowered.
  assert.deepEqual(
    fees(86, row("Delivery charge", "FREE"), "<p>Your Plus benefit</p>"),
    UNREAD,
  );
});

test("constructed bill: coupons and wallet money are never counted, and a fee they lowered is unknown", () => {
  for (const amount of ["-₹20", "−₹20", "₹20", "- ₹20"])
    assert.deepEqual(
      fees(91, delivery, row("Coupon discount", amount)),
      [2500, 0, 0, 0],
      amount,
    );
  assert.deepEqual(
    fees(86, delivery, row("Wallet balance", "-₹25")),
    [2500, 0, 0, 0],
  );
  assert.deepEqual(fees(86, row("Delivery charge, coupon applied", "FREE")), [
    null,
    0,
    0,
    0,
  ]);
  assert.deepEqual(
    fees(86, row("Delivery charge", "FREE"), "<p>Coupon applied</p>"),
    UNREAD,
  );
});

test("constructed page: a minimum is known only when the page says a smaller order is refused", () => {
  const minimum = (html: string) => read(html).minimum;
  const known = { state: "known", paise: 19900 };
  const unclear = { state: "unclear", paise: 19900 };
  for (const [text, expected] of [
    ["Minimum order value ₹199. You can’t place this order yet.", known],
    ["Min. order of ₹199 required to checkout", known],
    ["Minimum order value ₹199", unclear],
    ["Minimum order ₹199 required to place a free delivery order", unclear],
    ["Add items worth ₹163", { state: "unknown" }],
  ] as const)
    assert.deepEqual(minimum(`<p>${text}</p>`), expected, text);
  // Two different amounts: for different kinds of order, perhaps.
  assert.deepEqual(
    minimum("<p>Minimum order ₹99</p><p>Minimum order ₹199</p>"),
    { state: "unknown" },
  );
});
