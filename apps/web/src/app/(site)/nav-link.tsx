"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** A header link that says which page you are on, also after moving between pages. */
export function NavLink({
  href,
  children,
}: {
  href: "/app" | "/help";
  children: string;
}) {
  return (
    <Link
      href={href}
      aria-current={usePathname() === href ? "page" : undefined}
    >
      {children}
    </Link>
  );
}

/** Next leaves focus on the link you followed, which can be far below the new page's top. */
export function FocusMain() {
  const path = usePathname();
  const shown = useRef(path);
  useEffect(() => {
    if (shown.current === path) return;
    shown.current = path;
    // Next has already scrolled, or restored the place on Back.
    document.getElementById("content")?.focus({ preventScroll: true });
  }, [path]);
  // A link to a part of this page scrolls there but leaves focus behind, so the next Tab jumps back.
  useEffect(() => {
    function follow(event: MouseEvent) {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return;
      const href = (event.target as Element)
        .closest('a[href^="#"]')
        ?.getAttribute("href");
      const part = href && document.getElementById(href.slice(1));
      if (!part) return;
      part.tabIndex = -1;
      part.focus({ preventScroll: true });
    }
    document.addEventListener("click", follow);
    return () => document.removeEventListener("click", follow);
  }, []);
  return null;
}

/** Moves focus without a history entry: Next ignores Back over one it didn't make. */
export function SkipLink() {
  return (
    // biome-ignore lint/a11y/useValidAnchor: it stays a link without JavaScript; the handler only avoids the history entry.
    <a
      className="skip"
      href="#content"
      onClick={(event) => {
        event.preventDefault();
        document.getElementById("content")?.focus();
      }}
    >
      Skip to content
    </a>
  );
}
