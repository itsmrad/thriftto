import type { Metadata } from "next";
import Link from "next/link";
import "./pages.css";
import { HistoryDrawing } from "./history-drawing";
import { Art, type Mode, modes, Shot } from "./pictures";

export const metadata: Metadata = {
  title: { absolute: "thriftto: compare before you buy, order or ride" },
  description:
    "thriftto is a phone app that compares grocery prices across delivery stores in India. Shopping, rides and food delivery are on their way.",
};

const rows: Record<
  Mode,
  { count: string; where: string; site: string; app: string }
> = {
  groceries: {
    count: "7 stores",
    where:
      "Blinkit, Zepto, Instamart, BigBasket, JioMart, Flipkart Minutes and Amazon Now.",
    site: "No grocery prices yet. Totals come once people near your PIN share prices.",
    app: "Works today. It searches the stores for your delivery location and adds items to the cart of the store you choose.",
  },
  food: {
    count: "On its way",
    where: "Swiggy, Zomato, Toing, Bistro and Swish.",
    site: "No dish prices. They change by address and by the hour.",
    app: "On its way: the same dish across apps, with fees and delivery time.",
  },
  shopping: {
    count: "On its way",
    where: "Amazon, Flipkart, Meesho and Myntra.",
    site: "No prices yet. Price history comes once people share the prices they see.",
    app: "On its way: each store’s price, delivery dates and price alerts.",
  },
  rides: {
    count: "On its way",
    where: "Uber, Ola and Rapido.",
    site: "No fares. They change from one minute to the next.",
    app: "On its way: fares for one trip side by side. You’ll sign in and book on the company’s own page inside thriftto.",
  },
};
const ids = Object.keys(modes) as Mode[];

export default function Home() {
  return (
    <main id="content" className="landing" tabIndex={-1}>
      <section className="open">
        <div className="wrap">
          <h1>Compare before you buy, order or ride.</h1>
          <div>
            <p className="lead">
              thriftto is a phone app that puts stores side by side. Groceries
              work today. Shopping, rides and food delivery are on their way.
              The app isn’t in the App Store or Google Play yet.
            </p>
            <p className="actions">
              <Link className="btn" href="/app">
                See the app
              </Link>
              <a className="btn quiet" href="#how">
                How to read a price
              </a>
            </p>
          </div>
        </div>
        <nav className="band" aria-label="What thriftto compares">
          {ids.map((id) => (
            <Link key={id} className={id} href={`/app#${id}`}>
              <span>
                <b>{modes[id]}</b>
                <small>{rows[id].count}</small>
              </span>
              <Art id={id} />
            </Link>
          ))}
        </nav>
      </section>

      <section className="sec wrap">
        <div className="get">
          <div>
            <h2>The app checks the price</h2>
            <p>
              This website can’t check a price. The app opens grocery stores on
              your own phone and reads what they show for your area.
            </p>
            <ul className="soon">
              <li>iPhone: coming</li>
              <li>Android: coming</li>
            </ul>
            <Link className="btn" href="/app">
              See the app
            </Link>
          </div>
          <Shot
            id="rides"
            note="A design with sample data. Rides are on their way."
            alt="A design of the app’s rides screen: a route on a map, with bike, auto and cab being checked"
          />
        </div>
      </section>

      <section id="how" className="sec wrap">
        <div className="hd">
          <h2>No prices have been shared yet</h2>
          <p className="lead">
            This website will fill up when people using the app choose to share
            the prices they see. Each price will show how old it is, and we
            won’t fill in the days nobody looked. This is how a price history
            will look.
          </p>
        </div>
        <div className="how">
          <HistoryDrawing />
          <dl>
            <div>
              <dt>
                <i className="key" />
                Confirmed
              </dt>
              <dd>At least two phones saw the same price within a day.</dd>
            </div>
            <div>
              <dt>
                <i className="key once" />
                Seen once
              </dt>
              <dd>
                Only one phone saw it. It will be shown, but never counted as
                the lowest.
              </dd>
            </div>
            <div>
              <dt>
                <i className="key gap" />
                Not seen
              </dt>
              <dd>
                Nobody looked for more than 48 hours. The line stops instead of
                guessing.
              </dd>
            </div>
            <div>
              <dt>
                <i className="key low" />
                Lowest seen
              </dt>
              <dd>
                Shown only after 14 days of tracking, with confirmed prices on
                at least 8 of them.
              </dd>
            </div>
          </dl>
        </div>
        <Link className="more" href="/help#how">
          How to read a price in the app
        </Link>
      </section>

      <section className="sec wrap">
        <div className="hd">
          <h2>What you can compare</h2>
        </div>
        <ul className="modes">
          {ids.map((id) => (
            <li key={id} className={id}>
              <div className="tile">
                <Art id={id} />
              </div>
              <div className="name">
                <h3>
                  <Link href={`/app#${id}`}>{modes[id]}</Link>
                </h3>
                <p>{rows[id].where}</p>
              </div>
              <div>
                <h4>On this website</h4>
                <p>{rows[id].site}</p>
              </div>
              <div>
                <h4>In the app</h4>
                <p>{rows[id].app}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
