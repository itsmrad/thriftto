"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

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
