import "../tokens.css";
import "./site.css";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { NavLink } from "./nav-link";
import { pickTheme } from "./theme";

// Figtree from its official release, see _font/OFL.txt.
const figtree = localFont({
  src: "./_font/figtree.woff2",
  weight: "300 900",
  variable: "--figtree",
});

/** The new site's page frame, for its layout and for the not-found page. */
export async function Frame({ children }: { children: ReactNode }) {
  // Reading cookies renders per request, which the CSP nonce in proxy.ts needs.
  const theme = pickTheme((await cookies()).get("theme")?.value);
  return (
    <html lang="en-IN" className={figtree.variable}>
      <head>
        <link rel="stylesheet" href={`/themes/${theme}.css`} />
      </head>
      <body>
        <a className="skip" href="#content">
          Skip to content
        </a>
        <header>
          <div className="wrap bar">
            <Link className="logo" href="/">
              thriftto
            </Link>
            <nav aria-label="Main">
              <NavLink href="/app">The app</NavLink>
              <NavLink href="/help">Help</NavLink>
            </nav>
          </div>
        </header>
        {children}
        <footer>
          <div className="wrap">
            <p>thriftto doesn’t sell anything.</p>
            <nav aria-label="Footer">
              <Link href="/app">The app</Link>
              <Link href="/help">Help</Link>
              <Link href="/privacy">Privacy</Link>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
