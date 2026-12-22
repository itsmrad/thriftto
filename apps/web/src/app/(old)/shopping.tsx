"use client";

import Form from "next/form";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react";
import { changeList, type Entry, type Item } from "../list";
import type { Provider } from "../stores";
import { priceAge } from "../units";
import { Icon, Store } from "./icons";
import { ask, useAging } from "./snapshot";

const List = createContext<{
  items: Entry[];
  change: (item: Item, delta: 1 | -1) => string;
} | null>(null);

export function ShoppingList({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Entry[]>([]);
  function change(item: Item, delta: 1 | -1) {
    const update = changeList(items, item, delta, Date.now());
    if (typeof update === "string") return update;
    setItems(update);
    return "";
  }
  return <List.Provider value={{ items, change }}>{children}</List.Provider>;
}

function Stepper({
  entry,
  setError,
}: {
  entry: Entry;
  setError: (message: string) => void;
}) {
  const list = useContext(List);
  if (!list) return null;
  const { quantity: _, ...item } = entry;
  return (
    <div className="stepper">
      <button
        type="button"
        className="step"
        aria-label={`Remove one ${entry.name}`}
        onClick={() => setError(list.change(item, -1))}
      >
        −
      </button>
      <span aria-live="polite">{entry.quantity}</span>
      <button
        type="button"
        className="step"
        aria-label={`Add one more ${entry.name}`}
        onClick={() => setError(list.change(item, 1))}
      >
        +
      </button>
    </div>
  );
}

/** Quantity stepper for a line already in the list. */
export function Add({ item }: { item: Item }) {
  const list = useContext(List);
  const [error, setError] = useState("");
  const entry = list?.items.find(
    (row) => row.sku === item.sku && row.pin === item.pin,
  );
  if (!list || !entry) return null;
  return (
    <div className="add">
      <Stepper entry={entry} setError={setError} />
      {error && (
        <p className="tip" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export type Choice = {
  provider: Provider;
  store: string;
  price: string;
  unit: string;
  observedAt: string;
  note: string;
};

/** ADD opens a sheet: the lowest fresh price, or one store you pick. */
export function AddChoice({
  sku,
  pin,
  name,
  pack,
  choices,
  wide = false,
}: {
  sku: string;
  pin: string;
  name: string;
  pack: string;
  choices: Choice[];
  wide?: boolean;
}) {
  const list = useContext(List);
  const sheet = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  if (!list) return null;
  const entry = list.items.find((row) => row.sku === sku && row.pin === pin);
  const ready = choices.filter((choice) => !choice.note);
  const best = ready[0];
  function pick(choice: Choice) {
    const message = list?.change(
      {
        sku,
        pin,
        name,
        observedAt: choice.observedAt,
        offer: `${choice.store} · ${choice.price} · ${choice.unit}`,
      },
      1,
    );
    setError(message ?? "");
    if (!message) sheet.current?.close();
  }
  return (
    <div className={wide ? "add wide" : "add"}>
      {entry ? (
        <Stepper entry={entry} setError={setError} />
      ) : (
        <button
          type="button"
          className="add-button"
          disabled={!best}
          aria-label={
            best ? `Add ${name}, ${pack}` : `${name} has no fresh price`
          }
          aria-haspopup="dialog"
          onClick={() => {
            setError("");
            sheet.current?.showModal();
          }}
        >
          {wide ? "Add to list" : "ADD"}
        </button>
      )}
      {error && !sheet.current?.open && (
        <p className="tip" role="alert">
          {error}
        </p>
      )}
      <dialog ref={sheet} className="sheet" aria-labelledby={`add-${sku}`}>
        <div className="sheet-head">
          <h2 id={`add-${sku}`}>Add to list</h2>
          <button
            type="button"
            className="round"
            aria-label="Close"
            onClick={() => sheet.current?.close()}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <p className="sheet-product">
          {name} · {pack}
        </p>
        <div className="options">
          {best && (
            <button
              type="button"
              className="option best"
              onClick={() => pick(best)}
            >
              <span className="check">
                <Icon name="check" size={14} />
              </span>
              <span className="grow">
                <strong>Lowest price</strong>
                <span className="sub">
                  {best.store} · {best.unit}
                </span>
              </span>
              <strong className="cost">{best.price}</strong>
            </button>
          )}
          {choices.map((choice) => (
            <button
              type="button"
              className="option"
              key={choice.provider}
              disabled={!!choice.note}
              onClick={() => pick(choice)}
            >
              <Store id={choice.provider} size="s" />
              <span className="grow">
                <strong>{choice.store}</strong>
                <span className="sub">{choice.note || choice.unit}</span>
              </span>
              <strong className="cost">{choice.price}</strong>
            </button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <p className="fine">
          Prices are for PIN {pin}, item only, before delivery fees.
        </p>
      </dialog>
    </div>
  );
}

export function Header() {
  const comparing = usePathname() === "/list";
  const params = useSearchParams();
  const dialog = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const pinInput = useRef<HTMLInputElement>(null);
  const [nextPin, setNextPin] = useState("");
  const list = useContext(List);
  const active = list?.items[0]?.pin;
  const count =
    list?.items.reduce((total, item) => total + item.quantity, 0) ?? 0;
  const now = useAging(list?.items.map((item) => item.observedAt) ?? []);
  const pin = params.get("pin") ?? active ?? "";
  const query = params.get("q") ?? "";
  function keepPin() {
    confirm.current?.close();
    if (pinInput.current && active) {
      pinInput.current.value = active;
      pinInput.current.form?.requestSubmit();
    }
  }
  return (
    <header className="top">
      <div className="wrap bar">
        <Link href="/search" className="logo">
          <svg aria-hidden="true" viewBox="0 0 40 40" width="24" height="24">
            <path
              fill="currentColor"
              d="M1 18 17 4h20L21 18H1Zm2 18 16-14h20L23 36H3Z"
            />
          </svg>
          thriftto
        </Link>
        {comparing ? (
          <Link className="ghost" href="/search">
            <Icon name="search" size={18} />
            Search
          </Link>
        ) : (
          <Form
            action="/search"
            role="search"
            id="search"
            className="search"
            key={`${pin}:${query}`}
            onSubmit={(event) => {
              const value = pinInput.current?.value;
              if (value && active && value !== active) {
                event.preventDefault();
                setNextPin(value);
                confirm.current?.showModal();
              } else ask();
            }}
          >
            <label className="field pin-field">
              <Icon name="pin" size={18} />
              <input
                name="pin"
                ref={pinInput}
                inputMode="numeric"
                autoComplete="postal-code"
                pattern="[1-9][0-9]{5}"
                maxLength={6}
                required
                defaultValue={pin}
                aria-label="Six-digit Indian PIN"
                placeholder="PIN"
                title="Six digits starting with 1–9"
              />
            </label>
            <label className="field query-field">
              <Icon name="search" size={18} />
              <input
                type="search"
                name="q"
                minLength={2}
                maxLength={80}
                required
                defaultValue={query}
                aria-label="Search groceries"
                placeholder="Search groceries"
              />
            </label>
            <button type="submit" className="go" aria-label="Compare prices">
              <Icon name="arrow" size={18} />
            </button>
          </Form>
        )}
        <dialog
          ref={confirm}
          className="sheet"
          aria-labelledby="switch-title"
          onCancel={keepPin}
        >
          <h2 id="switch-title">
            Switch to {nextPin}? Your list prices are for {active}.
          </h2>
          <p>Re-checking clears this list and searches again at the new PIN.</p>
          <div className="choices">
            <button type="button" className="secondary" onClick={keepPin}>
              Keep {active}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => pinInput.current?.form?.submit()}
            >
              Re-check prices
            </button>
          </div>
        </dialog>
        <button
          className="list"
          type="button"
          aria-label={`Shopping list, ${count} item${count === 1 ? "" : "s"}`}
          onClick={() => dialog.current?.showModal()}
        >
          <Icon name="bag" size={18} />
          <span aria-live="polite">{count}</span>
        </button>
        <dialog aria-labelledby="list-heading" ref={dialog} className="sheet">
          <div className="sheet-head">
            <h2 id="list-heading">Shopping list</h2>
            <button
              className="round"
              aria-label="Close list"
              type="button"
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
          <p className="fine">
            {count
              ? `PIN ${active} · Set this same delivery location on each store and check prices before ordering. This list clears on reload.`
              : "Add a pack from the results to start your list."}
          </p>
          {list?.items.map((item) => (
            <div className="row" key={item.sku}>
              <div className="grow">
                <strong>{item.name}</strong>
                <p>{item.offer}</p>
                <p>{priceAge(item.observedAt, now)}</p>
              </div>
              <Add item={item} />
            </div>
          ))}
        </dialog>
      </div>
    </header>
  );
}

export function useListPin() {
  return useContext(List)?.items[0]?.pin;
}

export function Shortcut({
  name,
  query,
  className = "shortcut",
  children,
}: {
  name: string;
  query?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={className}
      form="search"
      onClick={(event) => {
        const form = event.currentTarget.form;
        const input = form?.elements.namedItem("q");
        if (!form || !(input instanceof HTMLInputElement)) return;
        if (query === undefined) {
          input.focus();
          return;
        }
        input.value = query;
        form.requestSubmit();
      }}
    >
      {children}
      <span>{name}</span>
    </button>
  );
}
