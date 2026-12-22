"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** A header link that says which page you are on, also after moving between pages. */
export function NavLink({
  href,
  children,
}: {
  href: "/help";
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
  return null;
}
