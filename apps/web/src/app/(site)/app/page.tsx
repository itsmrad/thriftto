import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "../pages.css";
import { Art, type Mode, modes, Shot } from "../pictures";

export const metadata: Metadata = {
  title: "The app",
  description:
    "What the thriftto app does today for groceries, and what is on its way for shopping, rides and food delivery.",
};

function Section({
  id,
  title,
  status,
  lead,
  points,
  children,
}: {
  id: Mode;
  title: string;
  status: "Works in the app" | "On its way";
  lead: string;
  points: string[];
  children: ReactNode;
}) {
  return (
    <section id={id} className={`mode ${id}`} aria-labelledby={`${id}-title`}>
      <div className="wrap">
        <div className="tx">
          <h2 id={`${id}-title`}>{title}</h2>
          <p className="tag">{status}</p>
          <p>{lead}</p>
          <ul>
            {points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
        {children}
      </div>
    </section>
  );
}

export default function App() {
  return (
    <main id="content" className="landing" tabIndex={-1}>
      <section className="apptop">
        <div className="wrap">
          <div>
            <h1>Stores side by side. Rides next.</h1>
            <p>
              thriftto is a phone app that opens stores on your own phone and
              puts their prices next to each other. You sign in and pay with the
              store, as you do today. Groceries work now. Shopping, rides and
              food delivery are on their way.
            </p>
            <ul className="soon">
              <li>iPhone: coming</li>
              <li>Android: coming</li>
            </ul>
            <nav className="actions chips" aria-label="On this page">
              {Object.entries(modes).map(([id, name]) => (
                <a key={id} href={`#${id}`}>
                  {name}
                </a>
              ))}
            </nav>
          </div>
          <Shot
            id="home"
            first
            note="A new design with sample data. Much of it isn’t built yet."
            alt="A design of the app’s home screen: prices you watch, and things to buy again"
          />
        </div>
      </section>

      <Section
        id="groceries"
        title="Groceries from seven stores"
        status="Works in the app"
        lead="Blinkit, Zepto, Instamart, BigBasket, JioMart, Flipkart Minutes and Amazon Now, searched for your delivery location."
        points={[
          "Compare packs by the price per kilo or litre",
          "Paste a list and see how much of it each store has",
          "Add items to the cart of the store you choose",
        ]}
      >
        <div className="shots">
          <Shot
            id="groceries"
            note="A new design with sample data. The app looks different today."
            alt="A design of the app’s groceries screen: rows of products with the lowest price found so far"
          />
        </div>
      </Section>

      <Section
        id="shopping"
        title="Shopping, with a memory"
        status="On its way"
        lead="It will compare one product on Amazon, Flipkart, Meesho and Myntra, and show the prices seen before."
        points={[
          "The exact product and size, kept apart from lookalikes",
          "Delivery date for your PIN",
          "An alert when a price you want is seen",
        ]}
      >
        <div className="shots">
          <Shot
            id="compare"
            note="A design with sample data. Not built yet."
            alt="A design of one product compared across stores"
          />
          <Shot
            id="history"
            note="A design with sample data. Not built yet."
            alt="A design of the same product’s price history, with gaps where nobody looked"
          />
        </div>
      </Section>

      <Section
        id="rides"
        title="Rides without three apps"
        status="On its way"
        lead="It will ask Uber, Ola and Rapido about the same trip at the same time."
        points={[
          "Bike, auto and cab fares side by side",
          "Sign in, book, follow and cancel on the company’s own page inside thriftto",
          "No need to install the ride apps",
        ]}
      >
        <div className="shots">
          <Shot
            id="rides"
            note="A design with sample data. Not built yet."
            alt="A design of the rides screen: a route on a map while three companies are being checked"
          />
        </div>
      </Section>

      <Section
        id="food"
        title="Food delivery"
        status="On its way"
        lead="For Swiggy, Zomato, Toing, Bistro and Swish."
        points={[
          "The same dish from the same restaurant, across apps",
          "Fees included wherever the app shows them",
          "Delivery time next to the price",
        ]}
      >
        <Art id="food" />
      </Section>

      <section className="sec wrap qa">
        <div className="hd">
          <h2>Good to know</h2>
        </div>
        <dl>
          <div>
            <dt>Do I need an account?</dt>
            <dd>No. There are no thriftto accounts.</dd>
          </div>
          <div>
            <dt>Does it buy things for me?</dt>
            <dd>No. You place the order and pay on the store’s own page.</dd>
          </div>
          <div>
            <dt>Does it see my passwords?</dt>
            <dd>
              You type them on the store’s own page. thriftto doesn’t save them
              or send them to itself.
            </dd>
          </div>
          <div>
            <dt>Are the prices I see shared?</dt>
            <dd>
              The release settings give the app no thriftto server, so a release
              build sends thriftto nothing.
            </dd>
            <dd>
              <Link className="more" href="/privacy">
                What a test version can send
              </Link>
            </dd>
          </div>
        </dl>
      </section>
    </main>
  );
}
