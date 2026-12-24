import type { Metadata } from "next";
import { instamart } from "../modes";
import { ReportLink } from "../report";

export const metadata: Metadata = {
  title: "Help",
  description:
    "What is in the thriftto app and what is on its way, how to read a price, and where to report a problem.",
};

export default function Help() {
  return (
    <main id="content" className="wrap" tabIndex={-1}>
      <h1>Help</h1>
      <p className="lead">
        thriftto is a phone app for checking prices before you buy. Groceries
        are in the app, still being tested. Shopping, rides and food delivery
        are on their way. The app isn’t in the App Store or Google Play yet.
      </p>

      <section>
        <h2>What is in the app and what is coming</h2>
        <ul className="rows">
          <li>
            <h3>Groceries</h3>
            <p className="tag">In the app, still being tested</p>
            <p>
              Search Blinkit, Zepto, Instamart, BigBasket, Amazon Now, Flipkart
              Minutes and JioMart for your delivery location, from your own
              phone. {instamart} Where a store needs you to sign in, you do it
              on the store’s own page.
            </p>
            <p>
              Paste a shopping list, see what each store has, and add items to a
              store’s cart. Check the cart before you pay. You pay the store,
              not thriftto.
            </p>
          </li>
          <li>
            <h3>Shopping</h3>
            <p className="tag">On its way</p>
            <p>
              Comparing the same product on online shops such as Amazon and
              Flipkart.
            </p>
          </li>
          <li>
            <h3>Rides</h3>
            <p className="tag">On its way</p>
            <p>
              Seeing fares for one trip side by side. Signing in and booking
              will happen on the ride company’s own page inside thriftto.
            </p>
          </li>
          <li>
            <h3>Food delivery</h3>
            <p className="tag">On its way</p>
            <p>Comparing a dish across delivery services.</p>
          </li>
        </ul>
      </section>

      <section id="how">
        <h2>How to read a price</h2>
        <ul className="rows">
          <li>
            <h3>When it was seen</h3>
            <p>
              A price is what a store showed at one moment. Open a product in
              the app to see how long ago that was, such as “Seen 5 min ago”.
              After 30 minutes it is marked “Stale”. Prices change, so check the
              store’s page before you pay.
            </p>
          </li>
          <li>
            <h3>How many items a total covers</h3>
            <p>
              Not every store has every item. For a pasted list, the app shows
              how much of it each store has, such as “7 of 8 items”. A total
              appears only for a store that has the whole list. It adds item
              prices only: delivery and other fees are not included, and the
              store sets the final price.
            </p>
          </li>
          <li>
            <h3>“Seen once”</h3>
            <p>
              These pages don’t show prices. When they show prices that people
              have shared, “seen once” will mean that only one phone reported
              that price.
            </p>
          </li>
        </ul>
      </section>

      <section>
        <h2>What these pages can’t do</h2>
        <ul className="bullets">
          <li>Look up or check a price. Use the app for that.</li>
          <li>Sign in to a store, add to a cart, order or book.</li>
          <li>Keep an account or send you alerts.</li>
        </ul>
      </section>

      <section>
        <h2>Report a problem</h2>
        <p>
          thriftto’s code is public. Say what went wrong, with which store and
          which phone, in a new issue on GitHub (you need a free account).
          Issues are public: leave out your address, phone number, order details
          and screenshots that show them.
        </p>
        <ReportLink />
      </section>
    </main>
  );
}
