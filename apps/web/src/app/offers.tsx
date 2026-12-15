import type { Provider, SearchResult } from "@thriftto/comparison/demo";
import { useId, useState } from "react";
import { Icon } from "./icons";

export type Group = SearchResult["groups"][number];
type Offer = Group["offers"][number];

const stores: Record<Provider, [string, string]> = {
  blinkit: ["Blinkit", "b"],
  zepto: ["Zepto", "Z"],
  instamart: ["Instamart", "i"],
  bigbasket: ["BigBasket", "bb"],
  "amazon-now": ["Amazon Now", "a"],
  "flipkart-minutes": ["Flipkart Minutes", "F"],
};

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const date = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function OfferRow({ offer, rank }: { offer: Offer; rank: number }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const [name, mark] = stores[offer.provider];
  const status = !offer.fresh
    ? "Older data"
    : offer.available
      ? "In stock"
      : "Out of stock";
  return (
    <li className={open ? "expanded" : ""}>
      <button
        type="button"
        className="offer"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="rank">
          {offer.available && offer.fresh ? rank : "–"}
        </span>
        <span aria-hidden="true" className={`monogram ${offer.provider}`}>
          {mark}
        </span>
        <span className="store">{name}</span>
        <span
          className={`stock ${offer.available && offer.fresh ? "available" : ""}`}
        >
          {status}
        </span>
        <span className={`price ${offer.lowest ? "lowest" : ""}`}>
          {offer.available && offer.fresh
            ? rupees.format(offer.pricePaise / 100)
            : "—"}
          {offer.lowest && <small>Lowest</small>}
        </span>
        <Icon name="down" />
      </button>
      <section
        className="history"
        hidden={!open}
        id={id}
        aria-label={`${name} history`}
      >
        <h3>
          <Icon name="clock" /> Observed history <span>IST</span>
        </h3>
        {!offer.history.length && <p>No observed history yet</p>}
        {offer.history.map((item) => (
          <div key={item.observedAt}>
            <time dateTime={item.observedAt}>
              {date.format(new Date(item.observedAt))}
            </time>
            <span>{item.available ? "In stock" : "Out of stock"}</span>
            <strong>{rupees.format(item.pricePaise / 100)}</strong>
          </div>
        ))}
      </section>
    </li>
  );
}

export function Offers({ group }: { group: Group }) {
  const first = group.offers[0];
  const sameTime =
    first && group.offers.every((o) => o.observedAt === first.observedAt);
  return (
    <section className="offers" aria-labelledby="results">
      <h2 id="results">Available nearby</h2>
      <p>Lowest in-stock price first · Fees unknown</p>
      <ol>
        {group.offers.map((offer, i) => (
          <OfferRow
            key={`${offer.provider}:${offer.storeId}`}
            offer={offer}
            rank={i + 1}
          />
        ))}
      </ol>
      {group.truncated && (
        <p>Showing the first {group.offers.length} stores.</p>
      )}
      <p className="note">
        <Icon name="clock" />
        {sameTime
          ? `Observed ${date.format(new Date(first.observedAt))} IST`
          : "See each store for observation times"}
      </p>
    </section>
  );
}
