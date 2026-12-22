"use client";

import { ask, Heading } from "./snapshot";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main id="content" className="empty" tabIndex={-1}>
      <Heading>Prices couldn’t load</Heading>
      <button
        type="button"
        onClick={() => {
          ask();
          reset();
        }}
      >
        Try again
      </button>
    </main>
  );
}
