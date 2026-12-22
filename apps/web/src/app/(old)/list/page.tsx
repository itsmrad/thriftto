"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { stores } from "../../stores";
import { money, unitPrice } from "../../units";
import { Store } from "../icons";
import { useListPin } from "../shopping";
import { checkItems } from "./actions";
import {
  basket,
  type Line,
  lengthError,
  listLimit,
  type Match,
  parseLines,
  type Selection,
} from "./basket";

export default function ListPage() {
  const params = useSearchParams();
  const active = useListPin();
  const [pin, setPin] = useState(active ?? params.get("pin") ?? "");
  const [text, setText] = useState("");
  const [matches, setMatches] = useState<Match[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [parsed, setParsed] = useState<Line[] | string>([]);
  const lines = typeof parsed === "string" ? [] : parsed;
  const [choices, setChoices] = useState<string[]>([]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!matches.length) return;
    const refresh = () => setNow(Date.now());
    const expiries = matches.flatMap((match) =>
      match.groups.flatMap((group) =>
        group.offers
          .filter((offer) => offer.fresh && offer.available)
          .map((offer) => Date.parse(offer.observedAt) + 900_001),
      ),
    );
    const next = Math.min(...expiries.filter((time) => time > now));
    const timer = Number.isFinite(next)
      ? setTimeout(refresh, Math.max(1, next - Date.now()))
      : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [matches, now]);
  const selected = lines.map((line, i) => ({
    ...line,
    pin: matches[i]?.pin ?? "",
    unchecked:
      !!matches[i]?.unchecked || (!!matches[i]?.groups.length && !choices[i]),
    group: matches[i]?.groups.find((group) => group.sku === choices[i]),
  }));
  return (
    <main className="wrap compare" id="content">
      <h1>Paste a list</h1>
      <p className="lead">
        One item per line. Include the brand and pack size. Use “2 × Milk 500
        ml” for two packs. Up to 12 items and 1,200 characters.
      </p>
      <form
        className="editor panel"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!lines.length || pending) return;
          setPending(true);
          setMatches([]);
          setError("");
          try {
            const results = await checkItems(
              pin,
              lines.map((line) => line.query),
            );
            setMatches(results);
            setChoices(
              results.map((row) =>
                row.groups.length === 1 && !row.note
                  ? (row.groups[0]?.sku ?? "")
                  : "",
              ),
            );
            setNow(Date.now());
          } catch {
            setError("Couldn’t check this list. Please try again.");
          } finally {
            setPending(false);
          }
        }}
      >
        <label>
          Delivery PIN
          <input
            aria-label="Delivery PIN"
            pattern="[1-9][0-9]{5}"
            maxLength={6}
            inputMode="numeric"
            required
            value={pin}
            readOnly={!!active || pending}
            onChange={(event) => {
              setPin(event.target.value);
              setMatches([]);
            }}
            placeholder="Six digits"
          />
        </label>
        {active && (
          <p>Using your shopping list’s PIN. Change it from Search.</p>
        )}
        <label>
          Items
          <textarea
            required
            rows={5}
            maxLength={listLimit}
            onPaste={(event) => {
              const input = event.currentTarget;
              const size =
                text.length -
                (input.selectionEnd - input.selectionStart) +
                event.clipboardData.getData("text/plain").length;
              if (size > listLimit) {
                event.preventDefault();
                setMatches([]);
                setParsed(lengthError);
              }
            }}
            value={text}
            readOnly={pending}
            placeholder={"Milk 500 ml\nEggs 6 pcs\nAtta 5 kg"}
            onChange={(event) => {
              setText(event.target.value);
              setParsed(parseLines(event.target.value));
              setMatches([]);
              setError("");
            }}
          />
        </label>
        <p>
          Parsed on this device. Checking sends your PIN and each item name to
          thriftto, not to stores.
        </p>
        {typeof parsed === "string" && <p role="alert">{parsed}</p>}
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={!lines.length || pending}>
          {pending
            ? "Checking prices…"
            : lines.length
              ? `Check ${lines.length} item${lines.length === 1 ? "" : "s"}`
              : "Check prices"}
        </button>
      </form>
      {matches.length > 0 && (
        <>
          <section className="panel review">
            <h2>Check your packs</h2>
            <p>
              Every line counts. Choose an exact pack where more than one
              matches.
            </p>
            {matches.map((match, i) => {
              const line = lines[i];
              if (!line) return null;
              return (
                <div className="entry" key={line.id}>
                  <strong>
                    {line.quantity} × {line.query}
                  </strong>
                  {match.groups.length > 0 && (
                    <select
                      value={choices[i]}
                      aria-label={`Pack for ${line.query}, line ${i + 1}`}
                      onChange={(event) =>
                        setChoices(
                          choices.map((value, index) =>
                            index === i ? event.target.value : value,
                          ),
                        )
                      }
                    >
                      <option value="">Choose a pack</option>
                      {match.groups.map((group) => (
                        <option value={group.sku} key={group.sku}>
                          {group.label} · {group.variant} · {group.pack}
                        </option>
                      ))}
                    </select>
                  )}
                  {match.note && <p>{match.note}</p>}
                  {selected[i]?.group?.truncated && (
                    <p>
                      Some offers were truncated. Unverified branches are marked
                      “Not checked”.
                    </p>
                  )}
                </div>
              );
            })}
          </section>
          <Basket pin={pin} lines={selected} now={now} />
        </>
      )}
    </main>
  );
}

function Basket({
  pin,
  lines,
  now,
}: {
  pin: string;
  lines: Selection[];
  now: number;
}) {
  const results = basket(pin, lines, now);
  return (
    <section>
      <h2>Basket by store · {pin}</h2>
      <p>
        Only complete baskets at one location get an item total. Delivery and
        other fees are unknown. Prices older than 15 minutes don’t count.
      </p>
      <p role="status">
        Full list confirmed at {results.filter((r) => r.total !== null).length}{" "}
        of {results.length} stores.
      </p>
      <div className="baskets">
        {results.map(({ provider, count, total, amounts, partial }) => (
          <article className="panel" key={provider}>
            <div className="line">
              <Store id={provider} />
              <h3 className="grow">{stores[provider]}</h3>
              <strong>
                {count} / {lines.length} items
              </strong>
            </div>
            <p>PIN {pin}</p>
            <strong className={total === null ? "amount incomplete" : "amount"}>
              {total !== null
                ? money(total)
                : partial
                  ? "Not fully checked"
                  : "Incomplete"}
            </strong>
            {lines.map(({ id, query, quantity, group }, i) => {
              const amount = amounts[i];
              return (
                <div className="line entry" key={id}>
                  <span>
                    {quantity} ×{" "}
                    {group
                      ? `${group.label} · ${group.variant} · ${group.pack}`
                      : query}
                  </span>
                  {amount === null ? (
                    <strong className="missing">Not checked</strong>
                  ) : amount === undefined ? (
                    <strong className="missing">Missing</strong>
                  ) : (
                    <div>
                      <strong>{money(amount)}</strong>
                      <p>
                        {unitPrice(group?.pack ?? "", amount / quantity)
                          ?.text ?? "Unit price unknown"}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </article>
        ))}
      </div>
    </section>
  );
}
