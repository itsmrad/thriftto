"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="empty">
      <h1>Sample prices couldn’t load</h1>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
