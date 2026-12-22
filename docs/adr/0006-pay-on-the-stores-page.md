# 0006 Pay only on the store's own page

**State:** in use.

**Problem.** The app fills carts in several stores. Somebody has to place and pay for the orders.

**Choice.** The app adds items, one at a time, and only if the price still matches. Then it opens the store's own page, where the user checks the total and pays. thriftto never presses an order or payment button. On a checkout page it runs no script, except one that opens the cart drawer on Blinkit and Amazon Now ([`cart.ts`](../../apps/mobile/cart.ts)).

**Turned down**

- *One payment in thriftto for all stores.* We would hold money and card data, and be answerable for orders we can't see.
- *Pressing "Pay" for the user.* One misread page would cost real money.

**Cost.** A basket split over three stores means three checkouts. We never see whether an order was placed, and the final amount is known only on the store's page.

**We would change it if** a store offered an official way to order for a user, with its own confirmation step.
