import type { Metadata } from "next";
import Link from "next/link";
import "./pages.css";
import { HistoryDrawing } from "./history-drawing";
import { type Mode, modes } from "./modes";
import { Art, Shot } from "./pictures";

export const metadata: Metadata = {
  title: { absolute: "thriftto: compare before you buy, order or ride" },
  description:
    "thriftto is a phone app for comparing grocery prices across delivery stores in India. Groceries are still being tested; shopping, rides and food delivery are on their way.",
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
              are in the app, still being tested. Shopping, rides and food
              delivery are on their way. The app isn’t in the App Store or
              Google Play yet.
            </p>
            <p className="actions">
              <Link className="btn" href="/app">
                See the app
              </Link>
              <Link className="btn quiet" href="#how">
                How to read a price
              </Link>
            </p>
          </div>
        </div>
        <nav className="band" aria-label="What thriftto compares">
          {ids.map((id) => (
            <Link key={id} className={id} href={`/app#${id}`}>
              <span>
                <b>{modes[id].name}</b>
                <small>{modes[id].count}</small>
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
            id="groceries"
            note="A new design with sample data. The app looks different today."
            alt="A design of the app’s groceries screen: rows of products with the lowest price found so far"
          />
        </div>
      </section>

      <section id="how" className="sec wrap">
        <div className="hd">
          <h2>No prices here yet</h2>
          <p className="lead">
            The plan is for people using the app to choose to share the prices
            they see. Sharing isn’t built yet, so searching in the app sends no
            prices here. Each price would show how old it is, and days nobody
            looked would stay empty. This is how a price history is meant to
            look.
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
          <h2>What thriftto compares, and what’s coming</h2>
        </div>
        <ul className="modes">
          {ids.map((id) => (
            <li key={id} className={id}>
              <div className="tile">
                <Art id={id} />
              </div>
              <div className="name">
                <h3>
                  <Link href={`/app#${id}`}>{modes[id].name}</Link>
                </h3>
                <p className="full">{modes[id].where}</p>
                <p className="short">{modes[id].short}</p>
                <p className="status">{modes[id].status}</p>
              </div>
              <div className="pair">
                <h4>On this website</h4>
                <p>{modes[id].site}</p>
              </div>
              <div className="pair">
                <h4>In the app</h4>
                <p>{modes[id].app}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="sources" aria-labelledby="sources-title">
        <div className="wrap">
          <h2 id="sources-title">Where prices come from</h2>
          <p>The app reads prices on the stores’ own pages, on your phone.</p>
          <p>
            We don’t read or keep your store passwords, one-time codes or card
            details.
          </p>
          <p>thriftto doesn’t sell anything.</p>
        </div>
      </section>
    </main>
  );
}
