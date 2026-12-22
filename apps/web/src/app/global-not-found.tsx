import type { Metadata } from "next";
import Link from "next/link";
import { Frame } from "./(site)/frame";

export const metadata: Metadata = { title: "Page not found | thriftto" };

export default function GlobalNotFound() {
  return (
    <Frame>
      <main id="content" className="wrap" tabIndex={-1}>
        <h1>This page doesn’t exist</h1>
        <p className="lead">The address may have a typing mistake.</p>
        <p className="actions">
          <Link className="btn" href="/">
            Go to the home page
          </Link>
        </p>
      </main>
    </Frame>
  );
}
