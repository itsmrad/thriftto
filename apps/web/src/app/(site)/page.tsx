import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  description:
    "thriftto is a phone app that compares grocery prices across delivery stores in India.",
};

export default function Home() {
  return (
    <main id="content" className="wrap" tabIndex={-1}>
      <h1>thriftto</h1>
      <p className="lead">
        A phone app that compares grocery prices across delivery stores in
        India.
      </p>
      <p className="actions">
        <Link className="btn" href="/help">
          What it does
        </Link>
        <Link className="btn quiet" href="/privacy">
          Privacy
        </Link>
      </p>
    </main>
  );
}
