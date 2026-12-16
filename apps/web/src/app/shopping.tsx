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
import { Icon } from "./icons";
import { changeList, type Entry, type Item } from "./list";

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

export function Add({ item }: { item: Item }) {
  const list = useContext(List);
  const [error, setError] = useState("");
  if (!list) return null;
  const quantity =
    list.items.find((row) => row.sku === item.sku && row.pin === item.pin)
      ?.quantity ?? 0;
  return (
    <div className="add">
      <div className="stepper">
        {quantity > 0 && (
          <>
            <button
              type="button"
              aria-label={`Remove one ${item.name}`}
              onClick={() => setError(list.change(item, -1))}
            >
              −
            </button>
            <span>{quantity}</span>
          </>
        )}
        <button
          type="button"
          aria-label={`Add ${item.name} to list`}
          onClick={() => setError(list.change(item, 1))}
        >
          {quantity ? "+" : "ADD"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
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
  const pin = params.get("pin") ?? active ?? "";
  const query = params.get("q") ?? "";
  function keepPin() {
    confirm.current?.close();
    if (pinInput.current && active) {
      pinInput.current.value = active;
      if (pin !== active) pinInput.current.form?.requestSubmit();
    }
  }
  return (
    <header>
      <div className="wrap bar">
        <Link href="/" className="logo">
          thriftto
        </Link>
        {!comparing && (
          <Form
            action="/"
            role="search"
            id="search"
            key={`${pin}:${query}`}
            onSubmit={(event) => {
              const value = pinInput.current?.value;
              if (value && active && value !== active) {
                event.preventDefault();
                setNextPin(value);
                confirm.current?.showModal();
              }
            }}
          >
            <label>
              <Icon name="pin" />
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
                placeholder="Set PIN"
                title="Six digits starting with 1–9"
              />
            </label>
            <label>
              <Icon name="search" />
              <input
                type="search"
                name="q"
                minLength={2}
                maxLength={80}
                required
                defaultValue={query}
                aria-label="Search groceries"
                placeholder="Search"
              />
            </label>
            <button type="submit" aria-label="Compare prices">
              <Icon name="arrow" />
            </button>
          </Form>
        )}
        <dialog ref={confirm} aria-labelledby="switch-title" onCancel={keepPin}>
          <h2 id="switch-title">
            Switch to {nextPin}? Your cart prices are for {active}.
          </h2>
          <p>Re-checking clears this list and searches again at the new PIN.</p>
          <div className="choices">
            <button type="button" onClick={keepPin}>
              Keep {active}
            </button>
            <button
              type="button"
              onClick={() => pinInput.current?.form?.submit()}
            >
              Re-check prices
            </button>
          </div>
        </dialog>
        {comparing ? (
          <Link className="get" href="/">
            Search
          </Link>
        ) : (
          <a className="get" href="#app">
            Get the app
          </a>
        )}
        <button
          className="list"
          type="button"
          onClick={() => dialog.current?.showModal()}
        >
          <Icon name="bag" />
          List <span aria-live="polite">{count}</span>
        </button>
        <dialog aria-labelledby="list-heading" ref={dialog}>
          <div className="line">
            <h2 id="list-heading">Shopping list</h2>
            <button
              aria-label="Close list"
              type="button"
              onClick={() => dialog.current?.close()}
            >
              ×
            </button>
          </div>
          <p>
            {count
              ? `PIN ${active} · Set this same delivery location on each store. Check prices before ordering. This list clears on reload.`
              : "Add a pack from the results to start your list."}
          </p>
          {list?.items.map((item) => (
            <div className="line entry" key={item.sku}>
              <div>
                <strong>{item.name}</strong>
                <p>
                  {item.offer} · PIN {item.pin}
                </p>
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
  children,
}: {
  name: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="shortcut"
      form="search"
      onClick={(event) => {
        const form = event.currentTarget.form;
        const query = form?.elements.namedItem("q");
        if (form && query instanceof HTMLInputElement) {
          query.value = name;
          form.requestSubmit();
        }
      }}
    >
      {children}
      {name}
    </button>
  );
}
