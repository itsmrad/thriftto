"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useReducer, useState } from "react";

export function Snapshot({
  expires,
  children,
}: {
  expires: number | null;
  children: ReactNode;
}) {
  const [expired, setExpired] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (expires === null) return;
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      clearTimeout(timer);
      if (expires === null) return;
      const delay = expires - Date.now();
      if (delay <= 0) setExpired(true);
      else timer = setTimeout(check, Math.min(delay, 900_001));
    }
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
    };
  }, [expires]);
  if (!expired) return children;
  return (
    <section className="panel empty">
      <h1>Prices need a refresh</h1>
      <p role="status">
        Some offers are now over 15 minutes old. Check again before comparing
        stores.
      </p>
      <button className="paste" type="button" onClick={() => router.refresh()}>
        Refresh prices
      </button>
    </section>
  );
}

/** The time now; renders again as each price gains a minute of age, so also when it turns old. */
export function useAging(times: string[]) {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const now = Date.now();
  useEffect(() => {
    // Ages change at whole minutes; a price turns old 1 ms after its fifteenth.
    const waits = times.map((time) => {
      const age = now - Date.parse(time);
      return (Math.floor((age - 1) / 60_000) + 1) * 60_000 + 1 - age;
    });
    const timer = waits.length
      ? setTimeout(tick, Math.min(...waits))
      : undefined;
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  });
  return now;
}

export function Retry() {
  const router = useRouter();
  return (
    <button type="button" onClick={() => router.refresh()}>
      Try again
    </button>
  );
}
