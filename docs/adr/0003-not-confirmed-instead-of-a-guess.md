# 0003 Say "not confirmed" instead of guessing

**State:** in use.

**Problem.** Store pages are unclear at times: two prices without a label, no pack size, no delivery time, a cart that doesn't show what was added. A wrong price looks exactly like a right one.

**Choice.** When something can't be read for certain, we say so and leave it out.

- A reader returns a named reason (`priceAmbiguous`, `packUnknown`, `quickServiceUnknown`) and no offer ([`common.ts`](../../packages/capture/src/parsers/common.ts)).
- Only an in-stock price seen in the last 30 minutes can be the lowest ([`grid.ts`](../../apps/mobile/grid.ts)).
- A price from a store whose delivery area we couldn't confirm stays visible, marked "Location not confirmed". It never counts as the lowest, in savings or in a suggested basket, unless the user confirms that the place the store shows is their area. It is then marked "You confirmed this area" (at Zepto, where the store's own map can give that yes: "Zepto’s map confirmed this area"), and counts until we read another place there or can't read it. A cart total that includes one says so ([`shopping.ts`](../../apps/mobile/shopping.ts)). If the store's page clearly showed another place, its prices are left out of the results and every total; what is already in the cart stays there, with the reason. One exception, not switched on yet: after a trip to Shop, a search that Amazon Now hadn't answered leaves it out until its place is confirmed, and a new search leaves it out while its place is being read. A complete answer from before the trip stays, marked. [0011](0011-tabs-as-plain-views.md) names the cases in which it is asked at once after all.
- After the app is opened, each store's place is read once more. If it was confirmed before and nothing speaks against it since, the store's prices already show meanwhile, marked "Checking your area…". They count nowhere, nothing can be added at them, and a product with a price that counts (in stock, seen in the last 30 minutes, place confirmed) shows no marked one. If the store's page surely shows another place now, they go. If the place isn't proven or the look gets no answer, they are marked "Location not confirmed", as before ([`App.tsx`](../../apps/mobile/App.tsx)).
- A comparison names the stores that are missing from it. Some cases where a store answers late are still being fixed.
- If the store's cart doesn't show the new quantity, the line says "Quantity not confirmed" and is never added again by itself ([`Cart.tsx`](../../apps/mobile/Cart.tsx)).
- Every store's fees are "not known". They came from a price guide, and the real carts of Blinkit and Zepto contradicted it. No total to pay and no saving is shown. The cart suggests one store only if the whole cart's items cost less there, and says that delivery and fees are not included.

**Turned down**

- _Showing the best guess with a small warning._ People act on the number, not on the warning.
- _Retrying until it works._ A second tap on "Add" can order twice, and repeated page loads get a phone refused.

**Cost.** Fewer prices. Sometimes a store that has the product shows nothing, and the user has to open its page.

**We would change it if** we could measure how often one kind of guess is right, for one store, on saved pages. Then that case becomes a rule with a test, no longer a guess.
