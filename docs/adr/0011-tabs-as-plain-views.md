# 0011 Tabs from React Navigation, as plain views

**State:** built, and shown with two tabs: Grocery, and a Rides tab that only says ride compare is coming (`RIDES_SOON` in [`rides/switch.ts`](../../apps/mobile/rides/switch.ts)). Shop and the real ride screen stay off. With `RIDES_SOON` off too, the app is Grocery alone, without a bar.

**Problem.** Grocery, Shop and Rides sit side by side, and a search has to go on while the user looks at another tab. Its store pages must stay loaded and readable there.

**Choice.** The bar comes from [React Navigation](https://reactnavigation.org) (`@react-navigation/bottom-tabs`, MIT). It handles the focus, Android's Back and the screen reader. [`shell/Tabs.tsx`](../../apps/mobile/shell/Tabs.tsx) calls `enableScreens(false)`, so each tab is a plain view and the one in front covers the others. All tabs are mounted from the start.

**Why no native screens.** `react-native-screens` gives a tab behind another one `display: "none"`. An iPhone then ends that tab's pages, and Android gives them no size, so nothing on them can be read. With `enableScreens(false)` the options `detachInactiveScreens` and `freezeOnBlur` do nothing, so we don't set them.

**A store that shares its site with a shop.** Amazon Now takes its place from Amazon, and the user can change that place in Shop. After Amazon was opened there, each trip to Shop puts Amazon Now's place in doubt; a trip to Rides doesn't. A search it hadn't answered is ended, its place is read once, and only a confirmed place is searched once more. While its place is being read a new search leaves it out too, which is the one exception to showing its prices as "Location not confirmed" ([0003](0003-not-confirmed-instead-of-a-guess.md)). A complete answer from a confirmed place stays, marked "Location not confirmed" until the place is read. If the place isn't confirmed, a search that left Amazon Now out says so in its row; if its page showed another place, the row says that. The next trip then has its place read again, and once it is confirmed the words on screen are searched there once more. An Amazon Now that wants a sign-in, a check or an address keeps saying so through every trip.

In these cases Amazon Now is asked in doubt all the same, and its price is marked:

- A new search after the reading ended without confirming the place.
- A new search after Amazon Now had asked for a sign-in. Its place is read after that search.
- A pasted list.
- A refresh of the prices in the cart.

A trip changes nothing for an Amazon Now whose place wasn't confirmed before it, as long as that place isn't being read and its page didn't show another place.

**Keyboard focus on Android.** The library keeps touches and screen readers out of a hidden tab, but not the Tab key, the arrows and Enter, and React Native has no property for that. So on Android each tab lies in a small view of our own ([`modules/tab-focus`](../../apps/mobile/modules/tab-focus)). While its tab is hidden nothing in it takes the focus, and its pages stay in the window. When the tab comes back, a keyboard user is put where they were. Not proven on a phone yet.

**Turned down**

- _Native tabs or native screens._ They end or hide the pages, see above.
- _`focusable={false}` on every button of a hidden tab._ On Android it only takes away the Enter, the button is still reached. The stores' pages have no such property at all.
- _Our own bar._ Focus, Back and screen readers would be ours to get right on both systems.

**Cost.** `enableScreens(false)` holds for the whole app: a native stack added later needs another way to keep the tabs' pages. All tabs' pages use memory at once, which isn't measured yet on a cheap Android phone. The libraries add about 0.4 MB to the app.

**We would change it if** the screen library could keep a hidden tab's pages running and sized, or the memory proved too much.
