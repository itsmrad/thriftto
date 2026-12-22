import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Frame } from "./frame";

export const metadata: Metadata = {
  title: { default: "thriftto", template: "%s | thriftto" },
  // The site has no address yet.
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <Frame>{children}</Frame>;
}
