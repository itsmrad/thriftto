"use client";

import {
  createDemoSearch,
  DEMO_AREAS,
  InvalidSearchError,
} from "@thriftto/comparison/demo";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { type Group, Offers } from "./offers";

const products = ["milk", "eggs", "atta", "rice", "bread", "oil", "paneer"];
const savedKey = "swiftto:saved";

function productName(group: Group) {
  return products.find((name) => group.label.toLowerCase().includes(name));
}

function title(name: string) {
  return name === "oil"
    ? "Cooking oil"
    : name.charAt(0).toUpperCase() + name.slice(1);
}

export default function Comparison({ demoTime }: { demoTime: number }) {
  const [search] = useState(() => createDemoSearch(demoTime));
  const [result, setResult] = useState(() =>
    search({ pin: "560001", query: "milk" }),
  );
  const [query, setQuery] = useState(result.query);
  const [selected, setSelected] = useState(result.groups[0]?.sku);
  const [error, setError] = useState("");
  const [discover, setDiscover] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [temporary, setTemporary] = useState(false);
  const location = useRef<HTMLDialogElement>(null);
  const pinInput = useRef<HTMLInputElement>(null);
  const [pinError, setPinError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const group = result.groups.find((item) => item.sku === selected);
  const product = group && productName(group);
  const city = DEMO_AREAS.find((area) => area.pin === result.pin)?.city;
  const packs = result.groups.filter(
    (item) => item.label === group?.label && item.variant === group.variant,
  );
  const matches = result.groups.filter(
    (item, index, all) =>
      index ===
      all.findIndex(
        (g) => g.label === item.label && g.variant === item.variant,
      ),
  );

  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(
        localStorage.getItem(savedKey) ?? "[]",
      );
      if (Array.isArray(stored))
        setSaved(products.filter((name) => stored.includes(name)));
    } catch {
      setTemporary(true);
    }
  }, []);

  function toggleSaved(name: string) {
    const next = saved.includes(name)
      ? saved.filter((item) => item !== name)
      : [...saved, name];
    setSaved(next);
    try {
      localStorage.setItem(savedKey, JSON.stringify(next));
    } catch {
      setTemporary(true);
    }
  }

  function closeSuggestions() {
    input.current?.focus();
    setDiscover(false);
  }

  function submit(value: string, pin = result.pin) {
    closeSuggestions();
    setQuery(value);
    refresh(value, pin);
  }

  function refresh(value: string, pin: string) {
    try {
      const next = search({ query: value, pin });
      setResult(next);
      setSelected(
        next.groups.find((item) => item.sku === selected)?.sku ??
          next.groups[0]?.sku,
      );
      setError("");
    } catch (cause) {
      setError(
        cause instanceof InvalidSearchError
          ? "Enter 2–80 characters with at least one letter or number, like milk or 500 ml."
          : "The demo couldn’t load. Try searching again.",
      );
    }
  }

  function chooseArea(pin: string) {
    location.current?.close();
    refresh(result.query, pin);
  }

  return (
    <main>
      <header>
        <div className="brand">
          <svg aria-hidden="true" viewBox="0 0 40 40">
            <path
              fill="currentColor"
              d="M1 18 17 4h20L21 18H1Zm2 18 16-14h20L23 36H3Z"
            />
          </svg>
          thriftto
        </div>
        <button
          type="button"
          className="location"
          aria-haspopup="dialog"
          onClick={() => {
            location.current?.showModal();
            pinInput.current?.focus();
          }}
        >
          <Icon name="pin" />
          {city} · {result.pin}
          <Icon name="down" />
        </button>
        <dialog
          ref={location}
          aria-labelledby="choose"
          onClose={() => {
            if (pinInput.current) pinInput.current.value = "";
            setPinError("");
          }}
        >
          <div className="dialogTitle">
            <h2 id="choose">Choose a PIN</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => location.current?.close()}
            >
              <Icon name="close" />
            </button>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const pin = pinInput.current?.value.trim() ?? "";
              if (!/^[1-9][0-9]{5}$/.test(pin)) {
                setPinError("Enter a 6-digit Indian PIN starting with 1–9.");
              } else if (!DEMO_AREAS.some((area) => area.pin === pin)) {
                setPinError(
                  "No demo prices for this PIN. Choose an area below.",
                );
              } else {
                chooseArea(pin);
                return;
              }
              pinInput.current?.focus();
            }}
          >
            <input
              ref={pinInput}
              aria-label="Indian PIN code"
              aria-invalid={!!pinError}
              aria-describedby="pin-error"
              placeholder="6-digit PIN"
              inputMode="numeric"
              autoComplete="off"
              onChange={() => setPinError("")}
            />
            <button type="submit" className="submit">
              Use PIN
            </button>
          </form>
          <p id="pin-error" role="alert">
            {pinError}
          </p>
          <p>Demo areas · Sample prices only</p>
          {DEMO_AREAS.map((area) => (
            <button
              className="area"
              type="button"
              key={area.pin}
              aria-pressed={area.pin === result.pin}
              onClick={() => chooseArea(area.pin)}
            >
              <Icon name="pin" />
              <span>
                {area.city} · {area.pin}
                <small>{area.area}</small>
              </span>
              {area.pin === result.pin && <Icon name="check" />}
            </button>
          ))}
        </dialog>
      </header>
      <search>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(query);
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setDiscover(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              closeSuggestions();
            }
          }}
        >
          <Icon name="search" />
          <input
            type="search"
            aria-label="Search demo groceries"
            value={query}
            ref={input}
            autoComplete="off"
            onFocus={() => setDiscover(true)}
            onClick={() => setDiscover(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setDiscover(!e.target.value);
            }}
            placeholder="Search demo groceries"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                input.current?.focus();
                setDiscover(true);
              }}
            >
              <Icon name="close" />
            </button>
          )}
          <button type="submit" className="submit" aria-label="Search">
            <span>Search</span>
            <Icon name="arrow" />
          </button>
          {discover && (
            <div className="suggestions">
              {saved.length > 0 && (
                <>
                  <h3>Saved{temporary ? " this session" : ""}</h3>
                  {saved.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => submit(name)}
                    >
                      {title(name)}
                    </button>
                  ))}
                </>
              )}
              {saved.length < products.length && <h3>Demo groceries</h3>}
              {products
                .filter((name) => !saved.includes(name))
                .map((name) => (
                  <button
                    key={name}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => submit(name)}
                  >
                    {title(name)}
                  </button>
                ))}
            </div>
          )}
        </form>
      </search>
      <div className="context">
        <Icon name="info" /> Demo data · {city}{" "}
        <span>Not live prices or stock</span>
      </div>
      <div role="status" className="sr">
        {error ||
          (group
            ? `${group.label} ${group.pack}, ${group.offers.length} stores in ${city}`
            : `No results in ${city}`)}
      </div>
      {error || !group ? (
        <section className="empty">
          <h1>{error ? "Check your search" : `No matches in ${city}`}</h1>
          <p>
            {error || `No demo prices for “${result.query}” at ${result.pin}.`}
          </p>
          <button type="button" onClick={() => submit("milk", "560001")}>
            Show milk in Bengaluru <Icon name="arrow" />
          </button>
        </section>
      ) : (
        <>
          {matches.length > 1 && (
            <div className="choices">
              {matches.map((match) => (
                <button
                  type="button"
                  key={match.sku}
                  aria-pressed={
                    match.label === group.label &&
                    match.variant === group.variant
                  }
                  onClick={() => setSelected(match.sku)}
                >
                  {match.label}
                </button>
              ))}
            </div>
          )}
          {result.truncated && (
            <p>Showing the first {result.groups.length} matches.</p>
          )}
          <div className="workspace">
            <section className="product" aria-label="Selected grocery">
              <div className="description">
                <p>
                  {product && saved.includes(product)
                    ? "Saved in search"
                    : "Your search"}
                </p>
                <h1>{product ? title(product) : group.label}</h1>
                <span>
                  {group.variant} · {group.pack}
                </span>
              </div>
              {product && (
                <>
                  <button
                    type="button"
                    className="save"
                    aria-label={`Save ${product}`}
                    aria-pressed={saved.includes(product)}
                    onClick={() => toggleSaved(product)}
                  >
                    <Icon name="heart" />
                  </button>
                  <Image
                    key={group.sku}
                    className="art"
                    src={`/products/${product}.png`}
                    alt={group.label}
                    width={512}
                    height={512}
                    sizes="(max-width: 760px) 114px, 316px"
                    preload
                  />
                </>
              )}
              {packs.length > 1 && (
                <fieldset>
                  <legend>Pack size</legend>
                  <div className="packs">
                    {packs.map((pack) => (
                      <button
                        type="button"
                        key={pack.sku}
                        aria-pressed={group.sku === pack.sku}
                        onClick={() => setSelected(pack.sku)}
                      >
                        {group.sku === pack.sku && <Icon name="check" />}
                        {pack.pack}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}
            </section>
            <Offers key={`${result.pin}:${group.sku}`} group={group} />
          </div>
        </>
      )}
    </main>
  );
}
