import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import {
  comparablePacks,
  type Group,
  prices,
  rank,
  seen,
  snapshotExpiry,
  statuses,
  stores,
  unavailable,
} from "../../prices";
import type { Provider } from "../../stores";
import { money, unitPrice } from "../../units";
import { Icon, Store } from "../icons";
import { AddChoice, type Choice, Shortcut } from "../shopping";
import { Retry, Snapshot } from "../snapshot";
import { Checking } from "./loading";

const categories = [
  { name: "Milk", query: "milk", image: "milk" },
  { name: "Eggs", query: "eggs", image: "eggs" },
  { name: "Atta", query: "atta", image: "atta" },
  { name: "Rice", query: "rice", image: "rice" },
  { name: "Bread", query: "bread", image: "bread" },
  { name: "Oil", query: "cooking oil", image: "oil" },
  { name: "Paneer", query: "paneer", image: "paneer" },
];

function photoFor(label: string) {
  return categories.find(({ name }) =>
    new RegExp(`\\b${name}\\b`, "i").test(label),
  )?.image;
}

function Photo({ label, sizes }: { label: string; sizes: string }) {
  const image = photoFor(label);
  return image ? (
    <Image src={`/products/${image}.png`} alt="" fill sizes={sizes} />
  ) : (
    <Icon name="bag" size={32} />
  );
}

const providers = Object.keys(stores) as Provider[];

function Home() {
  return (
    <>
      <section className="intro">
        <h1>Compare grocery prices across seven delivery apps</h1>
        <p>
          Search once and see the same pack on Blinkit, Zepto, Instamart,
          BigBasket, Amazon Now, Flipkart Minutes and JioMart for your PIN.
        </p>
        <div className="marks" aria-hidden="true">
          {providers.map((id) => (
            <Store id={id} key={id} />
          ))}
        </div>
      </section>
      <section className="band">
        <h2>Shop by category</h2>
        <div className="categories">
          {categories.map(({ name, query, image }) => (
            <Shortcut name={name} query={query} key={name}>
              <span className="category-photo">
                <Image
                  src={`/products/${image}.png`}
                  alt=""
                  fill
                  sizes="(min-width: 900px) 140px, 25vw"
                  priority
                />
              </span>
            </Shortcut>
          ))}
          <Shortcut name="More">
            <span className="category-photo">
              <Icon name="search" size={28} />
            </span>
          </Shortcut>
        </div>
      </section>
      <section className="band how">
        <h2>Where live prices come from</h2>
        <ol className="steps">
          <li>
            <strong>Connect your stores in the app</strong>
            <p>
              The thriftto app opens each store with your own sign-in and
              delivery address. Your sign-ins stay on your phone.
            </p>
          </li>
          <li>
            <strong>Search for your PIN</strong>
            <p>
              The app reads each store’s price for the same pack and shows the
              lowest one first.
            </p>
          </li>
          <li>
            <strong>See recorded prices here</strong>
            <p>
              This website shows prices already recorded for your PIN. It can’t
              open store pages itself. Your PIN and search appear in the URL and
              may be saved in browser history.
            </p>
          </li>
        </ol>
      </section>
      <section className="band">
        <Link className="row-link" href="/list">
          <Icon name="list" />
          <span className="grow">
            <strong>Paste a shopping list</strong>
            <span className="sub">
              Check up to 12 items and see a basket total per store.
            </span>
          </span>
          <Icon name="next" />
        </Link>
      </section>
    </>
  );
}

function choicesFor(group: Group, now: number): Choice[] {
  const { offers } = rank(group, now);
  return offers.map((offer) => ({
    provider: offer.provider,
    store: stores[offer.provider],
    price: money(offer.pricePaise),
    unit: unitPrice(group.pack, offer.pricePaise)?.text ?? "Unit price unknown",
    observedAt: offer.observedAt,
    note: !offer.available
      ? "Out of stock"
      : !offer.fresh
        ? "Price may be old"
        : "",
  }));
}

function Card({
  group,
  pin,
  href,
  now,
}: {
  group: Group;
  pin: string;
  href: string;
  now: number;
}) {
  const { sku, label, variant, pack } = group;
  const { offers, lowest } = rank(group, now);
  const best = lowest ? offers[0] : undefined;
  const name = `${label} · ${variant}`;
  return (
    <article className="card">
      <div className="tile">
        <Link className="photo" href={href} aria-label={`${name}, ${pack}`}>
          <Photo
            label={label}
            sizes="(min-width: 1280px) 200px, (min-width: 900px) 22vw, 45vw"
          />
        </Link>
        <div className="pack">{pack}</div>
        <AddChoice
          sku={sku}
          pin={pin}
          name={name}
          pack={pack}
          choices={choicesFor(group, now)}
        />
      </div>
      <p className="price">
        {lowest ? money(lowest) : <span className="muted">No fresh price</span>}
      </p>
      <Link className="name" href={href}>
        {label}
        {variant && variant !== label ? ` ${variant}` : ""}
      </Link>
      <p className="unit">
        {lowest ? (unitPrice(pack, lowest)?.text ?? "") : ""}
      </p>
      <p className="where">
        {best ? (
          <>
            <Store id={best.provider} size="s" />
            {stores[best.provider]}
          </>
        ) : (
          `${offers.length} store${offers.length === 1 ? "" : "s"} checked`
        )}
      </p>
    </article>
  );
}

const date = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

function Detail({
  group,
  pin,
  back,
  query,
  now,
}: {
  group: Group;
  pin: string;
  back: string;
  query: string;
  now: number;
}) {
  const { sku, label, variant, pack } = group;
  const { offers, lowest, savings } = rank(group, now);
  const best = lowest ? offers[0] : undefined;
  const name = `${label} · ${variant}`;
  return (
    <article className="detail">
      <Link className="back" href={back}>
        <Icon name="back" size={18} />
        Results for “{query}”
      </Link>
      <div className="detail-grid">
        <div className="detail-photo">
          <Photo label={label} sizes="(min-width: 900px) 480px, 90vw" />
        </div>
        <div className="detail-info">
          <h1>{label}</h1>
          <p className="muted">
            {variant} · {pack}
          </p>
          <p className="big-price">
            {lowest ? money(lowest) : "No fresh price"}
          </p>
          <p className="muted">
            {best
              ? `${unitPrice(pack, best.pricePaise)?.text ?? "Unit price unknown"} · Lowest at ${stores[best.provider]} · ${seen(best.observedAt, now)}`
              : "No in-stock price from the last 15 minutes."}
          </p>
          {savings > 0 && (
            <p className="save">
              Save {money(savings)} vs the highest{" "}
              {group.truncated ? "shown" : "price"}
            </p>
          )}
          <h2>Prices at each store</h2>
          <ol className="offers">
            {offers.map((offer) => {
              const { provider, storeId, pricePaise, available, fresh } = offer;
              const winner = fresh && available && lowest === pricePaise;
              return (
                <li key={JSON.stringify([provider, storeId])}>
                  <div className="offer">
                    <Store id={provider} />
                    <div className="grow">
                      <strong>{stores[provider]}</strong>
                      <p>
                        {!available
                          ? "Out of stock · "
                          : !fresh
                            ? "Price may be old · "
                            : "In stock · "}
                        <time dateTime={offer.observedAt}>
                          {seen(offer.observedAt, now)}
                        </time>
                      </p>
                    </div>
                    <div className="end">
                      <strong>{money(pricePaise)}</strong>
                      {winner ? (
                        <span className="lowest">Lowest</span>
                      ) : lowest && available && fresh ? (
                        <span>+{money(pricePaise - lowest)}</span>
                      ) : null}
                    </div>
                  </div>
                  {offer.history.length > 0 && (
                    <details>
                      <summary>Price history (IST)</summary>
                      {offer.history.map((point) => (
                        <div className="history" key={point.observedAt}>
                          <time dateTime={point.observedAt}>
                            {date.format(new Date(point.observedAt))}
                          </time>
                          <span>
                            {point.available
                              ? money(point.pricePaise)
                              : "Out of stock"}
                          </span>
                        </div>
                      ))}
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
          {group.truncated && (
            <p className="muted">Showing the top {offers.length} offers.</p>
          )}
        </div>
      </div>
      <div className="buy-bar">
        <div className="grow">
          <strong>{lowest ? money(lowest) : "No fresh price"}</strong>
          <span>
            {pack}
            {best ? ` · ${stores[best.provider]}` : ""}
          </span>
        </div>
        <AddChoice
          wide
          sku={sku}
          pin={pin}
          name={name}
          pack={pack}
          choices={choicesFor(group, now)}
        />
      </div>
    </article>
  );
}

function CompareSizes({ groups, now }: { groups: Group[]; now: number }) {
  const sets = comparablePacks(groups, now);
  if (!sets.length) return null;
  return (
    <details className="sizes">
      <summary>Compare unit prices across pack sizes</summary>
      {sets.map((rows) => (
        <div key={rows[0]?.key}>
          <h3>
            {rows[0]?.group.label} · {rows[0]?.group.variant}
          </h3>
          {rows.map(({ group, rate, provider, lowest }) => (
            <div className="row" key={group.sku}>
              <div className="grow">
                <strong>{group.pack}</strong>
                <p>
                  {stores[provider]} · {money(lowest)} per pack
                </p>
              </div>
              <strong>{rate.text}</strong>
            </div>
          ))}
        </div>
      ))}
    </details>
  );
}

async function Results({
  pin,
  query,
  sku,
}: {
  pin: string;
  query: string;
  sku: string;
}) {
  const result = await prices(pin, query);
  if (typeof result === "string")
    return (
      <section className="empty">
        <Icon name="search" size={28} />
        <h1>{result}</h1>
        {result === unavailable && <Retry />}
      </section>
    );
  const search = `/search?${new URLSearchParams({ pin, q: query })}`;
  const now = Date.now();
  const expires = snapshotExpiry(result.groups);
  const empty = result.coverage.every((row) => row.status === "no_data");
  const chosen = sku ? result.groups.find((g) => g.sku === sku) : undefined;
  if (sku)
    return (
      <Snapshot expires={expires} key={expires}>
        {chosen ? (
          <Detail
            group={chosen}
            pin={pin}
            back={search}
            query={query}
            now={now}
          />
        ) : (
          <section className="empty">
            <h1>This pack is no longer in the results</h1>
            <Link className="primary" href={search}>
              Back to results
            </Link>
          </section>
        )}
      </Snapshot>
    );
  return (
    <Snapshot expires={expires} key={expires}>
      {!result.groups.length ? (
        <section className="empty">
          <Icon name="search" size={28} />
          <h1>
            {empty ? "No prices yet for this PIN" : `No matches for “${query}”`}
          </h1>
          <p>
            {empty ? (
              <>
                Prices appear here after someone searches this PIN in the
                thriftto app. <a href="#app">Get the app</a> to connect your
                stores.
              </>
            ) : (
              "Try a different name or leave out the pack size."
            )}
          </p>
        </section>
      ) : (
        <section>
          <div className="results-head">
            <h1>“{query}”</h1>
            <p className="muted">
              {result.groups.length} pack
              {result.groups.length === 1 ? "" : "s"} · PIN {pin} · Item prices
              before fees. Only in-stock prices from the last 15 minutes
              compete.
            </p>
          </div>
          <CompareSizes groups={result.groups} now={now} />
          <div className="grid">
            {result.groups.map((group) => (
              <Card
                key={group.sku}
                group={group}
                pin={pin}
                now={now}
                href={`${search}&sku=${encodeURIComponent(group.sku)}`}
              />
            ))}
          </div>
          {result.truncated && (
            <p className="muted">
              Showing the first {result.groups.length} packs. Refine your search
              for more.
            </p>
          )}
        </section>
      )}
      <section className="band">
        <h2>Store coverage</h2>
        <p className="muted">
          For “{query}” across all packs in {pin}
        </p>
        <ul className="coverage">
          {result.coverage.map(({ provider, status }) => (
            <li key={provider}>
              <Store id={provider} size="s" />
              <span className="grow">{stores[provider]}</span>
              <span className={status}>{statuses[status]}</span>
            </li>
          ))}
        </ul>
      </section>
    </Snapshot>
  );
}

export default async function Page({ searchParams }: PageProps<"/search">) {
  const params = await searchParams;
  const pin = typeof params.pin === "string" ? params.pin : "";
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const sku = typeof params.sku === "string" ? params.sku : "";
  return (
    <main id="content" className="wrap">
      {/* A new key for every request: the last search's prices never stay up. */}
      {params.pin === undefined && params.q === undefined ? (
        <Home />
      ) : (
        <Suspense key={Date.now()} fallback={<Checking />}>
          <Results pin={pin} query={query} sku={sku} />
        </Suspense>
      )}
      <section className="band app" id="app">
        <Icon name="phone" size={24} />
        <div>
          <h2>Get live prices in the app</h2>
          <p>
            Open thriftto on your phone, set your PIN and connect your stores.
            When you search, the app checks each store with your own sign-in.
            Your sign-ins stay on your phone.
          </p>
        </div>
      </section>
    </main>
  );
}
