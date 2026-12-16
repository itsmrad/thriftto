import Image from "next/image";
import Link from "next/link";
import { Icon, Store } from "./icons";
import {
  comparablePacks,
  type Group,
  prices,
  rank,
  seen,
  snapshotExpiry,
  statuses,
  stores,
} from "./prices";
import { Add, Shortcut } from "./shopping";
import { Snapshot } from "./snapshot";
import { money, unitPrice } from "./units";

const categories = ["Milk", "Eggs", "Atta", "Rice", "Bread", "Oil", "Paneer"];
function Photo({ name, size }: { name: string; size: number }) {
  return (
    <Image
      src={`/products/${name.toLowerCase()}.png`}
      width={size}
      height={size}
      alt=""
      loading="eager"
    />
  );
}

function Home() {
  return (
    <>
      <section className="hero panel">
        <div>
          <h1>
            Same pack.
            <br />
            <em>Better price.</em>
          </h1>
          <p>
            Compare grocery prices across seven stores. Enter your PIN and pick
            an item to start.
          </p>
        </div>
        <div className="still">
          <Photo name="Bread" size={240} />
          <Photo name="Milk" size={240} />
          <Photo name="Eggs" size={225} />
        </div>
      </section>
      <section>
        <div className="line">
          <h2>Explore groceries</h2>
          <Link className="paste" href="/list">
            Paste a list <Icon name="arrow" />
          </Link>
        </div>
        <div className="categories">
          {categories.map((name) => (
            <Shortcut name={name} key={name}>
              <Photo name={name} size={112} />
            </Shortcut>
          ))}
        </div>
      </section>
    </>
  );
}

function CompareSizes({
  groups,
  pin,
  now,
}: {
  groups: Group[];
  pin: string;
  now: number;
}) {
  const sets = comparablePacks(groups, now);
  if (!sets.length) return null;
  return (
    <details className="panel sizes">
      <summary>Compare unit prices across pack sizes</summary>
      <p>
        PIN {pin} · Cheapest available offer for each size, ordered by unit
        price. Packs are still ranked separately below.
      </p>
      {sets.map((rows) => (
        <div key={rows[0]?.key}>
          <h3>
            {rows[0]?.group.label} · {rows[0]?.group.variant}
          </h3>
          {rows.map(({ group, rate, provider, lowest }) => (
            <div className="line entry" key={group.sku}>
              <div>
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
const date = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

function Product({
  group,
  pin,
  search,
  detail,
  now,
}: {
  group: Group;
  pin: string;
  search: string;
  detail: boolean;
  now: number;
}) {
  const { sku, label, variant, pack } = group;
  const { offers, lowest, savings } = rank(group, now);
  const image = categories.find((word) =>
    new RegExp(`\\b${word}\\b`, "i").test(label),
  );
  const name = `${label} · ${variant} · ${pack}`;
  const content = (
    <>
      <div className="photo">
        {image ? <Photo name={image} size={160} /> : <Icon name="bag" />}
      </div>
      <div>
        <span className="pack">{pack}</span>
        <h2>{label}</h2>
        <p>
          {variant} · PIN {pin}
        </p>
      </div>
    </>
  );
  return (
    <article className="panel">
      {detail ? (
        <div className="product">{content}</div>
      ) : (
        <Link
          className="product"
          href={`${search}&sku=${encodeURIComponent(sku)}`}
        >
          {content}
          <Icon name="arrow" />
        </Link>
      )}
      <div className="line offer-heading">
        <div>
          <strong className="amount">
            {lowest ? money(lowest) : "No current price"}
          </strong>
          {savings > 0 && (
            <p className="saving">
              Save {money(savings)} vs the highest{" "}
              {group.truncated ? "shown" : "price"}
            </p>
          )}
        </div>
        {lowest && offers[0] && (
          <Add
            key={pin}
            item={{
              sku,
              name,
              pin,
              observedAt: offers[0].observedAt,
              offer: `${stores[offers[0].provider]} · ${money(lowest)} · ${unitPrice(pack, lowest)?.text ?? "Unit price unknown"}`,
            }}
          />
        )}
      </div>
      <ol>
        {offers.map((offer) => {
          const {
            provider,
            storeId,
            pricePaise,
            available,
            fresh,
            observedAt,
            history,
          } = offer;
          const winner = fresh && available && lowest === pricePaise;
          return (
            <li
              className={winner ? "winner" : ""}
              key={JSON.stringify([provider, storeId])}
            >
              <div className="line">
                <Store id={provider} />
                <div className="grow">
                  <strong>{stores[provider]}</strong>
                  <p>
                    {!fresh
                      ? "Price may be old · "
                      : !available
                        ? "Out of stock · "
                        : ""}
                    <time dateTime={observedAt}>{seen(observedAt, now)}</time>
                    {" · "}
                    {pin}
                  </p>
                </div>
                <div className="price">
                  {winner && (
                    <span className="badge">
                      <Icon name="check" />
                      Cheapest
                    </span>
                  )}
                  <strong>{money(pricePaise)}</strong>
                </div>
              </div>
              <p className="rate">
                {unitPrice(pack, pricePaise)?.text ?? "Unit price unknown"}
              </p>
              {detail && (
                <details>
                  <summary>Price history (IST)</summary>
                  {history.map((point) => (
                    <div className="line history" key={point.observedAt}>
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
      {group.truncated && <p>Showing the top {offers.length} offers.</p>}
    </article>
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
      <section className="panel empty">
        <h1>{result}</h1>
      </section>
    );
  const search = `/?${new URLSearchParams({ pin, q: query })}`;
  const groups = sku
    ? result.groups.filter((g) => g.sku === sku)
    : result.groups;
  const empty = result.coverage.every((row) => row.status === "no_data");
  const now = Date.now();
  const expires = snapshotExpiry(result.groups);
  return (
    <Snapshot expires={expires} key={expires}>
      {sku ? (
        <Link className="back" href={search}>
          ← All results for “{query}”
        </Link>
      ) : (
        <div className="chips">
          <Link className="paste" href={`/list?pin=${pin}`}>
            Paste a list <Icon name="arrow" />
          </Link>
          {categories.map((name) => (
            <Shortcut key={name} name={name} />
          ))}
        </div>
      )}
      {!groups.length ? (
        <section className="panel empty">
          <Icon name="search" />
          <h1>
            {empty
              ? "No prices yet for this PIN"
              : sku
                ? "This pack is no longer in the results"
                : `No matches for “${query}”`}
          </h1>
          <p>
            {empty ? (
              <>
                Open thriftto on your phone and{" "}
                <a href="#app">connect your stores</a>.
              </>
            ) : (
              "Try a different name or leave out the pack size."
            )}
          </p>
        </section>
      ) : (
        <section>
          <h1>{sku ? "Pack details" : `Prices for “${query}”`}</h1>
          <p>
            PIN {pin} · Item prices only, before fees. Only in-stock prices seen
            within 15 minutes compete.
          </p>
          {!sku && <CompareSizes groups={groups} pin={pin} now={now} />}
          <div className={sku ? "detail" : "grid"}>
            {groups.map((group) => (
              <Product
                pin={pin}
                group={group}
                key={group.sku}
                detail={!!sku}
                search={search}
                now={now}
              />
            ))}
          </div>
          {result.truncated && !sku && (
            <p>
              Showing the first {groups.length} packs. Refine your search for
              more.
            </p>
          )}
        </section>
      )}
      <section>
        <h2>Store coverage</h2>
        <p>
          For “{query}” across all packs in {pin}
        </p>
        <ul className="coverage">
          {result.coverage.map(({ provider, status }) => (
            <li key={provider}>
              <Store id={provider} />
              <div>
                <strong>{stores[provider]}</strong>
                <p className={status}>{statuses[status]}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </Snapshot>
  );
}

export default async function Page({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const pin = typeof params.pin === "string" ? params.pin : "";
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const sku = typeof params.sku === "string" ? params.sku : "";
  return (
    <main id="content" className="wrap">
      {params.pin === undefined && params.q === undefined ? (
        <Home />
      ) : (
        <Results pin={pin} query={query} sku={sku} />
      )}
      <section className="panel app" id="app">
        <Icon name="phone" />
        <div>
          <h2>Get the app</h2>
          <p>
            For live prices, open thriftto on your phone, set your PIN and
            connect your stores. When you search, the app uses your own store
            sessions. Your sign-ins stay on your phone.
          </p>
          <p>
            The website can only show prices already recorded for your PIN. It
            can’t access your store sessions.
          </p>
        </div>
      </section>
    </main>
  );
}
