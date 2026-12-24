# 0007 Rides stay inside our app

**State:** the first screen is built and [switched off](../../apps/mobile/rides/switch.ts): [Rapido's fares for one trip](../../apps/mobile/rides/Rides.tsx), without booking. The rest is decided, not built. The [page limiter](../../apps/mobile/engine/limiter.ts) and a [made-up ride company for tests](../../scripts/mocks/ride.mjs) exist.

**Problem.** Fares for one trip differ between Rapido, Ola and Uber, and change by the minute. Copying the trip into three apps takes longer than the ride is worth.

**Choice.** The user will type a trip once. Each company's own page will open inside thriftto, where the user signs in. The first version will show the fares we can read and leave the Book button to the user.

A later version will ask several companies at once. When one finds a driver, one tap, "Keep this ride and stop the others", keeps that ride and cancels the rest. thriftto never cancels by itself. Its rules are fixed before any code:

- Two taps from the user before any request, and at most one open request per company.
- The app saves "sending" before it presses. If it stops there, the state is unknown, and it never sends again by itself.
- A cancel counts only when the company's page shows it.
- Fares and driver details are not kept and not sent to our server.
- A company is switched on only after a live check of booking and cancelling with it.

**Turned down**

- _Sending the user to each company's app._ It loses the comparison, and we couldn't see whether a request is still open.
- _Booking from our server._ It would need users' sign-ins, see [0001](0001-read-stores-on-the-phone.md).

**Cost.** Asking several companies can cause cancellation fees, and two drivers may accept at the same moment. The app has to say that before the first tap. A company whose sign-in doesn't work inside a web view can't be offered.

**We would change it if** a company offered a booking service for other apps, or the live checks showed that cancelling isn't dependable. Then the app stops at comparing fares.
